import { ENERGY_SHIELD_STACKINGS, type EnergyShieldStacking, type EnergyShieldState, type EnergyShieldsSource, canBeOvershield, canBePrimary } from "./energy-shield.js";
import { shieldStateDiff, shieldStateError } from "./energy-shield-lifecycle.js";

// ── Energy Shield write plans (pure) ────────────────────────────────────
//
// Every write of an Actor's shield state is a plan, made on the requesting
// client from the state it read, and executed by the Actor transaction
// executor (the active GM; see docs/architecture.md, "Inventory
// transactions", and energy-shield-commit.ts). Like an inventory plan, it
// carries the values it assumed (expectations): the executor checks them
// against the Actor as it is when the plan's turn comes, and refuses a
// stale plan instead of overwriting what changed meanwhile. A plan writes
// only what it means to change, field by field, so a concurrent change to
// anything else (another source's pool, the other field of the same
// source) is kept.

export type ShieldPlanKind = "reconcile" | "refresh" | "select" | "adjust";

// A source's expected stored state: absent (null), or the listed fields
// holding exactly these values.
export type ShieldExpectation = Partial<EnergyShieldState> | null;

// The derived inputs a plan was calculated from, beyond the stored state:
// a minimal semantic snapshot, not the Actor. Which figures depend on what
// the plan used them for (its basis):
//   - baseline (reconciliation, selection): every eligible source's
//     prospective maximum, Recharge Delay and Rate as the primary (all
//     the decision dialog compares) and its grant's Integrity, the
//     figures that pick a promotion and start a pool;
//   - stage (refresh): every participant's resolved maximum and Recharge
//     Rate in its current role.
// Either way the eligible sources and their policies are included. The
// executor computes the same snapshot when the plan's turn comes, and a
// plan whose inputs changed (an Item moved into a Container, a Change
// lost, a candidate deleted) is stale even if no pool changed.
export type ShieldInputBasis = "baseline" | "stage";

export type ShieldInputs = {
  basis: ShieldInputBasis;
  eligible: Record<string, EnergyShieldStacking>;
  figures: Record<string, number[]>;
};

export type ShieldPlan = {
  kind: ShieldPlanKind;
  expect: {
    primarySourceId: string | null;
    // The exact set of sources with state, when the plan depends on it
    // (any plan that changes roles or which sources participate).
    sourceIds?: string[];
    sources: Record<string, ShieldExpectation>;
    // The derived inputs, for a plan calculated from eligibility or
    // resolved figures (not an ordinary pool edit).
    inputs?: ShieldInputs;
  };
  // Set when the plan changes the primary.
  primarySourceId?: string | null;
  // Per source: a whole state for a source that starts participating, or
  // just the fields being changed for one that already does.
  set: Record<string, Partial<EnergyShieldState>>;
  remove: string[];
};

// The plan turning `before` (the state read) into `after`: every source
// written or removed is expected as read; the primary and the set of
// participating sources are expected unchanged, and so are the derived
// inputs it was calculated from. Null when nothing changes.
export function shieldTransitionPlan(kind: ShieldPlanKind, before: EnergyShieldsSource, after: EnergyShieldsSource, inputs: ShieldInputs): ShieldPlan | null {
  const diff = shieldStateDiff(before, after);
  if (!diff) return null;
  const sources: Record<string, ShieldExpectation> = {};
  for (const id of [...Object.keys(diff.set), ...diff.remove]) sources[id] = before.sources[id] ?? null;
  return {
    kind,
    expect: { primarySourceId: before.primarySourceId, sourceIds: Object.keys(before.sources).sort(), sources, inputs },
    ...(diff.primarySourceId !== undefined ? { primarySourceId: diff.primarySourceId } : {}),
    set: diff.set,
    remove: diff.remove,
  };
}

// One explicit manual edit: a source's field, from the value the user was
// shown to the value they entered.
export type ShieldFieldEdit = { itemId: string; field: keyof EnergyShieldState; from: number; to: number };

// Manual edits (the source-management dialog, the Dashboard's Integrity),
// on top of an optional transition (a primary chosen in the same dialog).
// Each edit expects its field to still hold what the user saw, so a value
// changed meanwhile (a refresh, another user's edit) is a conflict rather
// than silently overwritten; the primary is expected to be the one the
// user saw, so an edit made to one role never lands on another. Untouched
// fields and sources are neither written nor expected. Null when nothing
// changes; "invalid" for a value that isn't whole and nonnegative.
export function shieldEditPlan(
  shownPrimary: string | null,
  edits: readonly ShieldFieldEdit[],
  transition: ShieldPlan | null = null,
): ShieldPlan | "invalid" | null {
  const plan: ShieldPlan = transition
    ? { ...transition, expect: { ...transition.expect, sources: { ...transition.expect.sources } }, set: { ...transition.set }, remove: [...transition.remove] }
    : { kind: "adjust", expect: { primarySourceId: shownPrimary, sources: {} }, set: {}, remove: [] };
  plan.expect.primarySourceId = shownPrimary;
  let changed = transition !== null;
  for (const edit of edits) {
    if (shieldStateError({ [edit.field]: edit.to }) !== null) return "invalid";
    if (edit.to === edit.from || plan.remove.includes(edit.itemId)) continue;
    const expected = plan.expect.sources[edit.itemId];
    if (expected === null) continue;
    plan.expect.sources[edit.itemId] = { ...expected, [edit.field]: edit.from };
    plan.set[edit.itemId] = { ...plan.set[edit.itemId], [edit.field]: edit.to };
    changed = true;
  }
  return changed ? plan : null;
}

// Why a plan no longer applies to the stored state, or none.
export function shieldPlanFailures(plan: ShieldPlan, current: EnergyShieldsSource): string[] {
  const failures: string[] = [];
  if (current.primarySourceId !== plan.expect.primarySourceId) failures.push("the primary has changed");
  if (plan.expect.sourceIds) {
    const ids = Object.keys(current.sources).sort();
    if (ids.join() !== [...plan.expect.sourceIds].sort().join()) failures.push("the participating sources have changed");
  }
  for (const [id, expected] of Object.entries(plan.expect.sources)) {
    const state = current.sources[id];
    if (expected === null) {
      if (state) failures.push(`${id} already has state`);
      continue;
    }
    if (!state) {
      failures.push(`${id} no longer participates`);
      continue;
    }
    for (const [field, value] of Object.entries(expected)) {
      if (state[field as keyof EnergyShieldState] !== value) failures.push(`${id}.${field} has changed`);
    }
  }
  // A partial write needs a source to write into (when its expectation
  // didn't already say so).
  for (const [id, fields] of Object.entries(plan.set)) {
    if (id in plan.expect.sources) continue;
    if (!current.sources[id] && (fields.integrity === undefined || fields.remainingDelay === undefined)) failures.push(`${id} no longer participates`);
  }
  return failures;
}

const canonical = (record: Record<string, unknown>) => JSON.stringify(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

// Why the derived inputs a plan was calculated from no longer hold, or
// none. `current`: the same snapshot (same basis) of the Actor as prepared
// now; null if it can't be prepared.
export function shieldInputFailures(expected: ShieldInputs, current: ShieldInputs | null): string[] {
  if (!current) return ["the Actor isn't prepared"];
  const failures: string[] = [];
  if (canonical(expected.eligible) !== canonical(current.eligible)) failures.push("the eligible sources have changed");
  if (canonical(expected.figures) !== canonical(current.figures)) failures.push("the resolved figures have changed");
  return failures;
}

// Why the state a plan leaves gives a source a role it can't hold now, or
// none: a primary it sets (or, for a plan calculated from the inputs, any
// primary) must be eligible and able to be primary; a source it starts
// (or, likewise, any participant) must be eligible, and able to be an
// Overshield unless it is the primary. A pool edit to a source already
// participating isn't concerned.
export function shieldRoleFailures(plan: ShieldPlan, before: EnergyShieldsSource, after: EnergyShieldsSource, eligible: Record<string, EnergyShieldStacking>): string[] {
  const failures: string[] = [];
  const concerned = (id: string) => plan.expect.inputs !== undefined || !(id in before.sources);
  const primary = after.primarySourceId;
  if (primary !== null && (plan.primarySourceId !== undefined || concerned(primary))) {
    const stacking = eligible[primary];
    if (!stacking || !canBePrimary(stacking)) failures.push(`${primary} can't be the primary`);
  }
  for (const id of Object.keys(after.sources)) {
    if (id === primary || !concerned(id)) continue;
    const stacking = eligible[id];
    if (!stacking || !canBeOvershield(stacking)) failures.push(`${id} can't be an Overshield`);
  }
  return failures;
}

// The state the plan leaves, applied to the state it was checked against.
export function applyShieldPlan(plan: ShieldPlan, current: EnergyShieldsSource): EnergyShieldsSource {
  const sources: Record<string, EnergyShieldState> = { ...current.sources };
  for (const [id, fields] of Object.entries(plan.set)) sources[id] = { ...(sources[id] as EnergyShieldState), ...fields } as EnergyShieldState;
  for (const id of plan.remove) delete sources[id];
  return { primarySourceId: plan.primarySourceId !== undefined ? plan.primarySourceId : current.primarySourceId, sources };
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isWhole = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isPartialState = (value: unknown) =>
  isObject(value) && Object.entries(value).every(([key, v]) => (key === "integrity" || key === "remainingDelay") && isWhole(v));
const isIdOrNull = (value: unknown) => value === null || (typeof value === "string" && value !== "");
const isInputs = (value: unknown) =>
  isObject(value) &&
  (value["basis"] === "baseline" || value["basis"] === "stage") &&
  isObject(value["eligible"]) &&
  Object.values(value["eligible"]).every((stacking) => (ENERGY_SHIELD_STACKINGS as readonly unknown[]).includes(stacking)) &&
  isObject(value["figures"]) &&
  Object.values(value["figures"]).every((figures) => Array.isArray(figures) && figures.every((figure) => typeof figure === "number" && Number.isFinite(figure)));

// Whether an untrusted value (a plan sent to the executor) has the shape
// of a ShieldPlan; whether it is wise is for its expectations to say.
export function isShieldPlan(value: unknown): value is ShieldPlan {
  if (!isObject(value) || !["reconcile", "refresh", "select", "adjust"].includes(value["kind"] as string)) return false;
  const { expect, set, remove } = value;
  if (!isObject(expect) || !isIdOrNull(expect["primarySourceId"]) || !isObject(expect["sources"])) return false;
  if (expect["sourceIds"] !== undefined && !(Array.isArray(expect["sourceIds"]) && expect["sourceIds"].every((id) => typeof id === "string"))) return false;
  if (!Object.values(expect["sources"]).every((v) => v === null || isPartialState(v))) return false;
  if (expect["inputs"] !== undefined && !isInputs(expect["inputs"])) return false;
  if ("primarySourceId" in value && !isIdOrNull(value["primarySourceId"])) return false;
  if (!isObject(set) || !Object.values(set).every(isPartialState)) return false;
  return Array.isArray(remove) && remove.every((id) => typeof id === "string" && id !== "");
}
