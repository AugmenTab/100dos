import type { Changes } from "../change.js";
import type { AmmunitionData, AmmunitionDefinition } from "./ammunition.js";
import type { GrantData } from "./grants.js";
import { normalizeCaliber } from "./caliber.js";

export type AmmunitionSnapshotId = string;

// A self-contained copy of the persistent authored definition of an
// Ammunition, kept by a Magazine so loaded rounds don't depend on the loose
// stack they came from. Excludes inventory and derived state (document id,
// quantity, carried/equipped, derived weight totals, contributions).
export type AmmunitionSnapshot = AmmunitionDefinition & {
  name: string;
  img: string;
  identifier: string;
  description: string;
  tags: string[];
  changes: Changes;
  grants: GrantData[];
  weight: { felt: { base: number }; actual: { base: number } };
  price: { base: number };
};

type AmmunitionSource = {
  name: string;
  img?: string | null;
  system: Pick<AmmunitionData, "identifier" | "description" | "tags" | "changes" | "grants" | "caliber" | "abbreviation" | "attackOverrides"> & {
    weight: { felt: { base: number }; actual: { base: number } };
    price: { base: number };
  };
};

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

// The snapshot of an Ammunition Item (its document or its source).
export function snapshotAmmunition(item: AmmunitionSource): AmmunitionSnapshot {
  const { system } = item;
  return {
    name: item.name,
    img: item.img ?? "",
    identifier: system.identifier,
    description: system.description,
    tags: [...system.tags],
    changes: clone(system.changes),
    grants: clone(system.grants),
    caliber: system.caliber,
    abbreviation: system.abbreviation,
    attackOverrides: clone(system.attackOverrides ?? {}),
    weight: { felt: { base: system.weight.felt.base }, actual: { base: system.weight.actual.base } },
    price: { base: system.price.base },
  };
}

// The compact label for ammunition in a sequence: the authored
// abbreviation, else the initials of the formal name (up to three; each
// word's first letter or digit, so punctuation never becomes an initial),
// else "?".
export function ammunitionAbbreviation(ammunition: { name?: string | null; abbreviation?: string } | undefined | null): string {
  const authored = ammunition?.abbreviation?.trim() ?? "";
  if (authored !== "") return authored;
  const initials = (ammunition?.name ?? "")
    .split(/\s+/u)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? "")
    .join("")
    .slice(0, 3);
  return initials || "?";
}

// ── Identity ─────────────────────────────────────────────────────────────

// Two snapshots are equivalent when their canonical forms are equal. The
// canonical form is an explicit projection of the authored definition.
// Every authored property is kept, at every depth, except these, which
// are established not to describe the ammunition:
// - a Change row's `id` (a per-copy row id) and `source` (which document
//   the Change was copied from: provenance, not meaning);
// - a grant row's `id` (a per-copy row id). The granted `system` is
//   authored content and is kept whole, nested ids included.
// Normalization that can't change meaning is applied:
// - object keys are sorted;
// - Caliber is compared normalized (normalizeCaliber), so "9 mm" and
//   "9mm" designate the same ammunition;
// - genuine sets are sorted and de-duplicated: the Tags, and an Attack
//   Override's damage types. Every other array keeps its order (Changes
//   and grants apply in order).
// A top-level property this projection doesn't know (a future authored
// field, such as applied modifications) is kept whole rather than
// ignored, so adding one can't silently make different ammunition
// equivalent.

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) result[key] = sortedKeys(entry);
    }
    return result;
  }
  return value;
}

function setOf(values: unknown): unknown {
  return Array.isArray(values) && values.every((v) => typeof v === "string") ? [...new Set(values)].sort() : sortedKeys(values);
}

function withoutKeys(row: unknown, keys: string[]): unknown {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return sortedKeys(row);
  const rest = { ...(row as Record<string, unknown>) };
  for (const key of keys) delete rest[key];
  return sortedKeys(rest);
}

// Ordered rows with their per-row incidental keys removed. Anything that
// isn't a list of rows is kept whole.
function rows(value: unknown, incidental: string[]): unknown {
  return Array.isArray(value) ? value.map((row) => withoutKeys(row, incidental)) : sortedKeys(value);
}

function projectChanges(changes: unknown): unknown {
  if (changes === null || typeof changes !== "object" || Array.isArray(changes)) return sortedKeys(changes);
  const record = changes as Record<string, unknown>;
  return { ...record, computed: rows(record["computed"], ["id", "source"]), conditional: rows(record["conditional"], ["id", "source"]) };
}

const PROJECTED = new Set([
  "name", "img", "identifier", "description", "tags", "caliber", "abbreviation",
  "attackOverrides", "weight", "price", "changes", "grants",
]);

export function canonicalDefinition(snapshot: AmmunitionSnapshot): Record<string, unknown> {
  const overrides = (snapshot.attackOverrides ?? {}) as Record<string, unknown>;
  const unknown = Object.fromEntries(Object.entries(snapshot).filter(([key]) => !PROJECTED.has(key)));
  return sortedKeys({
    ...unknown,
    name: snapshot.name,
    img: snapshot.img,
    identifier: snapshot.identifier,
    description: snapshot.description,
    tags: setOf(snapshot.tags),
    caliber: normalizeCaliber(snapshot.caliber),
    abbreviation: snapshot.abbreviation,
    attackOverrides: { ...overrides, ...(overrides["damageTypes"] !== undefined ? { damageTypes: setOf(overrides["damageTypes"]) } : {}) },
    weight: { felt: { base: snapshot.weight.felt.base }, actual: { base: snapshot.weight.actual.base } },
    price: { base: snapshot.price.base },
    changes: projectChanges(snapshot.changes),
    grants: rows(snapshot.grants, ["id"]),
  }) as Record<string, unknown>;
}

// The deterministic serialization two snapshots are compared by.
export function canonicalSnapshot(snapshot: AmmunitionSnapshot): string {
  return JSON.stringify(canonicalDefinition(snapshot));
}

// 32-bit FNV-1a, as eight hex digits. A candidate filter only: equal
// fingerprints are confirmed by canonical equality, and no key or lookup
// assumes two different definitions have different fingerprints.
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// Test seam: replaces the hash, to force collisions.
let fingerprintOf: (canonical: string) => string = fnv1a;
export function setFingerprintFunction(next: ((canonical: string) => string) | null): void {
  fingerprintOf = next ?? fnv1a;
}

export function snapshotFingerprint(snapshot: AmmunitionSnapshot): string {
  return fingerprintOf(canonicalSnapshot(snapshot));
}

export function snapshotsEquivalent(a: AmmunitionSnapshot, b: AmmunitionSnapshot): boolean {
  return snapshotFingerprint(a) === snapshotFingerprint(b) && canonicalSnapshot(a) === canonicalSnapshot(b);
}

// The id an existing equivalent snapshot is stored under, if any.
export function findEquivalentSnapshot(
  snapshots: Record<AmmunitionSnapshotId, AmmunitionSnapshot>,
  snapshot: AmmunitionSnapshot,
): AmmunitionSnapshotId | null {
  const fingerprint = snapshotFingerprint(snapshot);
  const canonical = canonicalSnapshot(snapshot);
  for (const [id, candidate] of Object.entries(snapshots)) {
    if (snapshotFingerprint(candidate) === fingerprint && canonicalSnapshot(candidate) === canonical) return id;
  }
  return null;
}

// A fresh snapshot id: the fingerprint, disambiguated in the (unlikely)
// event a non-equivalent snapshot already holds it. Callers look for an
// equivalent snapshot first (findEquivalentSnapshot, which confirms by
// canonical equality), so an existing id is never overwritten, and
// sequence and pattern entries always name the id they were stored under.
export function newSnapshotId(snapshots: Record<AmmunitionSnapshotId, AmmunitionSnapshot>, snapshot: AmmunitionSnapshot): AmmunitionSnapshotId {
  const base = snapshotFingerprint(snapshot);
  let id = base;
  for (let n = 2; Object.hasOwn(snapshots, id); n++) id = `${base}-${n}`;
  return id;
}

// Whether an Ammunition Item is equivalent to a snapshot: the basis for
// merging unloaded ammunition into an existing loose stack.
export function itemMatchesSnapshot(item: AmmunitionSource, snapshot: AmmunitionSnapshot): boolean {
  return snapshotsEquivalent(snapshotAmmunition(item), snapshot);
}

// ── Reconstruction ───────────────────────────────────────────────────────

// Creation data for a loose Ammunition Item equivalent to the snapshot,
// for unloading when no equivalent stack exists. Felt and actual weight
// are restored from their authored bases; inventory state starts carried
// and unequipped.
export function reconstructAmmunition(snapshot: AmmunitionSnapshot, quantity: number): {
  name: string;
  type: "ammunition";
  img?: string;
  system: Record<string, unknown>;
} {
  return {
    name: snapshot.name,
    type: "ammunition",
    ...(snapshot.img ? { img: snapshot.img } : {}),
    system: {
      identifier: snapshot.identifier,
      description: snapshot.description,
      tags: [...snapshot.tags],
      changes: clone(snapshot.changes),
      grants: clone(snapshot.grants),
      caliber: snapshot.caliber,
      abbreviation: snapshot.abbreviation,
      attackOverrides: clone(snapshot.attackOverrides),
      weight: { felt: { base: snapshot.weight.felt.base }, actual: { base: snapshot.weight.actual.base } },
      price: { base: snapshot.price.base },
      quantity,
      carried: true,
      equipped: false,
    },
  };
}
