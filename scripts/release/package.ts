import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "vite";
import { checkArchive, makeArchive, readFiles, selectFiles, sha256 } from "./archive.ts";
import { ARCHIVE, MANIFEST, declaredVersion, manifestBytes, releaseManifest, releaseNotes, type Manifest } from "./manifest.ts";
import { isPrerelease } from "./version.ts";

// Builds the system apart from dist/ (which a running development Foundry
// serves), packages it, and checks the finished ZIP. Local runs and GitHub
// Actions both use this. Publishes nothing.
//
//   npm run release:package [-- --tag v1.2.3]

const { values } = parseArgs({ options: { tag: { type: "string" } } });
const root = process.cwd();
const out = resolve(root, "release-build");
const version = declaredVersion(root, values.tag);
releaseNotes(root, version);

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
await build({ root, logLevel: "warn", build: { outDir: join(out, "build"), emptyOutDir: true, sourcemap: false } });

const manifest = manifestBytes(releaseManifest(JSON.parse(readFileSync("static/system.json", "utf8")) as Manifest, version));
const files = selectFiles(readFiles(join(out, "build")));
files.set(MANIFEST, manifest);
files.set("LICENSE", readFileSync("LICENSE"));
const archive = makeArchive(files);

const { problems } = checkArchive(archive, manifest, version);
if (problems.length) throw new Error(`The package isn't fit to release:\n  ${problems.join("\n  ")}`);

writeFileSync(join(out, ARCHIVE), archive);
writeFileSync(join(out, MANIFEST), manifest);

// Extracted by another program, what comes out is what went in.
const extracted = mkdtempSync(join(tmpdir(), "100dos-release-"));
try {
  execFileSync("unzip", ["-q", join(out, ARCHIVE), "-d", extracted], { stdio: "inherit" });
  const got = readFiles(extracted);
  const wrong = [...new Set([...files.keys(), ...got.keys()])].filter((path) => !files.get(path)?.equals(got.get(path) ?? Buffer.alloc(0)));
  if (wrong.length || got.size !== files.size) throw new Error(`The extracted files differ from those packaged:\n  ${wrong.join("\n  ")}`);
} finally {
  rmSync(extracted, { recursive: true, force: true });
}

const report = { version, prerelease: isPrerelease(version), files: files.size, bytes: archive.length, sha256: sha256(archive), manifestSha256: sha256(manifest) };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`release-build/${ARCHIVE} and release-build/${MANIFEST} are ready:\n${JSON.stringify(report, null, 2)}`);
if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `sha256=${report.sha256}\nmanifest-sha256=${report.manifestSha256}\n`, { flag: "a" });
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = Object.entries(report).map(([name, value]) => `| ${name} | \`${value}\` |`);
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, `### Release candidate\n\n| | |\n|---|---|\n${rows.join("\n")}\n\n<details><summary>Files</summary>\n\n\`\`\`\n${[...files.keys()].sort().join("\n")}\n\`\`\`\n</details>\n`, { flag: "a" });
}
