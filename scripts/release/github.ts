import { CHANNEL_BRANCH, MANIFEST, REPOSITORY } from "./manifest.ts";
import type { Release, ReleaseHost } from "./publish.ts";
import { tagOf } from "./version.ts";

const API = `https://api.github.com/repos/${REPOSITORY}`;

type RawRelease = { id: number; tag_name: string; draft: boolean; prerelease: boolean; upload_url: string; assets: { id: number; name: string; state: string }[] };

// Without a token it reads what is public, which leaves drafts out.
export function github(token?: string): ReleaseHost {
  const request = async (url: string, init: RequestInit & { accept?: string } = {}): Promise<Response> => {
    const { accept = "application/vnd.github+json", headers, ...rest } = init;
    return fetch(url, { ...rest, headers: { Accept: accept, "X-GitHub-Api-Version": "2022-11-28", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } });
  };
  const call = async <T>(path: string, method = "GET", body?: object): Promise<T> => {
    const response = await request(`${API}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${path}: ${(await response.text()).slice(0, 500)}`);
    return (await response.json()) as T;
  };
  // Null only for a 404; any other failure throws, never reading as absent.
  const find = async <T>(path: string): Promise<T | null> => {
    const response = await request(`${API}${path}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to GET ${path}: ${(await response.text()).slice(0, 500)}`);
    return (await response.json()) as T;
  };
  const uploads = new Map<number, string>();
  const seen = (raw: RawRelease): Release => {
    uploads.set(raw.id, raw.upload_url.replace(/\{.*$/, ""));
    return { id: raw.id, tag: raw.tag_name, draft: raw.draft, prerelease: raw.prerelease, assets: raw.assets.map(({ id, name, state }) => ({ id, name, complete: state === "uploaded" })) };
  };

  return {
    async tagCommit(tag) {
      type Ref = { object: { type: string; sha: string } };
      const ref = await find<Ref>(`/git/ref/tags/${tag}`);
      if (!ref) return null;
      return ref.object.type === "tag" ? (await call<Ref>(`/git/tags/${ref.object.sha}`)).object.sha : ref.object.sha;
    },
    async releases(tag) {
      const found: Release[] = [];
      for (let page = 1; ; page++) {
        const batch = await call<RawRelease[]>(`/releases?per_page=100&page=${page}`);
        found.push(...batch.filter((r) => r.tag_name === tag).map(seen));
        if (batch.length < 100) return found;
      }
    },
    release: async (id) => seen(await call<RawRelease>(`/releases/${id}`)),
    createDraft: async ({ tag, body, prerelease }) => seen(await call<RawRelease>("/releases", "POST", { tag_name: tag, name: `100DOS ${tag.slice(1)}`, body, draft: true, prerelease })),
    async uploadAsset(release, name, bytes) {
      const response = await request(`${uploads.get(release.id)}?name=${encodeURIComponent(name)}`, { method: "POST", body: new Uint8Array(bytes), headers: { "Content-Type": name.endsWith(".zip") ? "application/zip" : "application/json" } });
      if (!response.ok) throw new Error(`GitHub answered ${response.status} to the upload of ${name}: ${(await response.text()).slice(0, 500)}`);
    },
    async downloadAsset(asset) {
      const response = await request(`${API}/releases/assets/${asset.id}`, { accept: "application/octet-stream" });
      if (!response.ok) throw new Error(`GitHub answered ${response.status} to the download of ${asset.name}.`);
      return Buffer.from(await response.arrayBuffer());
    },
    async publish(release, { body, prerelease }) {
      await call(`/releases/${release.id}`, "PATCH", { draft: false, prerelease, body, make_latest: prerelease ? "false" : "true" });
    },
    async publicFile(url) {
      const response = await fetch(url, { cache: "no-store" });
      return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
    },
    async channel() {
      const file = await find<{ content: string; sha: string }>(`/contents/${MANIFEST}?ref=${CHANNEL_BRANCH}`);
      return file && { manifest: Buffer.from(file.content, "base64"), sha: file.sha };
    },
    async advanceChannel(manifest, replaces, version) {
      const message = `Distribute ${tagOf(version)}`;
      if (replaces) return void (await call(`/contents/${MANIFEST}`, "PUT", { message, content: manifest.toString("base64"), sha: replaces, branch: CHANNEL_BRANCH }));
      // The first: a branch of its own holding nothing but the manifest.
      const tree = await call<{ sha: string }>("/git/trees", "POST", { tree: [{ path: MANIFEST, mode: "100644", type: "blob", content: manifest.toString("utf8") }] });
      const commit = await call<{ sha: string }>("/git/commits", "POST", { message, tree: tree.sha, parents: [] });
      await call("/git/refs", "POST", { ref: `refs/heads/${CHANNEL_BRANCH}`, sha: commit.sha });
    },
  };
}
