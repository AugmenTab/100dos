import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { github } from "./github.ts";
import { MANIFEST_URL, PROJECT_URL, declaredVersion, releaseNotes } from "./manifest.ts";
import { channelProblem, versionOf } from "./publish.ts";
import { offeredByFoundry, tagOf } from "./version.ts";

// Whether this commit may be released. Reads only.
//
//   npm run release:preflight                 before the tag exists
//   npm run release:preflight -- --tag v1.2.3 in the workflow the tag starts

const { values } = parseArgs({ options: { tag: { type: "string" } } });
const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8" }).trim();
// By the public address: the dev container has no SSH key.
const remote = (ref: string): string => git("ls-remote", `${PROJECT_URL}.git`, ref).split("\t")[0]!;
const problems: string[] = [];

const version = declaredVersion(process.cwd(), values.tag);
const tag = tagOf(version);
releaseNotes(process.cwd(), version);
const head = git("rev-parse", "HEAD");

// A commit main itself once was: its first-parent history. One that only
// came in on a merged branch was never main's approved state.
if (!git("rev-list", "--first-parent", "origin/main").split("\n").includes(head)) problems.push(`${head} was never main's own commit.`);

const host = github(process.env.GITHUB_TOKEN);
const existing = (await host.releases(tag)).find((r) => !r.draft);
if (values.tag) {
  // The remote's own word: a checkout can turn an annotated tag into a
  // plain one. Only an annotated tag has a peeled (^{}) line.
  const peeled = remote(`refs/tags/${tag}^{}`);
  if (!peeled) problems.push(`${tag} isn't an annotated tag.`);
  else if (peeled !== head) problems.push(`${tag} names ${peeled}, not the checked-out ${head}.`);
} else {
  if (git("status", "--porcelain")) problems.push("The working tree has uncommitted changes.");
  if (remote("refs/heads/main") !== git("rev-parse", "origin/main")) problems.push("origin/main is out of date here: fetch it.");
  if (remote(`refs/tags/${tag}`)) problems.push(`${tag} already exists.`);
  if (existing) problems.push(`${tag} is already published.`);
}
const channel = await host.channel();
const backwards = channelProblem(channel?.manifest ?? null, version);
if (backwards) problems.push(backwards);

const distributed = channel && versionOf(channel.manifest);
if (distributed && distributed !== version && !offeredByFoundry(version, distributed)) console.warn(`${process.env.GITHUB_ACTIONS ? "::warning::" : "Warning: "}Foundry won't offer ${version} as an update to anyone on ${distributed}: see "Preparing a version" in docs/releasing.md.`);

if (problems.length) {
  console.error(`${tag} can't be released:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`${tag} can be released from ${head}.${existing ? " It is already published: this run only finishes what is left." : ""}\n${channel ? "The distribution manifest will move forward." : `Nothing is distributed yet at ${MANIFEST_URL}.`}`);
