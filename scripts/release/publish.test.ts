import { describe, expect, it } from "vitest";
import { ARCHIVE, MANIFEST, MANIFEST_URL, assetUrl } from "./manifest.ts";
import { type Asset, type Candidate, type Release, type ReleaseHost, publishRelease } from "./publish.ts";

// GitHub, as far as publishing sees it, able to fail at any one step.

const manifestOf = (version: string, extra = "") => Buffer.from(`{"version":"${version}"}${extra}`);
const candidate = (version = "0.1.0-alpha.1"): Candidate => ({ version, commit: "c0", archive: Buffer.from(`zip ${version}`), manifest: manifestOf(version), notes: "Notes" });

class Host implements ReleaseHost {
  tag: string | null = "c0";
  found: (Release & { bytes: Map<string, Buffer> })[] = [];
  current: { manifest: Buffer; sha: string } | null = null;
  log: string[] = [];
  failAt: string | null = null;
  #id = 1;

  #step(name: string): void {
    if (this.failAt === name) {
      this.failAt = null;
      throw new Error(`failed at ${name}`);
    }
    this.log.push(name);
  }
  add(draft: boolean, files: Record<string, Buffer> = {}, prerelease = true) {
    const release = { id: this.#id++, draft, prerelease, assets: [] as Asset[], bytes: new Map<string, Buffer>() };
    for (const [name, bytes] of Object.entries(files)) this.#put(release, name, bytes);
    this.found.push(release);
    return release;
  }
  #put(release: Host["found"][number], name: string, bytes: Buffer) {
    release.assets.push({ id: this.#id++, name });
    release.bytes.set(name, bytes);
  }
  #holding = (asset: Asset) => this.found.find((r) => r.assets.some((a) => a.id === asset.id))!;

  tagCommit = async () => this.tag;
  releases = async () => this.found.map((r) => ({ ...r, assets: [...r.assets] }));
  release = async (id: number) => (await this.releases()).find((r) => r.id === id)!;
  createDraft = async ({ prerelease }: { prerelease: boolean }) => (this.#step("draft"), this.add(true, {}, prerelease));
  uploadAsset = async (release: Release, name: string, bytes: Buffer) => {
    this.#step(`upload ${name}`);
    this.#put(this.found.find((r) => r.id === release.id)!, name, bytes);
  };
  deleteAsset = async (asset: Asset) => {
    const release = this.#holding(asset);
    if (!release.draft) throw new Error("A published asset was deleted.");
    release.assets = release.assets.filter((a) => a.id !== asset.id);
    this.log.push(`delete ${asset.name}`);
  };
  downloadAsset = async (asset: Asset) => this.#holding(asset).bytes.get(asset.name)!;
  publish = async (release: Release) => {
    this.#step("publish");
    this.found.find((r) => r.id === release.id)!.draft = false;
  };
  publicFile = async (url: string) => {
    if (this.failAt === "public") throw new Error("offline");
    if (url === MANIFEST_URL) return this.current?.manifest ?? null;
    const name = url.split("/").at(-1)!;
    return this.found.find((r) => !r.draft)?.bytes.get(name) ?? null;
  };
  channel = async () => this.current;
  advanceChannel = async (manifest: Buffer, replaces: string | null) => {
    this.#step("advance");
    if ((this.current?.sha ?? null) !== replaces) throw new Error("conflict");
    this.current = { manifest, sha: `s${this.#id++}` };
  };
}

const run = (host: Host, what = candidate()) => publishRelease(host, what, { log: () => {}, wait: async () => {} });
const files = (c = candidate()) => ({ [ARCHIVE]: c.archive, [MANIFEST]: c.manifest });
const FULL = ["draft", `upload ${ARCHIVE}`, `upload ${MANIFEST}`, "publish", "advance"];

describe("publishing", () => {
  it("publishes the first release, then distributes it; running it again changes nothing", async () => {
    const host = new Host();
    await run(host);
    expect(host.log).toEqual(FULL);
    expect(host.found).toMatchObject([{ draft: false, prerelease: true, assets: [{ name: ARCHIVE }, { name: MANIFEST }] }]);
    expect(host.current!.manifest).toEqual(candidate().manifest);
    await run(host);
    expect(host.log).toEqual(FULL);
  });

  it("marks only prerelease versions as prereleases", async () => {
    for (const [version, prerelease] of [["0.1.0-beta.1", true], ["0.1.0-rc.1", true], ["0.1.0", false]] as const) {
      const host = new Host();
      await run(host, candidate(version));
      expect(host.found[0]!.prerelease, version).toBe(prerelease);
    }
  });

  it("keeps the previous manifest through a failure at any step, and a rerun finishes", async () => {
    for (const step of [...FULL, "public"]) {
      const host = new Host();
      const previous = { manifest: manifestOf("0.0.9"), sha: "old" };
      host.current = previous;
      host.failAt = step;
      await expect(run(host), step).rejects.toThrow();
      expect(host.current, step).toBe(previous);
      host.failAt = null;
      await run(host);
      expect(host.found.map((r) => [r.draft, r.assets.map((a) => a.name)]), step).toEqual([[false, [ARCHIVE, MANIFEST]]]);
      expect(host.current!.manifest, step).toEqual(candidate().manifest);
      expect(host.log.filter((l) => l === "publish"), step).toHaveLength(1);
    }
  });

  it("never touches a published release that isn't this candidate", async () => {
    for (const held of [{ ...files(), [ARCHIVE]: Buffer.from("other") }, { [ARCHIVE]: candidate().archive }, { ...files(), "extra.txt": Buffer.from("x") }]) {
      const host = new Host();
      host.add(false, held);
      await expect(run(host)).rejects.toThrow(/isn't this candidate's|not exactly/);
      expect([host.log, host.current]).toEqual([[], null]);
    }
    const host = new Host();
    host.add(false, files(), false);
    await expect(run(host)).rejects.toThrow(/not marked as a prerelease/);
  });

  it("stops at several drafts, a moved or missing tag, or a tag moved while uploading", async () => {
    const twice = new Host();
    twice.add(true);
    twice.add(true);
    await expect(run(twice)).rejects.toThrow(/2 releases or drafts/);
    for (const tag of ["c1", null]) {
      const host = new Host();
      host.tag = tag;
      await expect(run(host)).rejects.toThrow(/not the commit/);
      expect(host.log).toEqual([]);
    }
    const host = new Host();
    const upload = host.uploadAsset;
    host.uploadAsset = async (...args) => {
      await upload(...args);
      host.tag = "c1";
    };
    await expect(run(host)).rejects.toThrow(/not the commit/);
    expect(host.found[0]!.draft).toBe(true);
  });

  it("never distributes an older version, a changed manifest, or over another run's", async () => {
    const newer = new Host();
    newer.current = { manifest: manifestOf("0.1.0"), sha: "s" };
    await expect(run(newer)).rejects.toThrow(/0\.1\.0 is already distributed/);
    expect(newer.log).toEqual([]);
    const changed = new Host();
    changed.current = { manifest: manifestOf("0.1.0-alpha.1", " "), sha: "s" };
    await expect(run(changed)).rejects.toThrow(/different manifest/);
    // Another version distributed while this one was being published.
    const raced = new Host();
    const publish = raced.publish;
    raced.publish = async (release) => {
      await publish(release);
      raced.current = { manifest: manifestOf("0.2.0"), sha: "s" };
    };
    await expect(run(raced)).rejects.toThrow(/0\.2\.0 is already distributed/);
    expect(raced.current!.manifest).toEqual(manifestOf("0.2.0"));
  });

  it("waits for the public copies, and gives up when they never come", async () => {
    const host = new Host();
    const { publicFile } = host;
    let asked = 0;
    host.publicFile = async (url) => (url === assetUrl("0.1.0-alpha.1", ARCHIVE) && asked++ < 3 ? null : publicFile(url));
    await run(host);
    expect(asked).toBe(4);
    const never = new Host();
    never.publicFile = async () => null;
    await expect(run(never)).rejects.toThrow(/didn't serve/);
    expect(never.current).toBeNull();
  });
});
