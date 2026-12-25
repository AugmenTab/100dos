import { afterEach, describe, expect, it, vi } from "vitest";
import { github } from "./github.ts";
import { ARCHIVE, MANIFEST, MANIFEST_URL } from "./manifest.ts";
import { type Candidate, publishRelease } from "./publish.ts";

// The publisher over GitHub's own REST shapes, answered here by a small
// stand-in: what it asks for, with which credentials, and what it makes.

const REPO = "https://api.github.com/repos/AugmenTab/100dos";
const TAG = "v0.1.0-alpha.1";
const candidate: Candidate = { version: "0.1.0-alpha.1", commit: "c0ffee", archive: Buffer.from([0x50, 0x4b, 0, 0xff, 0xfe]), manifest: Buffer.from('{"version":"0.1.0-alpha.1","title":"é"}\n'), notes: "Notes" };

type Raw = { id: number; tag_name: string; draft: boolean; prerelease: boolean; name: string; body: string; make_latest?: string; upload_url: string; assets: { id: number; name: string; state: string }[] };

function standIn() {
  const releases: Raw[] = [];
  const bytes = new Map<number, Buffer>();
  const trees = new Map<string, string>();
  const commits = new Map<string, { tree: string; parents: string[] }>();
  let branch: Buffer | null = null;
  let id = 10;
  const requests: string[] = [];
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  const wrapped = (content: Buffer) => content.toString("base64").replace(/(.{20})/g, "$1\n");

  const answer = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    const api = input.startsWith(REPO) || url.host === "uploads.github.com";
    // Credentials go to the API alone, never with a public download.
    expect(headers.get("Authorization"), input).toBe(api ? "Bearer secret" : null);
    const path = api ? input.slice(input.startsWith(REPO) ? REPO.length : 0) : input;
    if (method !== "GET") requests.push(`${method} ${path}`);
    const sent = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, never>) : {};
    const release = releases.find((r) => path === `/releases/${r.id}`);
    if (input === MANIFEST_URL) return branch ? new Response(new Uint8Array(branch)) : json({}, 404);
    if (!api) {
      const asset = releases.find((r) => !r.draft && url.pathname.includes(`/download/${r.tag_name}/`))?.assets.find((a) => url.pathname.endsWith(`/${a.name}`));
      return asset ? new Response(new Uint8Array(bytes.get(asset.id)!)) : json({}, 404);
    }
    if (path === `/git/ref/tags/${TAG}`) return json({ object: { type: "tag", sha: "tagobject" } });
    if (path === "/git/tags/tagobject") return json({ object: { type: "commit", sha: candidate.commit } });
    if (path.startsWith("/releases?")) return json(releases);
    if (path === "/releases" && method === "POST") {
      const made = { ...(sent as object), id: id++, assets: [], upload_url: `https://uploads.github.com/r/${id}/assets{?name,label}` } as unknown as Raw;
      releases.push(made);
      return json(made, 201);
    }
    if (url.host === "uploads.github.com") {
      const asset = { id: id++, name: url.searchParams.get("name")!, state: "uploaded" };
      bytes.set(asset.id, Buffer.from(init.body as Uint8Array));
      releases.find((r) => r.upload_url.startsWith(`${url.origin}${url.pathname}{`))!.assets.push(asset);
      return json(asset, 201);
    }
    if (path.startsWith("/releases/assets/")) {
      expect(headers.get("Accept")).toBe("application/octet-stream");
      return new Response(new Uint8Array(bytes.get(Number(path.split("/").at(-1)))!));
    }
    if (release && method === "PATCH") return json(Object.assign(release, sent));
    if (release) return json(release);
    if (path === `/contents/${MANIFEST}?ref=release`) return branch ? json({ content: wrapped(branch), sha: "blob0" }) : json({}, 404);
    if (path === `/contents/${MANIFEST}` && method === "PUT") {
      expect(sent).toMatchObject({ sha: "blob0", branch: "release" });
      branch = Buffer.from(sent.content as string, "base64");
      return json({});
    }
    if (path === "/git/trees") {
      const [file, ...more] = sent.tree as unknown as { path: string; content: string }[];
      expect([file!.path, more, sent.base_tree]).toEqual([MANIFEST, [], undefined]);
      trees.set("tree0", file!.content);
      return json({ sha: "tree0" }, 201);
    }
    if (path === "/git/commits") {
      commits.set("commit0", sent as never);
      return json({ sha: "commit0" }, 201);
    }
    if (path === "/git/refs") {
      expect(sent).toEqual({ ref: "refs/heads/release", sha: "commit0" });
      expect(commits.get("commit0")!.parents).toEqual([]);
      branch = Buffer.from(trees.get(commits.get("commit0")!.tree)!);
      return json({}, 201);
    }
    return json({ message: "unexpected" }, 500);
  };
  vi.stubGlobal("fetch", vi.fn(answer));
  return { releases, requests, distributed: () => branch, distribute: (manifest: Buffer) => void (branch = manifest) };
}

const run = () => publishRelease(github("secret"), candidate, { log: () => {}, wait: async () => {} });

afterEach(() => vi.unstubAllGlobals());

describe("publishing through GitHub's API", () => {
  it("makes a prerelease with exactly two assets, then a branch holding the manifest alone", async () => {
    const host = standIn();
    await run();
    expect(host.releases).toEqual([expect.objectContaining({ tag_name: TAG, name: "100DOS 0.1.0-alpha.1", body: "Notes", draft: false, prerelease: true, make_latest: "false" })]);
    expect(host.releases[0]!.assets.map((a) => a.name)).toEqual([ARCHIVE, MANIFEST]);
    expect(host.distributed()).toEqual(candidate.manifest);
    const before = host.requests.length;
    await run();
    expect(host.requests).toHaveLength(before);
  });

  it("replaces the manifest already distributed", async () => {
    const host = standIn();
    host.distribute(Buffer.from('{"version":"0.0.9"}'));
    await run();
    expect(host.requests.at(-1)).toBe(`PUT /contents/${MANIFEST}`);
    expect(host.distributed()).toEqual(candidate.manifest);
  });

  it("stops at an error from GitHub instead of reading it as nothing there", async () => {
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    await expect(run()).rejects.toThrow(/503/);
    await expect(github("secret").channel()).rejects.toThrow(/503/);
  });
});
