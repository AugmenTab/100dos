import { type EnergyShieldState, type EnergyShieldsSource, canBeOvershield, canBePrimary } from "./energy-shield.js";
import type { EligibleShieldSource } from "./derivation/energy-shields.js";

// ── Energy Shield lifecycle (pure) ──────────────────────────────────────
//
// What the Actor's shield state should become after an operation changed
// which sources are eligible. Preparation never writes; these plans are
// applied by the Item and Actor lifecycle (energy-shield-reconciler.ts),
// and only ever by one Actor update.
//
//   - A source keeps its state while it keeps contributing, whatever its
//     role: becoming Overshield, or being promoted to primary, neither
//     replenishes nor resets it.
//   - A newly contributing source starts at its baseline: Integrity at
//     its resolved maximum in its role, no remaining delay.
//   - A source that stops contributing (deactivated, unequipped, removed,
//     its grant removed, or replaced as primary when it can't be an
//     Overshield) loses its state, so it starts from its baseline if it
//     returns.
//   - Primary selection:
//       - a valid primary stays the primary unless the operation
//         introduced a competing exclusive source, which needs a decision
//         (replace or keep);
//       - with no primary, the candidates are the exclusive sources the
//         operation introduced plus the best stackable one; one candidate
//         is selected, several need a decision;
//       - a lost primary with no candidate is replaced by promoting the
//         stackable source with the highest prospective maximum (ties: the
//         lower Item id), or left empty: an exclusive source that was
//         already eligible (declined earlier) is never selected silently.
//     Overshield-only sources are never primary.

export type ShieldPlanningInput = {
  state: EnergyShieldsSource;
  // Every eligible source, now.
  eligible: readonly EligibleShieldSource[];
  // Eligible sources the operation made eligible (they weren't before).
  introduced: ReadonlySet<string>;
  // Sources that stopped contributing at some point since the state was
  // last reconciled, even if they are eligible again now: their stored
  // state belongs to the earlier incarnation and is discarded (a returning
  // source starts at its baseline; a returning primary is no longer the
  // primary). Absent: none.
  reset?: ReadonlySet<string>;
  // A source's prospective resolved maximum Integrity as the primary,
  // after the Actor's shield Changes (prospectivePrimaryStatistics).
  primaryMaximum: (source: EligibleShieldSource) => number;
};

export type ShieldDecision =
  // A primary exists and the operation introduced competing exclusive
  // sources: switch to one, or keep the current primary.
  | { kind: "replace"; current: EligibleShieldSource; candidates: EligibleShieldSource[] }
  // No primary, and several candidates arrived together: pick one.
  | { kind: "choose"; candidates: EligibleShieldSource[] };

// The answer to a decision: the chosen primary's Item id, or null to keep
// the current primary (replace) or take the default (choose: the best
// stackable source, if any). Cancelling is null.
export type ShieldResolution = { primary: string | null };

const isExclusive = (source: EligibleShieldSource) => source.grant.stacking === "exclusive";
const isStackable = (source: EligibleShieldSource) => source.grant.stacking === "stackable";

// The stackable source to promote: highest prospective maximum, then the
// lower Item id.
export function promotionCandidate(eligible: readonly EligibleShieldSource[], primaryMaximum: (source: EligibleShieldSource) => number): EligibleShieldSource | null {
  let best: { source: EligibleShieldSource; maximum: number } | null = null;
  for (const source of eligible) {
    if (!isStackable(source)) continue;
    const maximum = primaryMaximum(source);
    if (!best || maximum > best.maximum || (maximum === best.maximum && source.itemId < best.source.itemId)) best = { source, maximum };
  }
  return best?.source ?? null;
}

const byId = (a: EligibleShieldSource, b: EligibleShieldSource) => a.itemId.localeCompare(b.itemId);

// The stored state with every reset source's state discarded.
export function effectiveState(state: EnergyShieldsSource, reset: ReadonlySet<string> | undefined): EnergyShieldsSource {
  if (!reset || reset.size === 0) return state;
  const sources = Object.fromEntries(Object.entries(state.sources).filter(([id]) => !reset.has(id)));
  const primarySourceId = state.primarySourceId !== null && reset.has(state.primarySourceId) ? null : state.primarySourceId;
  return { primarySourceId, sources };
}

function currentPrimary(input: ShieldPlanningInput): EligibleShieldSource | null {
  const id = effectiveState(input.state, input.reset).primarySourceId;
  const source = id === null ? undefined : input.eligible.find((candidate) => candidate.itemId === id);
  return source && canBePrimary(source.grant.stacking) ? source : null;
}

// The decision an operation needs before its plan, or null when the plan
// follows from the rules alone.
export function shieldDecision(input: ShieldPlanningInput): ShieldDecision | null {
  const current = currentPrimary(input);
  const introducedExclusive = input.eligible.filter((source) => isExclusive(source) && input.introduced.has(source.itemId) && source.itemId !== current?.itemId).sort(byId);
  if (current) return introducedExclusive.length > 0 ? { kind: "replace", current, candidates: introducedExclusive } : null;
  const best = promotionCandidate(input.eligible, input.primaryMaximum);
  const candidates = [...introducedExclusive, ...(best ? [best] : [])];
  return candidates.length > 1 ? { kind: "choose", candidates } : null;
}

// The primary an operation leaves, given the answer to its decision (if
// it had one).
function plannedPrimary(input: ShieldPlanningInput, resolution: ShieldResolution | null): string | null {
  const decision = shieldDecision(input);
  const chosen = resolution?.primary ?? null;
  if (decision?.kind === "replace") {
    return chosen !== null && decision.candidates.some((source) => source.itemId === chosen) ? chosen : decision.current.itemId;
  }
  if (decision?.kind === "choose") {
    if (chosen !== null && decision.candidates.some((source) => source.itemId === chosen)) return chosen;
    return promotionCandidate(input.eligible, input.primaryMaximum)?.itemId ?? null;
  }
  const current = currentPrimary(input);
  if (current) return current.itemId;
  const introducedExclusive = input.eligible.filter((source) => isExclusive(source) && input.introduced.has(source.itemId));
  if (introducedExclusive.length === 1) return introducedExclusive[0]!.itemId;
  return promotionCandidate(input.eligible, input.primaryMaximum)?.itemId ?? null;
}

// The state a given primary leaves: the primary and every eligible source
// that can be an Overshield contribute; each keeps its state or starts at
// its baseline; everything else is discarded.
export function shieldStateFor(input: Omit<ShieldPlanningInput, "introduced">, primary: string | null): EnergyShieldsSource {
  const state = effectiveState(input.state, input.reset);
  const sources: Record<string, EnergyShieldState> = {};
  for (const source of [...input.eligible].sort(byId)) {
    const role = source.itemId === primary ? "primary" : canBeOvershield(source.grant.stacking) ? "overshield" : null;
    if (role === null) continue;
    sources[source.itemId] = state.sources[source.itemId] ?? {
      integrity: role === "primary" ? input.primaryMaximum(source) : source.grant.integrity,
      remainingDelay: 0,
    };
  }
  return { primarySourceId: primary, sources };
}

export function reconcileShields(input: ShieldPlanningInput, resolution: ShieldResolution | null = null): EnergyShieldsSource {
  return shieldStateFor(input, plannedPrimary(input, resolution));
}

// An explicit choice of primary (a source-management control): any
// eligible source that can be primary. Null for anything else.
export function selectPrimaryShield(input: Omit<ShieldPlanningInput, "introduced">, itemId: string): EnergyShieldsSource | null {
  const source = input.eligible.find((candidate) => candidate.itemId === itemId);
  if (!source || !canBePrimary(source.grant.stacking)) return null;
  return shieldStateFor(input, itemId);
}

// A participating source's resolved figures, as refresh needs them.
export type RefreshableShield = { itemId: string; maximum: number; rechargeRate: number };

// Which Recharge Rates a refresh restores: the manual refresh any nonzero
// Rate (decaying sources included); a Rest (rest.ts) only a positive one.
export type ShieldRefreshPolicy = "nonzero" | "positive";

export function refreshesAt(rechargeRate: number, policy: ShieldRefreshPolicy): boolean {
  return policy === "positive" ? rechargeRate > 0 : rechargeRate !== 0;
}

// A refresh: every participating source whose Recharge Rate the policy
// restores returns to its resolved maximum with no remaining delay. A
// zero-Rate source (non-recharging Overshield) is always left as it is.
// Nothing is selected, activated or authored.
export function refreshShields(state: EnergyShieldsSource, participants: readonly RefreshableShield[], policy: ShieldRefreshPolicy = "nonzero"): EnergyShieldsSource {
  const sources = { ...state.sources };
  for (const { itemId, maximum, rechargeRate } of participants) {
    if (!refreshesAt(rechargeRate, policy) || !sources[itemId]) continue;
    sources[itemId] = { integrity: maximum, remainingDelay: 0 };
  }
  return { primarySourceId: state.primarySourceId, sources };
}

// What turns one state into another, so a write touches only what
// changed: an existing source's Integrity, written meanwhile, is never
// overwritten with a stale copy.
export type ShieldStateDiff = {
  primarySourceId?: string | null;
  set: Record<string, EnergyShieldState>;
  remove: string[];
};

export function shieldStateDiff(before: EnergyShieldsSource, after: EnergyShieldsSource): ShieldStateDiff | null {
  const set: Record<string, EnergyShieldState> = {};
  for (const [id, state] of Object.entries(after.sources)) {
    const previous = before.sources[id];
    if (!previous || previous.integrity !== state.integrity || previous.remainingDelay !== state.remainingDelay) set[id] = state;
  }
  const remove = Object.keys(before.sources).filter((id) => !(id in after.sources)).sort();
  const primaryChanged = before.primarySourceId !== after.primarySourceId;
  if (!primaryChanged && remove.length === 0 && Object.keys(set).length === 0) return null;
  return { ...(primaryChanged ? { primarySourceId: after.primarySourceId } : {}), set, remove };
}

// A manual adjustment to one source's state: whole, nonnegative values.
export function shieldStateError(state: Partial<EnergyShieldState>): "integrity" | "remainingDelay" | null {
  for (const key of ["integrity", "remainingDelay"] as const) {
    const value = state[key];
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) return key;
  }
  return null;
}
