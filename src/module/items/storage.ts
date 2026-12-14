import { calibersMatch, type Caliber } from "./caliber.js";
import type { AmmunitionSnapshot, AmmunitionSnapshotId } from "./ammunition-snapshot.js";
import { identityErrors } from "../identity.js";

export type { AmmunitionSnapshot, AmmunitionSnapshotId };

// A run of identical loaded rounds. The sequence is run-length encoded.
export type LoadedAmmunition = {
  ammunitionId: AmmunitionSnapshotId;
  quantity: number;
};

export type AmmunitionPatternEntry = {
  ammunitionId: AmmunitionSnapshotId;
  quantity: number;
};

// A repeating loading pattern. Expanded, the entries form one cycle (Tracer
// × 1, Standard × 2 → T S S); `position` is the index within that cycle of
// the round at the head of the loaded sequence — the phase of the next
// round to be fired. Firing a round advances it; Top-Up walks it back.
export type AmmunitionPattern = {
  entries: AmmunitionPatternEntry[];
  position: number;
};

// Ordered discrete ammunition. Each distinct snapshot is stored once,
// referenced by the sequence and the pattern; `sequence` is in firing
// order, first entry next. The round count is derived, never stored.
export type RoundStorage = {
  ammunition: Record<AmmunitionSnapshotId, AmmunitionSnapshot>;
  sequence: LoadedAmmunition[];
  pattern: AmmunitionPattern | null;
};

// A rechargeable integer resource (a Battery's charge).
export type RechargeableStorage = {
  value: number;
};

// A refillable homogeneous resource (a Tank's fuel or chemical), with the
// snapshot of what it holds. Empty exactly when it holds no snapshot.
export type RefillableStorage = {
  ammunition: AmmunitionSnapshot | null;
  value: number;
};

export type AmmunitionStorage =
  | ({ type: "magazine" } & RoundStorage)
  | ({ type: "belt" } & RoundStorage)
  | ({ type: "tube" } & RoundStorage)
  | ({ type: "battery" } & RechargeableStorage)
  | ({ type: "tank" } & RefillableStorage);

export type StorageType = AmmunitionStorage["type"];

export type RoundStorageType = "magazine" | "belt" | "tube";

export type DiscreteStorage = Extract<AmmunitionStorage, { type: RoundStorageType }>;
export type BatteryStorage = Extract<AmmunitionStorage, { type: "battery" }>;
export type TankStorage = Extract<AmmunitionStorage, { type: "tank" }>;

export const STORAGE_TYPES: Record<StorageType, string> = {
  magazine: "DOS100.magazine.storage.types.magazine",
  belt: "DOS100.magazine.storage.types.belt",
  tube: "DOS100.magazine.storage.types.tube",
  battery: "DOS100.magazine.storage.types.battery",
  tank: "DOS100.magazine.storage.types.tank",
};

export const ROUND_STORAGE_TYPES = new Set<StorageType>(["magazine", "belt", "tube"]);

export function isStorageType(value: unknown): value is StorageType {
  return typeof value === "string" && Object.hasOwn(STORAGE_TYPES, value);
}

export function isDiscreteStorage(storage: AmmunitionStorage): storage is DiscreteStorage {
  return ROUND_STORAGE_TYPES.has(storage.type);
}

export function emptyStorage(type: StorageType): AmmunitionStorage {
  switch (type) {
    case "battery":
      return { type, value: 0 };
    case "tank":
      return { type, ammunition: null, value: 0 };
    default:
      return { type, ammunition: {}, sequence: [], pattern: null };
  }
}

// ── Counting ─────────────────────────────────────────────────────────────

export function sequenceCount(sequence: LoadedAmmunition[]): number {
  return sequence.reduce((sum, run) => sum + run.quantity, 0);
}

// The current stored amount: rounds, charge, or resource units.
export function storedCount(storage: AmmunitionStorage): number {
  return isDiscreteStorage(storage) ? sequenceCount(storage.sequence) : storage.value;
}

export function isEmptyStorage(storage: AmmunitionStorage): boolean {
  return storedCount(storage) === 0;
}

// Merges adjacent runs of the same snapshot and drops empty runs.
export function coalesceSequence(sequence: LoadedAmmunition[]): LoadedAmmunition[] {
  const result: LoadedAmmunition[] = [];
  for (const run of sequence) {
    if (run.quantity <= 0) continue;
    const last = result[result.length - 1];
    if (last && last.ammunitionId === run.ammunitionId) last.quantity += run.quantity;
    else result.push({ ammunitionId: run.ammunitionId, quantity: run.quantity });
  }
  return result;
}

// Totals per snapshot in a sequence.
export function sequenceTotals(sequence: LoadedAmmunition[]): Map<AmmunitionSnapshotId, number> {
  const totals = new Map<AmmunitionSnapshotId, number>();
  for (const run of sequence) totals.set(run.ammunitionId, (totals.get(run.ammunitionId) ?? 0) + run.quantity);
  return totals;
}

// ── Patterns ─────────────────────────────────────────────────────────────

export function patternCycleLength(entries: AmmunitionPatternEntry[]): number {
  return entries.reduce((sum, entry) => sum + entry.quantity, 0);
}

// The snapshot at a cycle index (taken modulo the cycle length).
export function patternAt(entries: AmmunitionPatternEntry[], index: number): AmmunitionSnapshotId | null {
  const length = patternCycleLength(entries);
  if (length === 0) return null;
  let i = ((index % length) + length) % length;
  for (const entry of entries) {
    if (i < entry.quantity) return entry.ammunitionId;
    i -= entry.quantity;
  }
  return null;
}

// The first `count` rounds of the pattern starting at a cycle index, as a
// run-length encoded sequence.
export function expandPattern(entries: AmmunitionPatternEntry[], count: number, start = 0): LoadedAmmunition[] {
  const rounds: LoadedAmmunition[] = [];
  for (let i = 0; i < count; i++) {
    const id = patternAt(entries, start + i);
    if (id === null) break;
    rounds.push({ ammunitionId: id, quantity: 1 });
  }
  return coalesceSequence(rounds);
}

// Advances a pattern's phase for `fired` rounds removed from the head.
export function advancePattern(pattern: AmmunitionPattern | null, fired: number): AmmunitionPattern | null {
  if (!pattern) return null;
  const length = patternCycleLength(pattern.entries);
  return length === 0 ? pattern : { ...pattern, position: (pattern.position + fired) % length };
}

// Removes `count` rounds from the head of discrete storage, as firing
// will. The pattern's phase advances with them. For future Attack
// execution and for tests; returns the storage unchanged when empty.
export function consumeRounds(storage: DiscreteStorage, count: number): DiscreteStorage {
  let remaining = Math.max(0, Math.min(count, sequenceCount(storage.sequence)));
  const fired = remaining;
  const sequence: LoadedAmmunition[] = [];
  for (const run of storage.sequence) {
    const take = Math.min(remaining, run.quantity);
    remaining -= take;
    if (run.quantity - take > 0) sequence.push({ ammunitionId: run.ammunitionId, quantity: run.quantity - take });
  }
  return { ...storage, sequence, pattern: advancePattern(storage.pattern, fired) };
}

// Drops snapshots referenced by neither the sequence nor the pattern.
export function pruneSnapshots<S extends RoundStorage>(storage: S): S {
  const used = new Set<string>([
    ...storage.sequence.map((run) => run.ammunitionId),
    ...(storage.pattern?.entries.map((entry) => entry.ammunitionId) ?? []),
  ]);
  const ammunition = Object.fromEntries(Object.entries(storage.ammunition).filter(([id]) => used.has(id)));
  return { ...storage, ammunition };
}

// ── Contents accounting ──────────────────────────────────────────────────

// The unit actual weight and price of everything stored, summed. A
// snapshot keeps only authored unit values, and with no modifications
// yet the derived unit value equals the authored one. Batteries hold no
// physical ammunition.
export function contentsTotals(storage: AmmunitionStorage): { weight: number; feltWeight: number; price: number } {
  const totals = { weight: 0, feltWeight: 0, price: 0 };
  const add = (snapshot: AmmunitionSnapshot | undefined | null, quantity: number): void => {
    if (!snapshot) return;
    totals.weight += snapshot.weight.actual.base * quantity;
    totals.feltWeight += snapshot.weight.felt.base * quantity;
    totals.price += snapshot.price.base * quantity;
  };
  if (isDiscreteStorage(storage)) for (const run of storage.sequence) add(storage.ammunition[run.ammunitionId], run.quantity);
  else if (storage.type === "tank") add(storage.ammunition, storage.value);
  return totals;
}

// ── Presentation ─────────────────────────────────────────────────────────

export type SequenceRun = { ammunitionId: string; label: string; quantity: number };

// Readable runs in firing order, using each snapshot's abbreviation, for
// a compact sequence display ("T ×1 · S ×2 · …") that stays practical for
// thousands of rounds.
export function describeSequence(
  storage: RoundStorage,
  abbreviate: (snapshot: AmmunitionSnapshot | undefined) => string,
): SequenceRun[] {
  return storage.sequence.map((run) => ({ ammunitionId: run.ammunitionId, label: abbreviate(storage.ammunition[run.ammunitionId]), quantity: run.quantity }));
}

// ── Validation ───────────────────────────────────────────────────────────

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function snapshotErrors(value: unknown, path: string): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an ammunition snapshot`];
  const snapshot = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of ["name", "caliber", "abbreviation", "identifier", "description"]) {
    if (typeof snapshot[key] !== "string") errors.push(`${path}.${key} must be a string`);
  }
  const weight = snapshot["weight"] as { felt?: { base?: unknown }; actual?: { base?: unknown } } | undefined;
  if (typeof weight?.actual?.base !== "number" || typeof weight?.felt?.base !== "number") errors.push(`${path}.weight must have felt and actual base weights`);
  if (typeof (snapshot["price"] as { base?: unknown } | undefined)?.base !== "number") errors.push(`${path}.price must have a base`);
  if (!Array.isArray(snapshot["tags"])) errors.push(`${path}.tags must be a list`);
  // Absent in a snapshot stored before they existed.
  for (const key of ["materials", "attackProperties"]) {
    if (snapshot[key] !== undefined) errors.push(...identityErrors(snapshot[key], `${path}.${key}`));
  }
  // Absent in a snapshot stored before availability existed.
  if (snapshot["faction"] !== undefined && typeof snapshot["faction"] !== "string") errors.push(`${path}.faction must be a string`);
  if (snapshot["civilian"] !== undefined && typeof snapshot["civilian"] !== "boolean") errors.push(`${path}.civilian must be a boolean`);
  return errors;
}

function runsErrors(value: unknown, path: string, ammunition: Record<string, unknown>): string[] {
  if (!Array.isArray(value)) return [`${path} must be a list`];
  return value.flatMap((run, i) => {
    const at = `${path}.${i}`;
    if (run === null || typeof run !== "object") return [`${at} must be an object`];
    const { ammunitionId, quantity, ...rest } = run as Record<string, unknown>;
    const errors: string[] = [];
    if (typeof ammunitionId !== "string" || !Object.hasOwn(ammunition, ammunitionId)) errors.push(`${at}.ammunitionId does not name a stored snapshot`);
    if (!isPositiveInteger(quantity)) errors.push(`${at}.quantity must be a positive integer`);
    if (Object.keys(rest).length > 0) errors.push(`${at} has unexpected fields`);
    return errors;
  });
}

function exactKeys(value: Record<string, unknown>, expected: string[], path: string, type: string): string[] {
  const keys = Object.keys(value).filter((key) => key !== "type").sort();
  const want = [...expected].sort();
  return keys.join(",") === want.join(",") ? [] : [`${path} for ${type} must have exactly: ${want.join(", ")}`];
}

// Structural validation of the storage union: the discriminator decides
// which fields exist, and every reference resolves.
export function storageErrors(value: unknown, path = "storage"): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const storage = value as Record<string, unknown>;
  const type = storage["type"];
  if (!isStorageType(type)) return [`${path}.type is invalid`];
  switch (type) {
    case "battery": {
      const errors = exactKeys(storage, ["value"], path, type);
      if (!isNonNegativeInteger(storage["value"])) errors.push(`${path}.value must be a nonnegative integer`);
      return errors;
    }
    case "tank": {
      const errors = exactKeys(storage, ["ammunition", "value"], path, type);
      if (!isNonNegativeInteger(storage["value"])) errors.push(`${path}.value must be a nonnegative integer`);
      if (storage["ammunition"] !== null) errors.push(...snapshotErrors(storage["ammunition"], `${path}.ammunition`));
      if (storage["value"] === 0 && storage["ammunition"] !== null) errors.push(`${path}: an empty tank holds no ammunition`);
      if (isPositiveInteger(storage["value"]) && storage["ammunition"] === null) errors.push(`${path}: a filled tank must record its ammunition`);
      return errors;
    }
    default: {
      const errors = exactKeys(storage, ["ammunition", "sequence", "pattern"], path, type);
      const ammunition = storage["ammunition"];
      if (ammunition === null || typeof ammunition !== "object" || Array.isArray(ammunition)) return [...errors, `${path}.ammunition must be an object`];
      for (const [id, snapshot] of Object.entries(ammunition)) errors.push(...snapshotErrors(snapshot, `${path}.ammunition.${id}`));
      const known = ammunition as Record<string, unknown>;
      errors.push(...runsErrors(storage["sequence"], `${path}.sequence`, known));
      const pattern = storage["pattern"];
      if (pattern !== null) {
        if (typeof pattern !== "object" || Array.isArray(pattern)) return [...errors, `${path}.pattern must be an object or null`];
        const { entries, position } = pattern as Record<string, unknown>;
        errors.push(...runsErrors(entries, `${path}.pattern.entries`, known));
        if (Array.isArray(entries) && entries.length === 0) errors.push(`${path}.pattern must have at least one entry`);
        const length = Array.isArray(entries) ? patternCycleLength(entries as AmmunitionPatternEntry[]) : 0;
        if (!isNonNegativeInteger(position) || (length > 0 && position >= length)) errors.push(`${path}.pattern.position must be within the pattern`);
      }
      return errors;
    }
  }
}

// Problems with storage in the context of its Magazine: capacity and
// Caliber compatibility of what is actually stored.
export function storageJointErrors(storage: AmmunitionStorage, capacity: number, caliber: Caliber): string[] {
  const errors: string[] = [];
  if (!isPositiveInteger(capacity)) errors.push("capacity must be a positive integer");
  const count = storedCount(storage);
  if (count > capacity) errors.push(`stored amount ${count} exceeds capacity ${capacity}`);
  const contained: AmmunitionSnapshot[] = isDiscreteStorage(storage)
    ? [...sequenceTotals(storage.sequence).keys()].map((id) => storage.ammunition[id]!).filter(Boolean)
    : storage.type === "tank" && storage.ammunition
      ? [storage.ammunition]
      : [];
  for (const snapshot of contained) {
    if (!calibersMatch(snapshot.caliber, caliber)) errors.push(`stored ${snapshot.name} (${snapshot.caliber}) does not match Caliber ${caliber}`);
  }
  return errors;
}

// Whether replacing storage would silently destroy contents: a populated
// storage may not change type. Returns the reason, or null when allowed.
export function storageTypeChangeError(before: AmmunitionStorage, after: AmmunitionStorage): string | null {
  if (before.type === after.type || isEmptyStorage(before)) return null;
  return "DOS100.magazine.errors.typeChangePopulated";
}
