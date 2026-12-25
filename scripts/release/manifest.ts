import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseVersion, tagOf } from "./version.ts";

// ── The manifest a release distributes ──────────────────────────────────
//
// static/system.json leaves `url`, `manifest` and `download` blank, so no
// development build ever advertises a release. Packaging fills them in, and
// the same bytes go in the ZIP, beside it on the GitHub release, and on the
// `release` branch that Foundry reads.

export const REPOSITORY = "AugmenTab/100dos";
export const SYSTEM_ID = "100dos";
export const CHANNEL_BRANCH = "release";
export const PROJECT_URL = `https://github.com/${REPOSITORY}`;
export const MANIFEST_URL = `https://raw.githubusercontent.com/${REPOSITORY}/${CHANNEL_BRANCH}/system.json`;
export const ARCHIVE = "100dos.zip";
export const MANIFEST = "system.json";

export const assetUrl = (version: string, name: string): string => `${PROJECT_URL}/releases/download/${tagOf(version)}/${name}`;
export const notesPath = (version: string): string => `docs/releases/${version}.md`;

export type Manifest = Record<string, unknown>;

const DISTRIBUTION = ["url", "manifest", "download"] as const;

const readJson = (root: string, path: string): Manifest => JSON.parse(readFileSync(join(root, path), "utf8")) as Manifest;

// The version every declaration agrees on, and the tag when there is one.
export function declaredVersion(root: string, tag?: string): string {
  const lock = readJson(root, "package-lock.json") as { version?: unknown; packages?: Record<string, { version?: unknown }> };
  const declared: [string, unknown][] = [
    ["static/system.json", readJson(root, "static/system.json").version],
    ["package.json", readJson(root, "package.json").version],
    ["package-lock.json", lock.version],
    ['package-lock.json packages[""]', lock.packages?.[""]?.version],
    ...(tag === undefined ? [] : ([["the tag", tag.startsWith("v") ? tag.slice(1) : `${tag} (no leading v)`]] as [string, unknown][])),
  ];
  if (new Set(declared.map(([, version]) => version)).size !== 1) throw new Error(`The declared versions don't agree:\n${declared.map(([where, version]) => `  ${where}: ${String(version)}`).join("\n")}`);
  const version = String(declared[0]![1]);
  parseVersion(version);
  return version;
}

export function releaseNotes(root: string, version: string): string {
  const path = join(root, notesPath(version));
  const notes = existsSync(path) ? readFileSync(path, "utf8").trim() : "";
  if (!notes) throw new Error(`${notesPath(version)} is missing or empty: every release needs its notes.`);
  if (!notes.includes(version) || !notes.includes(MANIFEST_URL)) throw new Error(`${notesPath(version)} must name version ${version} and the installation URL ${MANIFEST_URL}.`);
  return `${notes}\n`;
}

// The source manifest with its distribution fields filled in, and nothing
// else changed.
export function releaseManifest(source: Manifest, version: string): Manifest {
  const filled = DISTRIBUTION.filter((field) => source[field]);
  if (filled.length) throw new Error(`static/system.json must leave ${filled.join(", ")} blank: packaging fills them in.`);
  return { ...source, url: PROJECT_URL, manifest: MANIFEST_URL, download: assetUrl(version, ARCHIVE) };
}

export const manifestBytes = (manifest: Manifest): Buffer => Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

// What a released manifest gets wrong; empty when nothing.
export function manifestProblems(manifest: unknown, version: string): string[] {
  if (!isObject(manifest)) return ["The manifest isn't a JSON object."];
  const problems: string[] = [];
  const expect = (ok: boolean, problem: string) => void (ok || problems.push(problem));
  const exact = { id: SYSTEM_ID, version, url: PROJECT_URL, manifest: MANIFEST_URL, download: assetUrl(version, ARCHIVE) };
  for (const [field, value] of Object.entries(exact)) expect(manifest[field] === value, `${field} is ${JSON.stringify(manifest[field])}, not ${JSON.stringify(value)}.`);
  for (const field of ["title", "description"]) expect(isText(manifest[field]), `${field} is missing.`);
  const { compatibility, authors, esmodules, styles, languages, documentTypes, grid } = manifest;
  expect(isObject(compatibility) && isText(compatibility.minimum) && isText(compatibility.verified), "compatibility needs a minimum and a verified version.");
  expect(Array.isArray(authors) && authors.length > 0 && authors.every((a) => isObject(a) && isText(a.name)), "authors needs at least one name.");
  for (const [field, value] of Object.entries({ esmodules, styles })) expect(Array.isArray(value) && value.length > 0 && value.every(isText), `${field} needs at least one path.`);
  expect(Array.isArray(languages) && languages.length > 0 && languages.every((l) => isObject(l) && isText(l.lang) && isText(l.name) && isText(l.path)), "languages needs at least one lang, name and path.");
  expect(isObject(documentTypes) && ["Actor", "Item"].every((name) => isObject(documentTypes[name]) && Object.keys(documentTypes[name]).length > 0), "documentTypes needs Actor and Item types.");
  expect(isObject(grid) && typeof grid.distance === "number" && isText(grid.units), "grid needs a distance and units.");
  return problems;
}

// Every file the manifest itself names.
export function declaredPaths(manifest: Manifest): string[] {
  const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);
  return [...list(manifest.esmodules), ...list(manifest.styles), ...list(manifest.languages).map((l) => (isObject(l) ? l.path : null))].filter(isText);
}
