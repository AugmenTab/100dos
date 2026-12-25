import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import { type Files, checkArchive, makeArchive, selectFiles, sha256 } from "./archive.ts";
import { MANIFEST_URL, type Manifest, declaredVersion, manifestBytes, manifestProblems, releaseManifest, releaseNotes } from "./manifest.ts";
import { compareVersions, isPrerelease, offeredByFoundry, parseVersion } from "./version.ts";

const VERSION = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
const SOURCE = JSON.parse(readFileSync("static/system.json", "utf8")) as Manifest;

describe("versions", () => {
  it("reads prereleases, and refuses what isn't a semantic version", () => {
    expect(["0.1.0-alpha.1", "0.1.0-beta.2", "1.0.0-rc.1", "0.1.0", "1.2.3"].map(isPrerelease)).toEqual([true, true, true, false, false]);
    for (const bad of ["", "1", "1.0", "v1.0.0", "01.0.0", "1.0.0-", "1.0.0-alpha.01", "1.0.0-alpha..1", "1.0.0+build", " 1.0.0", "1.0.0\n"]) expect(() => parseVersion(bad), bad).toThrow();
  });

  it("orders them by precedence", () => {
    const ascending = ["0.1.0-alpha", "0.1.0-alpha.1", "0.1.0-alpha.2", "0.1.0-alpha.10", "0.1.0-alpha.beta", "0.1.0-beta.1", "0.1.0-rc.1", "0.1.0", "0.1.1-alpha.1", "0.2.0", "0.10.0", "1.0.0"];
    expect([...ascending].reverse().sort(compareVersions)).toEqual(ascending);
    expect(compareVersions("0.1.0-alpha.1", "0.1.0-alpha.1")).toBe(0);
  });
});

describe("Foundry's update check", () => {
  // As Foundry 14.365's own isNewerVersion answers.
  it("offers each prerelease in turn, but no stable version over its own prereleases", () => {
    const steps = ["0.1.0-alpha.1", "0.1.0-alpha.2", "0.1.0-alpha.10", "0.1.0-beta.1", "0.1.0-rc.1", "0.1.0", "0.1.1-alpha.1", "0.1.1", "0.2.0-alpha.1", "0.2.0", "1.0.0"];
    expect(steps.slice(1).map((next, i) => offeredByFoundry(next, steps[i]!))).toEqual([true, true, true, true, false, true, false, true, false, true]);
    expect([offeredByFoundry("0.1.1", "0.1.0-rc.1"), offeredByFoundry("0.1.10", "0.1.9-alpha.1"), offeredByFoundry("0.1.0", "0.1.0")]).toEqual([true, false, false]);
  });
});

describe("the declared version", () => {
  const repository = (change: { [path: string]: ((json: Record<string, never>) => void) | undefined } = {}) => {
    const root = mkdtempSync(join(tmpdir(), "release-test-"));
    mkdirSync(join(root, "static"));
    for (const path of ["package.json", "package-lock.json", "static/system.json"]) {
      const json = JSON.parse(readFileSync(path, "utf8")) as Record<string, never>;
      change[path]?.(json);
      writeFileSync(join(root, path), JSON.stringify(json));
    }
    return root;
  };
  const set = (json: object, version: string) => void Object.assign(json, { version });

  it("is this repository's, with its tag and its notes", () => {
    expect(declaredVersion(process.cwd(), `v${VERSION}`)).toBe(VERSION);
    expect(releaseNotes(process.cwd(), VERSION)).toContain(MANIFEST_URL);
  });

  it("is refused when any declaration or the tag differs", () => {
    expect(declaredVersion(repository())).toBe(VERSION);
    const lockRoot = (json: Record<string, never>) => set((json.packages as Record<string, object>)[""]!, "9.9.9");
    for (const change of [{ "package.json": (j: object) => set(j, "9.9.9") }, { "package-lock.json": (j: object) => set(j, "9.9.9") }, { "package-lock.json": lockRoot }, { "static/system.json": (j: object) => set(j, "9.9.9") }])
      expect(() => declaredVersion(repository(change))).toThrow(/don't agree[\s\S]*9\.9\.9/);
    for (const tag of ["v9.9.9", VERSION, `V${VERSION}`, `v${VERSION}.0`, "v"]) expect(() => declaredVersion(repository(), tag), tag).toThrow(/don't agree/);
    const all = (version: string) => ({ "package.json": (j: object) => set(j, version), "static/system.json": (j: object) => set(j, version), "package-lock.json": (j: Record<string, never>) => (set(j, version), set((j.packages as Record<string, object>)[""]!, version)) });
    expect(() => declaredVersion(repository(all("1.0")))).toThrow(/semantic version/);
  });

  it("needs notes naming it and the installation URL", () => {
    const root = repository();
    expect(() => releaseNotes(root, VERSION)).toThrow(/missing or empty/);
    cpSync("docs/releases", join(root, "docs/releases"), { recursive: true });
    expect(releaseNotes(root, VERSION)).toContain(VERSION);
    writeFileSync(join(root, `docs/releases/${VERSION}.md`), "Soon.");
    expect(() => releaseNotes(root, VERSION)).toThrow(/must name/);
  });
});

describe("the release manifest", () => {
  it("fills in the distribution fields and changes nothing else", () => {
    const manifest = releaseManifest(SOURCE, "0.1.0-alpha.1");
    expect(manifest).toEqual({
      ...SOURCE,
      url: "https://github.com/AugmenTab/100dos",
      manifest: "https://raw.githubusercontent.com/AugmenTab/100dos/release/system.json",
      download: "https://github.com/AugmenTab/100dos/releases/download/v0.1.0-alpha.1/100dos.zip",
    });
    expect(manifestProblems(releaseManifest(SOURCE, VERSION), VERSION)).toEqual([]);
    expect(() => releaseManifest({ ...SOURCE, download: "https://example.com/x.zip" }, VERSION)).toThrow(/must leave download blank/);
  });

  it("is refused with invalid or missing metadata", () => {
    const good = releaseManifest(SOURCE, VERSION);
    const bad: Manifest = { id: "other", title: "", description: null, version: "9.9.9", compatibility: { minimum: "14" }, authors: [], esmodules: [], styles: "styles/100dos.css", languages: [{ lang: "en" }], documentTypes: { Actor: { pc: {} } }, grid: {}, url: "", manifest: "", download: good.manifest };
    for (const [field, value] of Object.entries(bad)) {
      expect(manifestProblems({ ...good, [field]: value }, VERSION), field).toEqual([expect.stringContaining(field)]);
      expect(manifestProblems({ ...good, [field]: undefined }, VERSION), field).toHaveLength(1);
    }
    expect(manifestProblems([], VERSION)).toHaveLength(1);
  });
});

describe("the archive", () => {
  const manifest = manifestBytes(releaseManifest(SOURCE, VERSION));
  const text = (value: string) => Buffer.from(value);
  const contents = (): Files =>
    new Map([
      ["system.json", manifest],
      ["LICENSE", text("MIT")],
      ["100dos.mjs", text('import "./index-abc.mjs";')],
      ["index-abc.mjs", text('const t = "systems/100dos/templates/a.hbs"; import("./lazy-abc.mjs");')],
      ["lazy-abc.mjs", text("export {};")],
      ["styles/100dos.css", text("a { color: red }")],
      ["lang/en.json", text("{}")],
      ["templates/a.hbs", text('{{> "systems/100dos/templates/shared/b.hbs"}}')],
      ["templates/shared/b.hbs", text("b")],
    ]);
  const check = (files: Files) => checkArchive(makeArchive(files), manifest, VERSION).problems;
  const raw = (change: (zip: AdmZip) => void) => {
    const zip = new AdmZip(makeArchive(contents()));
    change(zip);
    return checkArchive(zip.toBuffer(), manifest, VERSION).problems;
  };

  it("holds the system at its root, the same bytes every time", () => {
    const archive = makeArchive(contents());
    expect(checkArchive(archive, manifest, VERSION)).toEqual({ files: contents(), problems: [] });
    expect(sha256(makeArchive(new Map([...contents()].reverse())))).toBe(sha256(archive));
    expect(new AdmZip(archive).getEntries().map((e) => e.entryName)).toContain("assets/");
  });

  it("is refused without any file the manifest, code, templates or styles need", () => {
    for (const path of ["100dos.mjs", "index-abc.mjs", "lazy-abc.mjs", "styles/100dos.css", "lang/en.json", "templates/a.hbs", "templates/shared/b.hbs", "LICENSE"]) {
      const files = contents();
      files.delete(path);
      expect(check(files), path).toEqual([expect.stringContaining(`${path} is missing`)]);
    }
    expect(check(contents().set("styles/100dos.css", text("a { background: url(../assets/x.png) }")))).toEqual([expect.stringContaining("assets/x.png is missing")]);
    const without = contents();
    without.delete("system.json");
    expect(check(without)).toEqual(["system.json isn't at the archive's root."]);
  });

  it("is refused with anything that doesn't ship, or a folder around it", () => {
    for (const path of ["100dos.mjs.map", "lang/en.test.ts", ".env", "assets/.gitkeep", "templates/.git/x.hbs", "node_modules/x/index.mjs", "worlds/x/world.json", "test-results/a.png", "package.json"]) expect(check(contents().set(path, text("x"))), path).toEqual([`${path} isn't a file that ships.`]);
    expect(raw((zip) => zip.addFile("dist/", Buffer.alloc(0)))).toEqual(["dist/ isn't a folder that ships."]);
    expect(check(new Map([...contents()].map(([path, bytes]) => [`100dos/${path}`, bytes])))).toContain("system.json isn't at the archive's root.");
    expect(check(contents().set("100dos.mjs", text('import "./index-abc.mjs";\n//# sourceMappingURL=100dos.mjs.map')))).toEqual(["100dos.mjs points to a source map."]);
  });

  it("is refused when it is malformed, unsafe or altered", () => {
    const archive = makeArchive(contents());
    for (const broken of [Buffer.alloc(0), text("not a zip"), archive.subarray(0, archive.length - 40)]) expect(checkArchive(broken, manifest, VERSION).problems.at(-1)).toMatch(/can't be read|isn't at the archive's root/);
    // One byte of stored content.
    const flipped = Buffer.from(archive);
    const at = flipped.indexOf("lang/en.json") + "lang/en.json".length;
    flipped[at] = flipped[at]! ^ 0xff;
    expect(checkArchive(flipped, manifest, VERSION).problems.at(-1)).toMatch(/can't be read/);
    const renamed = Buffer.from(archive.toString("latin1").replaceAll("templates/shared/b.hbs", "templates/../../../b.x"), "latin1");
    expect(checkArchive(renamed, manifest, VERSION).problems).toContain("templates/../../../b.x isn't a safe relative path.");
    const link = (zip: AdmZip) => {
      zip.addFile("assets/x.png", text("/etc/passwd"));
      zip.getEntry("assets/x.png")!.attr = (0o120777 << 16) >>> 0;
    };
    expect(raw(link)).toEqual(["assets/x.png is a symbolic link."]);
  });

  it("is refused when its manifest isn't the standalone one, or is another version's", () => {
    const other = Buffer.concat([manifest, text(" ")]);
    expect(checkArchive(makeArchive(contents()), other, VERSION).problems).toEqual(["The packaged and standalone manifests differ."]);
    expect(checkArchive(makeArchive(contents()), manifest, "9.9.9").problems).toHaveLength(2);
    expect(check(contents().set("system.json", text("{")))).toEqual(["The packaged and standalone manifests differ.", "The packaged manifest isn't JSON."]);
  });

  it("takes what ships from a build, and stops at a file it has no rule for", () => {
    const built = contents().set("100dos.mjs.map", text("{}")).set("lang/en.test.ts", text("")).set("assets/.gitkeep", text(""));
    expect([...selectFiles(built).keys()]).toEqual([...contents().keys()]);
    expect(() => selectFiles(built.set("secrets.txt", text("x")))).toThrow(/no rule for[\s\S]*secrets\.txt/);
  });
});
