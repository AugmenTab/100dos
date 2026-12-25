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
    const release = { id: this.#id++, tag: "v0.1.0-alpha.1", draft, prerelease, assets: [] as Asset[], bytes: new Map<string, Buffer>() };
    for (const [name, bytes] of Object.entries(files)) this.#put(release, name, bytes);
    this.found.push(release);
    return release;
  }
  #put(release: Host["found"][number], name: string, bytes: Buffer) {
    if (release.assets.some((a) => a.name === name)) throw new Error(`${name} is there already.`);
    release.assets.push({ id: this.#id++, name, complete: true });
    release.bytes.set(name, bytes);
  }
  #holding = (asset: Asset) => this.found.find((r) => r.assets.some((a) => a.id === asset.id))!;

  tagCommit = async () => this.tag;
  releases = async () => this.found.map((r) => ({ ...r, assets: [...r.assets] }));
  release = async (id: number) => (await this.releases()).find((r) => r.id === id)!;
  createDraft = async ({ tag, prerelease }: { tag: string; prerelease: boolean }) => (this.#step("draft"), Object.assign(this.add(true, {}, prerelease), { tag }));
  uploadAsset = async (release: Release, name: string, bytes: Buffer) => {
    this.#step(`upload ${name}`);
    const held = this.found.find((r) => r.id === release.id)!;
    if (!held.draft) throw new Error("A published release was written to.");
    this.#put(held, name, bytes);
  };
  downloadAsset = async (asset: Asset) => {
    const bytes = this.#holding(asset)?.bytes.get(asset.name);
    if (!bytes) throw new Error(`${asset.name} is gone (404).`);
    return bytes;
  };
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

  it("finishes a draft with only the files it lacks", async () => {
    const { archive, manifest } = candidate();
    for (const [held, uploads] of [[{}, FULL.slice(1, 3)], [{ [ARCHIVE]: archive }, [FULL[2]]], [{ [MANIFEST]: manifest }, [FULL[1]]], [files(), []]] as const) {
      const host = new Host();
      host.add(true, held as Record<string, Buffer>);
      await run(host);
      expect(host.log).toEqual([...uploads, "publish", "advance"]);
    }
  });

  it("writes nothing to a draft holding anything else, and says how to settle it", async () => {
    for (const held of [{ ...files(), "notes.pdf": Buffer.from("x") }, { "notes.pdf": Buffer.from("x") }, { [ARCHIVE]: Buffer.from("other") }] as Record<string, Buffer>[]) {
      const host = new Host();
      const draft = host.add(true, held);
      await expect(run(host)).rejects.toThrow(/won't touch: [\s\S]*by hand, then re-run/);
      expect([host.log, draft.draft, draft.assets.length]).toEqual([[], true, Object.keys(held).length]);
    }
    const broken = new Host();
    broken.add(true, { [ARCHIVE]: candidate().archive }).assets[0]!.complete = false;
    await expect(run(broken)).rejects.toThrow(/broke off/);
    expect(broken.log).toEqual([]);
  });

  it("writes nothing to a release published since the list was read, or during the uploads", async () => {
    for (const [held, passes] of [[files(), true], [{ ...files(), [ARCHIVE]: Buffer.from("other") }, false], [{}, false]] as const) {
      const host = new Host();
      const release = host.add(true, held as Record<string, Buffer>);
      const { releases } = host;
      let lists = 0;
      host.releases = async () => {
        const stale = await releases();
        if (lists++ === 0) release.draft = false;
        return stale;
      };
      const before = [...release.bytes];
      if (passes) await run(host);
      else await expect(run(host)).rejects.toThrow(/isn't this candidate's|not exactly/);
      expect(host.log).toEqual(passes ? ["advance"] : []);
      expect([...release.bytes]).toEqual(before);
    }
    const host = new Host();
    const { uploadAsset } = host;
    host.uploadAsset = async (...args) => {
      await uploadAsset(...args);
      host.found[0]!.draft = false;
    };
    await expect(run(host)).rejects.toThrow(/was published while/);
    expect([host.log, host.current]).toEqual([["draft", `upload ${ARCHIVE}`], null]);
  });

  it("stops at a release moved to another tag", async () => {
    const host = new Host();
    const draft = host.add(true);
    const { releases } = host;
    host.releases = async () => {
      const stale = await releases();
      draft.tag = "v9.9.9";
      return stale;
    };
    await expect(run(host)).rejects.toThrow(/now of v9\.9\.9/);
    expect(host.log).toEqual([]);
  });

  it("keeps the previous manifest when the tag moves or goes during the public check, on a first run or a resumed one", async () => {
    for (const published of [false, true])
      for (const tag of ["c1", null]) {
        const host = new Host();
        const previous = { manifest: manifestOf("0.0.9"), sha: "old" };
        host.current = previous;
        if (published) host.add(false, files());
        const { publicFile } = host;
        host.publicFile = async (url) => {
          host.tag = tag;
          return publicFile(url);
        };
        await expect(run(host), `${published} ${tag}`).rejects.toThrow(/not the commit/);
        expect(host.current).toBe(previous);
        expect(host.log).not.toContain("advance");
        expect(host.found[0]!.draft).toBe(false);
      }
  });

  // Whatever can happen to a release while its files are being checked.
  const CHANGES: Record<string, (release: Host["found"][number]) => void> = {
    "moved to another tag": (r) => void (r.tag = "v9.9.9"),
    "published or withdrawn": (r) => void (r.draft = !r.draft),
    "marked otherwise": (r) => void (r.prerelease = !r.prerelease),
    "a file removed": (r) => void r.assets.pop(),
    "a file added": (r) => void r.assets.push({ id: 99, name: "extra.txt", complete: true }),
    "a file replaced": (r) => void (r.assets[0] = { ...r.assets[0]!, id: 99 }),
    "a file renamed": (r) => void (r.assets[0] = { ...r.assets[0]!, name: "other.zip" }),
    "a file incomplete": (r) => void (r.assets[0] = { ...r.assets[0]!, complete: false }),
  };

  it("doesn't publish a draft that changed during its last check", async () => {
    for (const [what, change] of Object.entries(CHANGES))
      // Of the four downloads, two find the files there and two check them.
      for (const at of [3, 4]) {
        const host = new Host();
        const previous = { manifest: manifestOf("0.0.9"), sha: "old" };
        host.current = previous;
        const draft = host.add(true, files());
        const { downloadAsset } = host;
        let downloads = 0;
        host.downloadAsset = async (asset) => {
          const bytes = await downloadAsset(asset);
          if (++downloads === at) change(draft);
          return bytes;
        };
        // A file gone before its own check can't be downloaded for it.
        await expect(run(host), `${what} at ${at}`).rejects.toThrow(/now of v9\.9\.9|changed while it was being checked|system\.json is gone/);
        expect([host.log, host.current], `${what} at ${at}`).toEqual([[], previous]);
      }
  });

  it("doesn't distribute a release that changed during the public check, on a first run or a resumed one", async () => {
    for (const [what, change] of Object.entries(CHANGES))
      for (const published of [false, true]) {
        const host = new Host();
        const previous = { manifest: manifestOf("0.0.9"), sha: "old" };
        host.current = previous;
        if (published) host.add(false, files());
        const { publicFile } = host;
        let asked = 0;
        host.publicFile = async (url) => {
          const bytes = await publicFile(url);
          if (++asked === 2) change(host.found[0]!);
          return bytes;
        };
        await expect(run(host), `${what} ${published}`).rejects.toThrow(/now of v9\.9\.9|changed while it was being checked/);
        expect(host.log, what).toEqual(published ? [] : FULL.slice(0, -1));
        expect(host.current).toBe(previous);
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
