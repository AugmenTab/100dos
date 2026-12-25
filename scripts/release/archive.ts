import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import AdmZip from "adm-zip";
import { MANIFEST, SYSTEM_ID, declaredPaths, manifestProblems, type Manifest } from "./manifest.ts";

// ── What ships ──────────────────────────────────────────────────────────
//
// An allowlist: a build output file is shipped, is known to be left out, or
// stops the release. Nothing new reaches players without being named here.

const SHIPPED = [
  /^system\.json$/,
  /^LICENSE$/,
  /^[\w-]+\.mjs$/,
  /^styles\/[\w./-]+\.css$/,
  /^lang\/[\w-]+\.json$/,
  /^templates\/[\w./-]+\.hbs$/,
  /^assets\/[\w./ -]+\.(?:svg|png|jpe?g|webp|avif|gif|ogg|mp3|wav|webm|woff2?|ttf|otf|txt|md)$/,
];
const LEFT_OUT = [/\.map$/, /(?:^|\/)\.gitkeep$/, /\.test\.ts$/];

// Kept as folders even while they hold nothing to ship.
const FOLDERS = ["assets/", "lang/", "styles/", "templates/"];

const shipped = (path: string): boolean => SHIPPED.some((pattern) => pattern.test(path)) && !path.split("/").some((part) => part.startsWith("."));

export type Files = Map<string, Buffer>;

export const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

export function readFiles(root: string): Files {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
  return new Map(files.map((entry) => join(entry.parentPath, entry.name)).sort().map((path) => [relative(root, path).split(sep).join("/"), readFileSync(path)]));
}

// The build output that ships.
export function selectFiles(built: Files): Files {
  const unknown = [...built.keys()].filter((path) => !shipped(path) && !LEFT_OUT.some((pattern) => pattern.test(path)));
  if (unknown.length) throw new Error(`The build made files the package has no rule for (scripts/release/archive.ts):\n  ${unknown.join("\n  ")}`);
  return new Map([...built].filter(([path]) => shipped(path)));
}

// The same files always make the same bytes: fixed times, sorted entries.
export function makeArchive(files: Files): Buffer {
  const zip = new AdmZip();
  const time = new Date(2000, 0, 1);
  for (const folder of FOLDERS) zip.addFile(folder, Buffer.alloc(0), "", 0o755);
  for (const [path, bytes] of files) zip.addFile(path, bytes, "", 0o644);
  for (const entry of zip.getEntries()) entry.header.time = time;
  return zip.toBuffer();
}

// ── Checking a finished archive ─────────────────────────────────────────

// The system's own files that shipped code, templates and styles ask for.
function references(files: Files): Map<string, string> {
  const found = new Map<string, string>();
  for (const [path, bytes] of files) {
    if (!/\.(?:mjs|css|hbs)$/.test(path)) continue;
    const text = bytes.toString("utf8");
    for (const match of text.matchAll(new RegExp(`systems/${SYSTEM_ID}/([\\w./-]+\\.\\w+)`, "g"))) found.set(match[1]!, path);
    if (path.endsWith(".mjs")) for (const match of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) found.set(posix.join(posix.dirname(path), match[1]!), path);
    if (path.endsWith(".css")) for (const match of text.matchAll(/url\(\s*["']?([^"')]+)/g)) if (!/^(?:data:|https?:|#|\/)/.test(match[1]!)) found.set(posix.join(posix.dirname(path), match[1]!), path);
  }
  return found;
}

export type ArchiveCheck = { files: Files; problems: string[] };

// Everything wrong with a finished ZIP, read back from its own bytes. Its
// manifest must be `manifest`, byte for byte.
export function checkArchive(archive: Buffer, manifest: Buffer, version: string): ArchiveCheck {
  const files: Files = new Map();
  const problems: string[] = [];
  const seen = new Set<string>();
  try {
    for (const entry of new AdmZip(archive).getEntries()) {
      // As written: the library's own name for an entry is tidied.
      const path = entry.rawEntryName.toString("utf8");
      if (seen.has(path)) problems.push(`${path} is in the archive twice.`);
      seen.add(path);
      if (path.includes("\\") || path.startsWith("/") || path.split("/").includes("..")) problems.push(`${path} isn't a safe relative path.`);
      else if ((entry.attr >>> 28) === 0xa) problems.push(`${path} is a symbolic link.`);
      else if (path.endsWith("/")) {
        if (!FOLDERS.some((folder) => path.startsWith(folder))) problems.push(`${path} isn't a folder that ships.`);
      } else if (!shipped(path)) problems.push(`${path} isn't a file that ships.`);
      // Reading it checks its CRC.
      if (!path.endsWith("/")) files.set(path, entry.getData());
    }
  } catch (error) {
    return { files, problems: [...problems, `The archive can't be read: ${error instanceof Error ? error.message : String(error)}`] };
  }
  const packaged = files.get(MANIFEST);
  if (!packaged) return { files, problems: [...problems, `${MANIFEST} isn't at the archive's root.`] };
  if (!packaged.equals(manifest)) problems.push("The packaged and standalone manifests differ.");
  let parsed: Manifest;
  try {
    parsed = JSON.parse(packaged.toString("utf8")) as Manifest;
  } catch {
    return { files, problems: [...problems, "The packaged manifest isn't JSON."] };
  }
  const invalid = manifestProblems(parsed, version);
  problems.push(...invalid);
  for (const path of ["LICENSE", ...declaredPaths(parsed)]) if (!files.has(path)) problems.push(`${path} is missing.`);
  for (const folder of FOLDERS) if (!seen.has(folder)) problems.push(`${folder} is missing.`);
  for (const [path, from] of references(files)) if (!files.has(path)) problems.push(`${path} is missing (asked for by ${from}).`);
  for (const [path, bytes] of files) if (/\.(?:mjs|css)$/.test(path) && bytes.includes("sourceMappingURL=")) problems.push(`${path} points to a source map.`);
  return { files, problems };
}
