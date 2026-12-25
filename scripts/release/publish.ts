import { sha256 } from "./archive.ts";
import { ARCHIVE, MANIFEST, MANIFEST_URL, assetUrl } from "./manifest.ts";
import { compareVersions, isPrerelease, tagOf } from "./version.ts";

// ── Publishing one checked candidate ────────────────────────────────────
//
// In order: a draft, its assets, their check, the release, its public
// check, and only then the manifest Foundry reads. Each step looks at what
// is already there, so a run that stopped anywhere is finished by running
// it again. What is public is never changed: a published release that isn't
// this candidate stops the run.

export type Asset = { id: number; name: string };
export type Release = { id: number; draft: boolean; prerelease: boolean; assets: Asset[] };

export type ReleaseHost = {
  // The commit a tag names, through an annotated tag's own object.
  tagCommit(tag: string): Promise<string | null>;
  // Every release of the tag, drafts included.
  releases(tag: string): Promise<Release[]>;
  // One release as it is now: a list can lag behind a change just made.
  release(id: number): Promise<Release>;
  // Of a tag that exists: a release never makes one here.
  createDraft(input: { tag: string; body: string; prerelease: boolean }): Promise<Release>;
  uploadAsset(release: Release, name: string, bytes: Buffer): Promise<void>;
  deleteAsset(asset: Asset): Promise<void>;
  downloadAsset(asset: Asset): Promise<Buffer>;
  publish(release: Release, input: { body: string; prerelease: boolean }): Promise<void>;
  // Fetched as anyone would, without credentials; null when it isn't there.
  publicFile(url: string): Promise<Buffer | null>;
  // The distributed manifest now, and what an update of it must replace.
  channel(): Promise<{ manifest: Buffer; sha: string } | null>;
  // Refused when the channel is no longer `replaces`.
  advanceChannel(manifest: Buffer, replaces: string | null, version: string): Promise<void>;
};

export type Candidate = { version: string; commit: string; archive: Buffer; manifest: Buffer; notes: string };

export type PublishOptions = { log: (line: string) => void; wait: (ms: number) => Promise<void> };

export const versionOf = (manifest: Buffer): string => String((JSON.parse(manifest.toString("utf8")) as { version?: unknown }).version);

// Versions only go forward: an older one is never distributed over a newer.
export function channelProblem(current: Buffer | null, version: string): string | null {
  if (!current) return null;
  const now = versionOf(current);
  return compareVersions(version, now) < 0 ? `${now} is already distributed, and ${version} precedes it.` : null;
}

async function requireAssets(host: ReleaseHost, release: Release, wanted: ReadonlyMap<string, Buffer>): Promise<void> {
  const names = release.assets.map((a) => a.name).sort();
  if (names.join() !== [...wanted.keys()].sort().join()) throw new Error(`The release holds ${names.join(", ") || "no assets"}, not exactly ${[...wanted.keys()].join(" and ")}.`);
  for (const asset of release.assets) {
    const got = await host.downloadAsset(asset);
    const want = wanted.get(asset.name)!;
    if (!got.equals(want)) throw new Error(`The release's ${asset.name} (SHA-256 ${sha256(got)}) isn't this candidate's (${sha256(want)}).`);
  }
}

// Until the public copy is the one wanted: GitHub's caches lag behind.
async function awaitPublic(host: ReleaseHost, url: string, want: Buffer, { log, wait }: PublishOptions): Promise<void> {
  const [tries, pause] = [40, 15_000];
  for (let i = 1; ; i++) {
    if ((await host.publicFile(url).catch(() => null))?.equals(want)) return log(`Public: ${url}`);
    if (i === tries) throw new Error(`${url} didn't serve the released file within ${(tries * pause) / 60_000} minutes.`);
    await wait(pause);
  }
}

export async function publishRelease(host: ReleaseHost, candidate: Candidate, options: PublishOptions): Promise<void> {
  const { log } = options;
  const { version, commit, archive, manifest, notes: body } = candidate;
  const tag = tagOf(version);
  const prerelease = isPrerelease(version);
  const assets = new Map([[ARCHIVE, archive], [MANIFEST, manifest]]);

  const requireTag = async () => {
    const at = await host.tagCommit(tag);
    if (at !== commit) throw new Error(`${tag} names ${at ?? "nothing"}, not the commit this candidate was built from (${commit}).`);
  };
  const requireForward = async () => {
    const channel = await host.channel();
    const problem = channelProblem(channel?.manifest ?? null, version);
    if (problem) throw new Error(problem);
    if (channel && versionOf(channel.manifest) === version && !channel.manifest.equals(manifest)) throw new Error(`${version} is already distributed with a different manifest.`);
    return channel;
  };
  const only = async () => {
    const found = await host.releases(tag);
    if (found.length > 1) throw new Error(`${tag} has ${found.length} releases or drafts. Delete the drafts that aren't wanted, then run this again.`);
    return found[0] ?? null;
  };

  await requireTag();
  await requireForward();

  let release = await only();
  if (release && !release.draft) {
    log(`${tag} is already published: checking that it is this candidate.`);
  } else {
    // Nobody but maintainers has seen a draft, so its assets are replaced.
    release ??= await host.createDraft({ tag, body, prerelease });
    for (const asset of release.assets) await host.deleteAsset(asset);
    for (const [name, bytes] of assets) await host.uploadAsset(release, name, bytes);
    release = await host.release(release.id);
    if (!release.draft) throw new Error(`The draft of ${tag} changed while its assets were uploaded.`);
    await requireAssets(host, release, assets);
    await requireTag();
    await host.publish(release, { body, prerelease });
    log(`Published ${tag}.`);
    release = await host.release(release.id);
  }
  if (release.draft) throw new Error(`${tag} isn't published.`);
  if (release.prerelease !== prerelease) throw new Error(`${tag} is ${release.prerelease ? "" : "not "}marked as a prerelease.`);
  await requireAssets(host, release, assets);
  for (const [name, bytes] of assets) await awaitPublic(host, assetUrl(version, name), bytes, options);

  const channel = await requireForward();
  if (channel?.manifest.equals(manifest)) log("The distribution manifest is already this release's.");
  else {
    await host.advanceChannel(manifest, channel?.sha ?? null, version);
    log(`The distribution manifest is now ${version}.`);
  }
  await awaitPublic(host, MANIFEST_URL, manifest, options);
}
