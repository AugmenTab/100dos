// Semantic versions (semver.org 2.0.0), as far as a release needs them.

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;

export type Version = { core: [number, number, number]; prerelease: string[] };

// Build metadata (`+…`) is refused: it has no precedence, so two builds of
// one version could never be told apart by an update check.
export function parseVersion(text: string): Version {
  const match = SEMVER.exec(text);
  if (!match) throw new Error(`"${text}" isn't a semantic version this pipeline releases (MAJOR.MINOR.PATCH, optionally -PRERELEASE, no build metadata).`);
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], prerelease: match[4]?.split(".") ?? [] };
}

export const isPrerelease = (text: string): boolean => parseVersion(text).prerelease.length > 0;

export const tagOf = (version: string): string => `v${version}`;

// Below 0 when `a` precedes `b`, above 0 when it follows, 0 when equal.
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (const [i, n] of left.core.entries()) if (n !== right.core[i]) return n - right.core[i]!;
  // A prerelease precedes its release.
  if (!left.prerelease.length || !right.prerelease.length) return right.prerelease.length - left.prerelease.length;
  for (let i = 0; i < Math.max(left.prerelease.length, right.prerelease.length); i++) {
    const [x, y] = [left.prerelease[i], right.prerelease[i]];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const [m, n] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (m && n) return Number(x) - Number(y);
    if (m !== n) return m ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

// Whether Foundry 14 offers `next` as an update to someone on `current`. Its
// own comparison (common/utils/helpers.mjs, isNewerVersion) isn't semver:
// parts between dots compare as text unless both are numbers, so 0.1.0
// ("0") doesn't follow 0.1.0-rc.1 ("0-rc").
export function offeredByFoundry(next: string, current: string): boolean {
  const [to, from] = [next.split("."), current.split(".")];
  for (const [i, part] of to.entries()) {
    const before = from[i];
    if (before === undefined) return true;
    if (/^\d+$/.test(part) && /^\d+$/.test(before) && Number(part) !== Number(before)) return Number(part) > Number(before);
    if (part !== before) return part > before;
  }
  return false;
}
