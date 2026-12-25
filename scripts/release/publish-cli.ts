import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { checkArchive, sha256 } from "./archive.ts";
import { github } from "./github.ts";
import { ARCHIVE, MANIFEST, declaredVersion, releaseNotes } from "./manifest.ts";
import { publishRelease } from "./publish.ts";

// Publishes the candidate the package job built, by its checksums. Run only
// by .github/workflows/release.yml.
//
//   node scripts/release/publish-cli.ts <candidate folder>

const setting = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} isn't set: publication runs only from the release workflow.`);
  return value;
};

const folder = process.argv[2];
if (!folder) throw new Error("Name the candidate's folder.");
const version = declaredVersion(process.cwd(), setting("GITHUB_REF_NAME"));
const [archive, manifest] = [ARCHIVE, MANIFEST].map((name) => readFileSync(`${folder}/${name}`)) as [Buffer, Buffer];
for (const [name, bytes, want] of [[ARCHIVE, archive, setting("ARCHIVE_SHA256")], [MANIFEST, manifest, setting("MANIFEST_SHA256")]] as const)
  if (sha256(bytes) !== want) throw new Error(`${name} isn't the file the package job checked (SHA-256 ${sha256(bytes)}, not ${want}).`);
const { problems } = checkArchive(archive, manifest, version);
if (problems.length) throw new Error(`The candidate isn't fit to release:\n  ${problems.join("\n  ")}`);

await publishRelease(
  github(setting("GITHUB_TOKEN")),
  { version, commit: setting("GITHUB_SHA"), archive, manifest, notes: releaseNotes(process.cwd(), version) },
  { log: console.log, wait: (ms) => wait(ms) },
);
