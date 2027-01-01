import {
  type AmmunitionSnapshot,
  SNAPSHOT_PATHS,
  canonicalSnapshot,
  findEquivalentSnapshot,
  newSnapshotId,
  reconstructAmmunition,
  snapshotAmmunition,
} from "../items/ammunition-snapshot.js";
import { ledgerOf, nextLedger } from "../execution/pending-use.js";
import { calibersMatch } from "../items/caliber.js";
import {
  type AmmunitionPatternEntry,
  type AmmunitionStorage,
  type DiscreteStorage,
  type LoadedAmmunition,
  type TankStorage,
  coalesceSequence,
  isDiscreteStorage,
  patternAt,
  patternCycleLength,
  pruneSnapshots,
  sequenceCount,
  sequenceTotals,
  storedCount,
} from "../items/storage.js";
import {
  type WeaponAmmunition,
  installedMagazineId,
  magazineIncompatibility,
  weaponHolding,
} from "../items/weapon-ammunition.js";
import {
  EMPTY_SUMMARY,
  type Expectation,
  type InventoryPlan,
  type OperationKind,
  type OperationSummary,
  type PlanResult,
  type PlannedCreate,
  type PlannedUpdate,
  type StopReason,
  expectSource,
  getPath,
  planErr,
  planOk,
} from "./plan.js";

// ── Views ────────────────────────────────────────────────────────────────

// The planners read plain views of the Actor's Items, so they stay pure.
// `source` is the document's full stored data (toObject()), kept so a
// deletion can be recorded and reversed.
export type AmmunitionView = {
  id: string;
  name: string;
  img: string;
  system: Parameters<typeof snapshotAmmunition>[0]["system"] & { quantity: number };
  source: Record<string, unknown>;
};

export type MagazineView = {
  id: string;
  name: string;
  system: { family: string; caliber: string; capacity: number; storage: AmmunitionStorage; containerId?: string | null };
  source: Record<string, unknown>;
};

export type WeaponView = {
  id: string;
  name: string;
  system: { ammunition: WeaponAmmunition; containerId?: string | null };
  source: Record<string, unknown>;
};

export type InventoryView = {
  ammunition: AmmunitionView[];
  magazines: MagazineView[];
  weapons: WeaponView[];
  // A fresh document id (foundry.utils.randomID in the client; a
  // deterministic counter in tests).
  newId: () => string;
};

export function isInternalMagazine(view: InventoryView, magazineId: string): boolean {
  return weaponHolding(view.weapons, magazineId)?.system.ammunition.type === "internal";
}

// ── The loose-ammunition pool ────────────────────────────────────────────

type PoolEntry = {
  snapshot: AmmunitionSnapshot;
  canonical: string;
  stacks: { view: AmmunitionView; taken: number; added: number }[];
  // Rounds coming back out of storage, available to be reloaded before
  // any loose stack is drawn on.
  returned: number;
};

// Compatible loose ammunition grouped by equivalence, plus whatever an
// operation returns from storage. Taking draws returned rounds first, then
// stacks in inventory order; anything left over is merged back into an
// equivalent stack, or a reconstructed one when none exists.
class AmmunitionPool {
  #entries: PoolEntry[] = [];

  constructor(private readonly view: InventoryView, caliber: string) {
    for (const stack of view.ammunition) {
      if (!calibersMatch(stack.system.caliber, caliber)) continue;
      const entry = this.#entry(snapshotAmmunition(stack));
      entry.stacks.push({ view: stack, taken: 0, added: 0 });
    }
  }

  #entry(snapshot: AmmunitionSnapshot): PoolEntry {
    const canonical = canonicalSnapshot(snapshot);
    let entry = this.#entries.find((e) => e.canonical === canonical);
    if (!entry) {
      entry = { snapshot, canonical, stacks: [], returned: 0 };
      this.#entries.push(entry);
    }
    return entry;
  }

  available(snapshot: AmmunitionSnapshot): number {
    const entry = this.#entry(snapshot);
    return entry.returned + entry.stacks.reduce((sum, s) => sum + s.view.system.quantity - s.taken + s.added, 0);
  }

  give(snapshot: AmmunitionSnapshot, quantity: number): void {
    if (quantity > 0) this.#entry(snapshot).returned += quantity;
  }

  // Takes up to `quantity`; returns how many were taken.
  take(snapshot: AmmunitionSnapshot, quantity: number): number {
    const entry = this.#entry(snapshot);
    let remaining = quantity;
    const fromReturned = Math.min(entry.returned, remaining);
    entry.returned -= fromReturned;
    remaining -= fromReturned;
    for (const stack of entry.stacks) {
      if (remaining === 0) break;
      const free = stack.view.system.quantity - stack.taken + stack.added;
      const draw = Math.min(free, remaining);
      stack.taken += draw;
      remaining -= draw;
    }
    return quantity - remaining;
  }

  // The document changes the pool's movements amount to. Stacks emptied by
  // loading are deleted; leftover returned rounds merge into the first
  // equivalent stack, else into a reconstructed one.
  settle(): { creates: PlannedCreate[]; updates: PlannedUpdate[]; deletes: { _id: string; data: Record<string, unknown> }[]; expectations: Expectation[]; returned: number } {
    const creates: PlannedCreate[] = [];
    const updates: PlannedUpdate[] = [];
    const deletes: { _id: string; data: Record<string, unknown> }[] = [];
    const expectations: Expectation[] = [];
    let returned = 0;
    for (const entry of this.#entries) {
      if (entry.returned > 0) {
        returned += entry.returned;
        const [first] = entry.stacks;
        if (first) first.added += entry.returned;
        else {
          const _id = this.view.newId();
          creates.push({ _id, data: { _id, ...reconstructAmmunition(entry.snapshot, entry.returned) } });
          expectations.push({ _id, absent: true });
        }
        entry.returned = 0;
      }
      for (const stack of entry.stacks) {
        if (stack.taken === 0 && stack.added === 0) continue;
        const before = stack.view.system.quantity;
        const after = before - stack.taken + stack.added;
        // Still as many, and still the same ammunition.
        expectations.push(expectSource(stack.view.id, stack.view.source, ["system.quantity", ...SNAPSHOT_PATHS]));
        // TODO: a depleted Ammunition stack should stay in inventory at
        // quantity 0 (an update), not be deleted.
        if (after === 0) deletes.push({ _id: stack.view.id, data: stack.view.source });
        else updates.push({ _id: stack.view.id, set: { "system.quantity": after } });
      }
    }
    return { creates, updates, deletes, expectations, returned };
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────

function magazine(view: InventoryView, id: string): PlanResult<MagazineView> {
  const found = view.magazines.find((m) => m.id === id);
  return found ? planOk(found) : planErr("notFound", id);
}

// ── Whose contents can change ────────────────────────────────────────────
//
// A Magazine's contents change apart from its installation: Top-Up,
// Refill, Unload, Drain, Fill and Recharge name the Magazine, never a
// Weapon. What they may change depends on the storage kind:
// - discrete rounds in a detachable Magazine change only while it is a
//   spare; installed (in this Weapon or another), it is ejected first;
// - a Battery is recharged, and a Tank filled or drained, in place;
// - a Weapon's internal storage is locked there, and always manageable.
// Planned here, so every surface (Combat, the Magazine sheet, the
// Workbench) refuses alike, and a spare's plan expects it still loose at
// commit (`unheld`): installed meanwhile, the plan fails as stale. The
// Weapon's link is never consulted, so a spare's operation can't be
// retargeted by a change to what some Weapon holds.
// Unload & Delete is cleanup, not a content edit: it unloads whatever is
// installed, under its own expectations (see planUnloadAndDelete).
export function contentsBlocker(view: InventoryView, target: MagazineView): PlanResult<Expectation[]> {
  if (!isDiscreteStorage(target.system.storage)) return planOk([]);
  const holder = weaponHolding(view.weapons, target.id);
  if (!holder) return planOk([{ _id: target.id, unheld: true }]);
  if (holder.system.ammunition.type === "internal") return planOk([]);
  return planErr("contentsInstalled", holder.name);
}

// A content planner, refused or given its placement expectation.
function contents(view: InventoryView, magazineId: string, plan: () => PlanResult): PlanResult {
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const check = contentsBlocker(view, found.value);
  if (!check.ok) return check;
  const planned = plan();
  if (!planned.ok || check.value.length === 0) return planned;
  return planOk({ ...planned.value, expectations: [...planned.value.expectations, ...check.value] });
}

function assemble(
  kind: OperationKind,
  target: MagazineView,
  storage: AmmunitionStorage,
  pool: AmmunitionPool | null,
  summary: Partial<OperationSummary>,
): InventoryPlan {
  const settled = pool?.settle() ?? { creates: [], updates: [], deletes: [], expectations: [], returned: 0 };
  return {
    kind,
    creates: settled.creates,
    updates: [{ _id: target.id, set: { "system.storage": storage } }, ...settled.updates],
    deletes: settled.deletes,
    expectations: [{ _id: target.id, values: { "system.storage": target.system.storage } }, ...settled.expectations],
    summary: { ...EMPTY_SUMMARY, returned: settled.returned, ...summary },
  };
}

// Everything stored in discrete storage, returned to the pool.
function returnContents(storage: DiscreteStorage, pool: AmmunitionPool): number {
  let count = 0;
  for (const [id, quantity] of sequenceTotals(storage.sequence)) {
    const snapshot = storage.ammunition[id];
    if (!snapshot) continue;
    pool.give(snapshot, quantity);
    count += quantity;
  }
  return count;
}

// Stores a snapshot in a snapshot table, reusing an equivalent one.
function intern(table: Record<string, AmmunitionSnapshot>, snapshot: AmmunitionSnapshot): string {
  const existing = findEquivalentSnapshot(table, snapshot);
  if (existing !== null) return existing;
  const id = newSnapshotId(table, snapshot);
  table[id] = snapshot;
  return id;
}

// ── Refill ───────────────────────────────────────────────────────────────

export type PatternInput = { snapshot: AmmunitionSnapshot; quantity: number }[];

// Builds a fresh loading from a repeating pattern. Current contents are
// returned to loose inventory *first*, so they count as available: a
// Refill is never refused merely because the ammunition it needs is
// already inside the Magazine. Loading stops at capacity or at the first
// pattern entry that can't be supplied — never substituting or skipping.
export function planRefill(view: InventoryView, magazineId: string, pattern: PatternInput): PlanResult {
  return contents(view, magazineId, () => refill(view, magazineId, pattern));
}

function refill(view: InventoryView, magazineId: string, pattern: PatternInput): PlanResult {
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const target = found.value;
  const storage = target.system.storage;
  if (!isDiscreteStorage(storage)) return planErr("notDiscrete");
  if (pattern.length === 0) return planErr("emptyPattern");
  if (pattern.some((entry) => !Number.isInteger(entry.quantity) || entry.quantity <= 0)) return planErr("invalidPattern");
  const incompatible = pattern.find((entry) => !calibersMatch(entry.snapshot.caliber, target.system.caliber));
  if (incompatible) return planErr("incompatibleCaliber", incompatible.snapshot.name);

  const pool = new AmmunitionPool(view, target.system.caliber);
  returnContents(storage, pool);

  const table: Record<string, AmmunitionSnapshot> = {};
  const entries: AmmunitionPatternEntry[] = pattern.map((entry) => ({ ammunitionId: intern(table, entry.snapshot), quantity: entry.quantity }));
  const rounds: LoadedAmmunition[] = [];
  let stopped: StopReason = { reason: "capacity" };
  for (let index = 0; rounds.length < target.system.capacity; index++) {
    const id = patternAt(entries, index)!;
    if (pool.take(table[id]!, 1) === 0) {
      stopped = { reason: "unavailable", ammunition: table[id]!.name, position: rounds.length };
      break;
    }
    rounds.push({ ammunitionId: id, quantity: 1 });
  }
  const next: DiscreteStorage = pruneSnapshots({
    type: storage.type,
    ammunition: table,
    sequence: coalesceSequence(rounds),
    pattern: { entries, position: 0 },
  });
  return planOk(assemble("refill", target, next, pool, { loaded: rounds.length, stopped }));
}

// ── Top-Up ───────────────────────────────────────────────────────────────

// Adds rounds in front of the existing loaded rounds, walking the
// persisted pattern backward from its current phase, so the result reads
// as though the pattern had been loaded whole. Existing rounds are never
// removed or reordered.
// TODO: Top-Up should add the Actor's Single Loading reload value in
// rounds, not fill to capacity. Blocked on the Actor work, which is
// where that value will be derived.
export function planTopUp(view: InventoryView, magazineId: string): PlanResult {
  return contents(view, magazineId, () => topUp(view, magazineId));
}

function topUp(view: InventoryView, magazineId: string): PlanResult {
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const target = found.value;
  const storage = target.system.storage;
  if (!isDiscreteStorage(storage)) return planErr("notDiscrete");
  const pattern = storage.pattern;
  if (pattern === null || patternCycleLength(pattern.entries) === 0) return planErr("noPattern");
  const current = sequenceCount(storage.sequence);
  if (current >= target.system.capacity) return planErr("full");

  const pool = new AmmunitionPool(view, target.system.caliber);
  const length = patternCycleLength(pattern.entries);
  const added: string[] = [];
  let position = pattern.position;
  let stopped: StopReason = { reason: "capacity" };
  while (current + added.length < target.system.capacity) {
    const previous = (position - 1 + length) % length;
    const id = patternAt(pattern.entries, previous)!;
    const snapshot = storage.ammunition[id];
    if (!snapshot || !calibersMatch(snapshot.caliber, target.system.caliber) || pool.take(snapshot, 1) === 0) {
      stopped = { reason: "unavailable", ammunition: snapshot?.name ?? id, position: added.length };
      break;
    }
    added.push(id);
    position = previous;
  }
  if (added.length === 0) return planErr("insufficient", stopped.reason === "unavailable" ? stopped.ammunition : undefined);
  const prepended = added.reverse().map((ammunitionId) => ({ ammunitionId, quantity: 1 }));
  const next: DiscreteStorage = {
    ...storage,
    sequence: coalesceSequence([...prepended, ...storage.sequence]),
    pattern: { ...pattern, position },
  };
  return planOk(assemble("topUp", target, next, pool, { loaded: added.length, stopped }));
}

// ── Unload and Drain ─────────────────────────────────────────────────────

// Returns everything stored to loose inventory, merging into equivalent
// stacks or reconstructing them. The pattern is kept (for a later Refill
// or Top-Up) with its phase reset; snapshots only it references stay.
export function planUnload(view: InventoryView, magazineId: string): PlanResult {
  return contents(view, magazineId, () => unload(view, magazineId));
}

function unload(view: InventoryView, magazineId: string): PlanResult {
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const target = found.value;
  const storage = target.system.storage;
  if (storage.type === "tank" || storage.type === "battery") return drain(view, magazineId);
  if (!isDiscreteStorage(storage)) return planErr("notDiscrete");
  if (sequenceCount(storage.sequence) === 0) return planErr("empty");
  const pool = new AmmunitionPool(view, target.system.caliber);
  returnContents(storage, pool);
  const next = pruneSnapshots({ ...storage, sequence: [], pattern: storage.pattern ? { ...storage.pattern, position: 0 } : null });
  return planOk(assemble("unload", target, next, pool, {}));
}

// Empties a Tank back into an equivalent loose stack, or a Battery's
// charge to zero (a charge isn't ammunition, so nothing is returned).
export function planDrain(view: InventoryView, magazineId: string): PlanResult {
  return contents(view, magazineId, () => drain(view, magazineId));
}

function drain(view: InventoryView, magazineId: string): PlanResult {
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const target = found.value;
  const storage = target.system.storage;
  if (storage.type === "battery") {
    if (storage.value === 0) return planErr("empty");
    return planOk(assemble("drain", target, { type: "battery", value: 0 }, null, {}));
  }
  if (storage.type !== "tank") return planErr("notTank");
  if (storage.value === 0 || storage.ammunition === null) return planErr("empty");
  const pool = new AmmunitionPool(view, target.system.caliber);
  pool.give(storage.ammunition, storage.value);
  return planOk(assemble("drain", target, { type: "tank", ammunition: null, value: 0 }, pool, {}));
}

// ── Unload & Delete ──────────────────────────────────────────────────────

// Deleting a loaded Magazine, or a Weapon with a loaded internal one,
// after returning the contents to loose inventory — as one operation, so
// the contents are never returned without the deletion or deleted
// without being returned, and its reversal restores the Item with its
// contents. The deleted Magazine isn't updated first: its recorded source
// is its loaded state. A detachable Magazine's holder loses its link in
// the same operation.
export function planUnloadAndDelete(view: InventoryView, itemId: string): PlanResult {
  const weapon = view.weapons.find((w) => w.id === itemId);
  const magazineId = weapon ? installedMagazineId(weapon.system.ammunition) : itemId;
  if (weapon && weapon.system.ammunition.type !== "internal") return planErr("notDetachable");
  if (!magazineId) return planErr("nothingInstalled");
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const target = found.value;
  const unloaded = target.system.storage.type === "tank" ? drain(view, magazineId) : unload(view, magazineId);
  if (!unloaded.ok) return unloaded;
  const plan = unloaded.value;
  const holder = weapon ? null : weaponHolding(view.weapons, magazineId);
  if (holder && holder.system.ammunition.type === "internal") return planErr("internalMagazine");
  const holderUpdates = holder && holder.system.ammunition.type === "detachable"
    ? [{ _id: holder.id, set: { "system.ammunition": { ...holder.system.ammunition, magazineId: null } } }]
    : [];
  return planOk({
    ...plan,
    kind: "unloadAndDelete",
    updates: [...plan.updates.filter((u) => u._id !== magazineId), ...holderUpdates],
    deletes: [
      ...plan.deletes,
      { _id: target.id, data: target.source },
      ...(weapon ? [{ _id: weapon.id, data: weapon.source }] : []),
    ],
    expectations: [
      ...plan.expectations,
      ...holderUpdates.map((u) => ({ _id: u._id, values: { "system.ammunition": holder!.system.ammunition } })),
      ...(weapon ? [{ _id: weapon.id, values: { "system.ammunition": weapon.system.ammunition } }] : []),
    ],
  });
}

// ── Tank fill ────────────────────────────────────────────────────────────

// Fills a Tank from one loose stack, up to capacity (or `amount`). A
// populated Tank only accepts equivalent ammunition: replacing its
// resource needs a drain first.
export function planFill(view: InventoryView, magazineId: string, stackId: string, amount?: number): PlanResult {
  return contents(view, magazineId, () => fill(view, magazineId, stackId, amount));
}

function fill(view: InventoryView, magazineId: string, stackId: string, amount?: number): PlanResult {
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const target = found.value;
  const storage = target.system.storage;
  if (storage.type !== "tank") return planErr("notTank");
  const stack = view.ammunition.find((a) => a.id === stackId);
  if (!stack) return planErr("notFound", stackId);
  if (!calibersMatch(stack.system.caliber, target.system.caliber)) return planErr("incompatibleCaliber", stack.name);
  const snapshot = snapshotAmmunition(stack);
  if (storage.ammunition !== null && canonicalSnapshot(storage.ammunition) !== canonicalSnapshot(snapshot)) {
    return planErr("incompatibleTank", stack.name);
  }
  const room = target.system.capacity - storage.value;
  if (room <= 0) return planErr("full");
  const wanted = amount === undefined ? room : amount;
  if (!Number.isInteger(wanted) || wanted <= 0) return planErr("invalidAmount");
  const pool = new AmmunitionPool({ ...view, ammunition: [stack] }, target.system.caliber);
  const taken = pool.take(snapshot, Math.min(wanted, room));
  if (taken === 0) return planErr("insufficient", stack.name);
  const next: TankStorage = { type: "tank", ammunition: storage.ammunition ?? snapshot, value: storage.value + taken };
  return planOk(assemble("fill", target, next, pool, { loaded: taken, stopped: taken < wanted && taken < room ? { reason: "unavailable", ammunition: stack.name, position: taken } : null }));
}

// ── Battery ──────────────────────────────────────────────────────────────

// Manual recharge: sets a Battery's charge (full by default). Recharging
// consumes no loose ammunition; time and conditions are deferred.
export function planRecharge(view: InventoryView, magazineId: string, value?: number): PlanResult {
  return contents(view, magazineId, () => recharge(view, magazineId, value));
}

function recharge(view: InventoryView, magazineId: string, value?: number): PlanResult {
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const target = found.value;
  const storage = target.system.storage;
  if (storage.type !== "battery") return planErr("notBattery");
  const next = value === undefined ? target.system.capacity : value;
  if (!Number.isInteger(next) || next < 0 || next > target.system.capacity) return planErr("invalidAmount");
  if (next === storage.value) return planErr("nothingToDo");
  return planOk(assemble("recharge", target, { type: "battery", value: next }, null, { loaded: Math.max(0, next - storage.value) }));
}

// ── Quantity and charges ─────────────────────────────────────────────────

// Sets numbers on one Item (a quantity, its uses), each expected to still
// hold what the change was worked out from. `basis` names what else allowed
// it (a use's stack, which must be one object to spend charges), expected
// unchanged too. `spend` also names the change in the Item's spend ledger
// (pending-use.ts), expected as it was read, or still absent: every use it
// already names is kept.
export function planItemValues(
  kind: "adjustQuantity" | "useAction",
  itemId: string,
  source: Record<string, unknown>,
  values: Record<string, number>,
  spend?: { path: string; execution: string },
  basis: readonly string[] = [],
): PlanResult {
  const changed = Object.entries(values).filter(([path, value]) => getPath(source, path) !== value);
  if (changed.length === 0) return planErr("nothingToDo");
  const ledger = spend ? getPath(source, spend.path) : undefined;
  return planOk({
    kind,
    creates: [],
    updates: [{ _id: itemId, set: { ...Object.fromEntries(changed), ...(spend ? { [spend.path]: nextLedger(ledgerOf(ledger), spend.execution) } : {}) } }],
    deletes: [],
    expectations: [expectSource(itemId, source, [...changed.map(([path]) => path), ...basis, ...(spend ? [spend.path] : [])])],
    summary: EMPTY_SUMMARY,
  });
}

// ── Installation ─────────────────────────────────────────────────────────

function weaponPlan(kind: OperationKind, weapon: WeaponView, ammunition: WeaponAmmunition, extra: Expectation[] = []): InventoryPlan {
  return {
    kind,
    creates: [],
    updates: [{ _id: weapon.id, set: { "system.ammunition": ammunition } }],
    deletes: [],
    expectations: [{ _id: weapon.id, values: { "system.ammunition": weapon.system.ammunition } }, ...extra],
    summary: EMPTY_SUMMARY,
  };
}

// Why a Magazine can't go into a Weapon right now, if it can't: wrong
// storage kind, incompatible family or Caliber, locked internally, or
// already installed somewhere.
export function installBlocker(view: InventoryView, weaponId: string, magazineId: string): PlanResult<{ weapon: WeaponView; magazine: MagazineView }> {
  const weapon = view.weapons.find((w) => w.id === weaponId);
  if (!weapon) return planErr("notFound", weaponId);
  const found = magazine(view, magazineId);
  if (!found.ok) return found;
  const ammunition = weapon.system.ammunition;
  if (ammunition.type === "none") return planErr("noAmmunitionStorage");
  if (ammunition.type === "internal") return planErr("internalMagazine");
  if (ammunition.magazineId === magazineId) return planErr("alreadyInstalled");
  const holder = weaponHolding(view.weapons, magazineId);
  if (holder) return planErr(holder.system.ammunition.type === "internal" ? "internalMagazine" : "installedElsewhere", holder.name);
  const reason = magazineIncompatibility(ammunition, found.value);
  if (reason === "family") return planErr("incompatibleFamily", found.value.name);
  if (reason === "caliber") return planErr("incompatibleCaliber", found.value.name);
  return planOk({ weapon, magazine: found.value });
}

// Containment follows installation: an installed Magazine is wherever its
// Weapon is, so installing one clears its own containment reference (it
// has no competing location), and ejecting one releases it at the
// Weapon's immediate level (the Weapon's Container, or the root).
function placeMagazine(plan: InventoryPlan, magazineView: MagazineView | undefined, containerId: string | null): InventoryPlan {
  if (!magazineView) return plan;
  const current = magazineView.system.containerId ?? null;
  if (current === containerId) return plan;
  return {
    ...plan,
    updates: [...plan.updates, { _id: magazineView.id, set: { "system.containerId": containerId } }],
    expectations: [...plan.expectations, { _id: magazineView.id, values: { "system.containerId": current } }],
  };
}

// Installs into an empty Weapon. The Magazine's contents are unchanged:
// the Weapon's link is written, and the Magazine leaves any Container.
export function planInstall(view: InventoryView, weaponId: string, magazineId: string): PlanResult {
  const check = installBlocker(view, weaponId, magazineId);
  if (!check.ok) return check;
  const { weapon, magazine: target } = check.value;
  if (weapon.system.ammunition.type !== "detachable") return planErr("notDetachable");
  if (weapon.system.ammunition.magazineId !== null) return planErr("alreadyInstalled");
  return planOk(placeMagazine(weaponPlan("install", weapon, { ...weapon.system.ammunition, magazineId: target.id }, linkExpectations(view, target.id)), target, null));
}

// Ejects to loose inventory beside the Weapon: the Magazine stays owned,
// contents intact.
export function planEject(view: InventoryView, weaponId: string): PlanResult {
  const weapon = view.weapons.find((w) => w.id === weaponId);
  if (!weapon) return planErr("notFound", weaponId);
  const ammunition = weapon.system.ammunition;
  if (ammunition.type === "internal") return planErr("internalMagazine");
  if (ammunition.type !== "detachable") return planErr("noAmmunitionStorage");
  if (ammunition.magazineId === null) return planErr("nothingInstalled");
  const ejected = view.magazines.find((m) => m.id === ammunition.magazineId);
  return planOk(placeMagazine(weaponPlan("eject", weapon, { ...ammunition, magazineId: null }), ejected, weapon.system.containerId ?? null));
}

// Ejects the current Magazine and installs another, in one write.
export function planSwap(view: InventoryView, weaponId: string, magazineId: string): PlanResult {
  const check = installBlocker(view, weaponId, magazineId);
  if (!check.ok) return check;
  const { weapon, magazine: target } = check.value;
  if (weapon.system.ammunition.type !== "detachable") return planErr("notDetachable");
  if (weapon.system.ammunition.magazineId === null) return planInstall(view, weaponId, magazineId);
  const ejected = view.magazines.find((m) => m.id === (weapon.system.ammunition as { magazineId: string }).magazineId);
  const swapped = weaponPlan("swap", weapon, { ...weapon.system.ammunition, magazineId: target.id }, linkExpectations(view, target.id));
  return planOk(placeMagazine(placeMagazine(swapped, ejected, weapon.system.containerId ?? null), target, null));
}

// A Weapon control acts on what it showed: the Magazine installed then
// (null for none). Planned against a Weapon that now holds another, it is
// refused as stale, never reinterpreted (a Load becoming a Swap, an Eject
// taking a Magazine the user never saw installed).
export function expectInstalled(view: InventoryView, weaponId: string, shown: string | null): PlanResult<WeaponView> {
  const weapon = view.weapons.find((w) => w.id === weaponId);
  if (!weapon) return planErr("notFound", weaponId);
  if (installedMagazineId(weapon.system.ammunition) !== shown) return planErr("stale");
  return planOk(weapon);
}

// A Weapon control's whole plan: refused at planning by expectInstalled,
// and at commit by the Weapon's link expected unchanged. Installation
// plans already carry that expectation; a storage plan (Top-Up, Unload,
// Drain, Recharge) covers only the Magazine's storage, so it gains it, and
// a swap committed while it waits for the executor makes it stale.
export function planForInstalled(view: InventoryView, weaponId: string, shown: string | null, planner: (weapon: WeaponView) => PlanResult): PlanResult {
  const check = expectInstalled(view, weaponId, shown);
  if (!check.ok) return check;
  const planned = planner(check.value);
  if (!planned.ok) return planned;
  const plan = planned.value;
  const covered = plan.expectations.some((e) => e._id === weaponId && e.values !== undefined && "system.ammunition" in e.values);
  if (covered) return planned;
  return planOk({ ...plan, expectations: [...plan.expectations, { _id: weaponId, values: { "system.ammunition": check.value.system.ammunition } }] });
}

// Every other Weapon must still not hold the Magazine at commit time —
// guards against a concurrent install of the same Magazine elsewhere.
function linkExpectations(view: InventoryView, _magazineId: string): Expectation[] {
  return view.weapons
    .filter((w) => w.system.ammunition.type !== "none")
    .map((w) => ({ _id: w.id, values: { "system.ammunition": w.system.ammunition } }));
}

// ── Explanations ─────────────────────────────────────────────────────────

// Stored amount of a Magazine, for presentation.
export function magazineCount(view: MagazineView): number {
  return storedCount(view.system.storage);
}
