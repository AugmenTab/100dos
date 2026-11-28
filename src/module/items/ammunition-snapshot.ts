import type { Changes } from "../change.js";
import type { AmmunitionData, AmmunitionDefinition } from "./ammunition.js";
import type { GrantData } from "./grants.js";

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

// Object keys are sorted (their order means nothing). Array order is kept
// — the order of Changes, grants, and the like can be meaningful — except
// for the arrays that are sets: Tags and damage types.
const SET_ARRAYS = new Set(["tags", "damageTypes", "types"]);

// Per-copy ids (a Change's or grant's own id, the source document a Change
// was copied from) don't distinguish two definitions. No authored property
// of an Ammunition definition is named `id` or `source`, at any depth.
const IDENTITY_IGNORED = new Set(["id", "source"]);

function canonicalValue(value: unknown, key: string | null): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => canonicalValue(item, null));
    if (key !== null && SET_ARRAYS.has(key) && items.every((item) => typeof item === "string")) {
      return [...new Set(items as string[])].sort();
    }
    return items;
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      if (IDENTITY_IGNORED.has(k)) continue;
      const v = (value as Record<string, unknown>)[k];
      if (v === undefined) continue;
      result[k] = canonicalValue(v, k);
    }
    return result;
  }
  return value;
}

// The deterministic serialization two snapshots are compared by. Strings
// are compared exactly; only normalization that can't change meaning is
// applied. Caliber is compared as authored here: equivalence is about the
// whole definition, not compatibility.
export function canonicalSnapshot(snapshot: AmmunitionSnapshot): string {
  return JSON.stringify(canonicalValue(snapshot, null));
}

// 32-bit FNV-1a, as eight hex digits. A candidate filter only: equal
// fingerprints are confirmed by canonical equality.
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function snapshotFingerprint(snapshot: AmmunitionSnapshot): string {
  return fnv1a(canonicalSnapshot(snapshot));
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
// event a non-equivalent snapshot already holds it.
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
