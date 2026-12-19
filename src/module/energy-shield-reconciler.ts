import { type EligibleShieldSource, prospectivePrimaryStatistics } from "./derivation/energy-shields.js";
import type { EnergyShieldsSource } from "./energy-shield.js";
import { currentShieldInputs, shieldDerivationContext } from "./energy-shield-inputs.js";
import {
  type ShieldDecision,
  type ShieldPlanningInput,
  type ShieldRefreshPolicy,
  type ShieldResolution,
  refreshShields,
  selectPrimaryShield,
} from "./energy-shield-lifecycle.js";
import { type ShieldFieldEdit, type ShieldPlan, shieldEditPlan, shieldTransitionPlan } from "./energy-shield-plan.js";
import { reconcileWithDecisions } from "./energy-shield-reconciliation.js";
import { SHIELD_COMMIT_QUERY, commitShieldPlan } from "./energy-shield-commit.js";
import { requestExecution } from "./inventory/executor.js";
import type { PlanResult } from "./inventory/plan.js";
import {
  type ShieldMarks,
  consumeShieldMarks,
  eligibleShieldIds,
  inShieldLane,
  markShieldsIntroduced,
  registerShieldOperationEnd,
  shieldActor,
  shieldMarks,
  shieldOperationsClosed,
  shieldOperationsSettled,
} from "./energy-shield-operations.js";

// ── Energy Shield lifecycle: the Foundry side ───────────────────────────
//
// After every Item operation (see energy-shield-operations.ts for its
// boundaries), the initiating client reconciles the Actor in its lane:
// plans from the prepared Actor, the stored state and the operation's
// recorded transitions, asks a needed decision, and submits the plan to
// the Actor transaction executor (energy-shield-commit.ts), which refuses
// it if the state changed meanwhile; then it plans again. Manual
// operations (refresh, choosing the primary, adjusting a pool) go through
// the same lane, after any reconciliation already due, and the same
// executor. No executor queue ever waits on a dialog: decisions are asked
// on the requesting client, before its plan is submitted.

// The answer to a decision, from whoever asks the user (the sheet layer
// registers the dialog; see registerShieldDecisionPrompt). `changed`: the
// situation changed since an earlier dialog for the same operation.
export type ShieldDecisionPrompt = (
  actor: Actor,
  decision: ShieldDecision,
  input: ShieldPlanningInput,
  options: { changed: boolean },
) => Promise<ShieldResolution | null>;

let prompt: ShieldDecisionPrompt = async () => null;

export function registerShieldDecisionPrompt(handler: ShieldDecisionPrompt): void {
  prompt = handler;
}

// How a manual shield operation ended, for the UI to report.
//   - applied: written;
//   - unchanged: nothing to change;
//   - conflict: what the user acted on changed meanwhile; nothing written;
//   - invalid: a value isn't whole and nonnegative; nothing written;
//   - failed: refused, or the executor didn't confirm (see the console).
export type ShieldOperationResult = "applied" | "unchanged" | "conflict" | "invalid" | "failed";

function storedState(actor: Actor): EnergyShieldsSource {
  return (actor.toObject().system as { energyShields: EnergyShieldsSource }).energyShields;
}

// The planning input for the Actor as prepared now: `introduced` and
// `reset` as recorded by its operations (minus declined candidates).
export function shieldPlanningInput(actor: Actor, marks: Partial<ShieldMarks> = {}, declined: ReadonlySet<string> = new Set()): ShieldPlanningInput | null {
  const derivation = shieldActor(actor)?.derivation;
  if (!derivation) return null;
  const context = shieldDerivationContext(derivation);
  const eligible = derivation.collection.energyShields;
  const isEligible = (id: string) => eligible.some((source) => source.itemId === id);
  return {
    state: storedState(actor),
    eligible,
    introduced: new Set([...(marks.introduced?.keys() ?? [])].filter((id) => isEligible(id) && !declined.has(id))),
    reset: new Set(marks.reset?.keys() ?? []),
    primaryMaximum: (source: EligibleShieldSource) => prospectivePrimaryStatistics(source, context).integrity.value,
  };
}

// Submits a plan to the executor.
export function submitShieldPlan(actor: Actor, plan: ShieldPlan): Promise<PlanResult<true>> {
  return requestExecution(SHIELD_COMMIT_QUERY, { actorUuid: actor.uuid, plan }, () => commitShieldPlan(actor, plan));
}

async function submitted(actor: Actor, plan: ShieldPlan): Promise<"applied" | "stale" | "failed"> {
  const result = await submitShieldPlan(actor, plan);
  if (result.ok) return "applied";
  if (result.error.reason === "stale") return "stale";
  console.warn(`100DOS | Energy Shield ${plan.kind} not written for ${actor.name}: ${result.error.reason}`, result.error.detail ?? "");
  return "failed";
}

// Whether this is the Actor as stored: a world Actor, or a token's own.
// During creation, embedded Items can see a not-yet-stored copy.
function isStoredActor(actor: Actor): boolean {
  return (actor as Actor & { isToken?: boolean }).isToken === true || game.actors.get(actor.id) === actor;
}

function scheduleReconciliation(actor: Actor): void {
  if (!actor.isOwner || !isStoredActor(actor)) return;
  void inShieldLane(actor, () => reconcileActor(actor));
}

registerShieldOperationEnd(scheduleReconciliation);

async function reconcileActor(actor: Actor): Promise<void> {
  if (!isStoredActor(actor)) return;
  // The marks this reconciliation plans from: everything recorded until it
  // is about to submit (a dialog may wait a while; operations completed
  // meanwhile are included), acknowledged (exactly those events) only when
  // its plan was applied or nothing needed changing.
  let marks = shieldMarks(actor);
  const derivation = () => shieldActor(actor)?.derivation;
  const outcome = await reconcileWithDecisions({
    input: (declined) => {
      marks = shieldMarks(actor);
      return shieldPlanningInput(actor, marks, declined);
    },
    inputs: () => currentShieldInputs(actor, "baseline"),
    figures: (source) => {
      const prepared = derivation();
      if (!prepared) return null;
      const statistics = prospectivePrimaryStatistics(source, shieldDerivationContext(prepared));
      return [statistics.integrity.value, statistics.rechargeDelay.value, statistics.rechargeRate.value];
    },
    prompt: (decision, input, options) => prompt(actor, decision, input, options),
    submit: (plan) => submitted(actor, plan),
  });
  if (outcome === "applied" || outcome === "unchanged") consumeShieldMarks(actor, marks);
  else if (outcome === "failed") {
    // Not retried: the next operation reconciles again from the marks.
    console.warn(`100DOS | Energy Shield reconciliation for ${actor.name} did not complete`);
  }
}

// A newly created Actor, on its creating client. Created without shield
// state, every eligible source is new, as if acquired in one operation
// (one exclusive is selected, several candidates ask). Created with state
// (a duplicate, an exported Actor), it keeps it: nothing is introduced,
// and only sources without state start at their baselines.
export function reconcileCreatedActor(created: Actor): void {
  const actor = shieldActor(created);
  if (!actor) return;
  const state = storedState(actor);
  if (state.primarySourceId === null && Object.keys(state.sources).length === 0) markShieldsIntroduced(actor, eligibleShieldIds(actor));
  scheduleReconciliation(actor);
}

// Resolves once every operation this client started on the Actor has
// been reconciled, and every manual shield operation it queued has run.
export function shieldReconciliationSettled(actor: Actor): Promise<void> {
  return shieldOperationsSettled(actor);
}

// A manual operation: after the operations already open on this client
// and the reconciliations they queued, in the Actor's lane.
async function manualOperation(actor: Actor, task: () => Promise<ShieldOperationResult>): Promise<ShieldOperationResult> {
  if (!shieldActor(actor) || !actor.isOwner) return "failed";
  await shieldOperationsClosed(actor);
  return inShieldLane(actor, task);
}

// Plans from fresh state and submits, planning again if the state changed
// before the executor's turn.
async function planAndSubmit(actor: Actor, plan: () => ShieldPlan | null | "conflict"): Promise<ShieldOperationResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const next = plan();
    if (next === null) return "unchanged";
    if (next === "conflict") return "conflict";
    const result = await submitted(actor, next);
    if (result !== "stale") return result;
  }
  return "failed";
}

// The manual refresh (the Dashboard's control, and later the Combat
// tab's): every participating source, or only those named, whose Rate
// isn't zero returns to its resolved maximum with no remaining delay.
// Participants and their figures are read when its turn comes, after
// every pending reconciliation (a promotion or replacement included), so
// a source is refilled to its final role's maximum; the plan carries them,
// so if they changed before the executor's turn (a booster unequipped or
// moved into a Container) it is planned again. Nothing is selected,
// activated or authored.
export function refreshEnergyShields(actor: Actor, itemIds?: readonly string[]): Promise<ShieldOperationResult> {
  return refreshInLane(actor, "nonzero", itemIds);
}

// A Rest's recharge (rest.ts): the same operation, restoring only sources
// whose Rate is positive *when its turn comes*: a Rate is read from the
// same fresh plan (and each replan) as the role and maximum, never from
// a list the sheet read before the lane reached it.
export function restEnergyShields(actor: Actor): Promise<ShieldOperationResult> {
  return refreshInLane(actor, "positive");
}

function refreshInLane(actor: Actor, policy: ShieldRefreshPolicy, itemIds?: readonly string[]): Promise<ShieldOperationResult> {
  return manualOperation(actor, () =>
    planAndSubmit(actor, () => {
      const stage = shieldActor(actor)?.derivation?.energyShields;
      const inputs = currentShieldInputs(actor, "stage");
      if (!stage || !inputs) return null;
      const participants = [...(stage.primary ? [stage.primary] : []), ...stage.overshields]
        .filter((source) => !itemIds || itemIds.includes(source.itemId))
        .map((source) => ({ itemId: source.itemId, maximum: source.maximum.value, rechargeRate: source.rechargeRate.value }));
      const before = storedState(actor);
      return shieldTransitionPlan("refresh", before, refreshShields(before, participants, policy), inputs);
    }),
  );
}

// An explicit choice of primary (an owned Item's sheet): a declined
// exclusive source, or an Overshield promoted without replenishing it.
// Bound to the eligibility it was planned from: a source deleted or made
// ineligible before the executor's turn is planned again, and then is a
// conflict.
export function selectPrimaryEnergyShield(actor: Actor, itemId: string): Promise<ShieldOperationResult> {
  return manualOperation(actor, () =>
    planAndSubmit(actor, () => {
      const input = shieldPlanningInput(actor);
      const inputs = currentShieldInputs(actor, "baseline");
      if (!input || !inputs) return null;
      if (input.state.primarySourceId === itemId) return null;
      const next = selectPrimaryShield(input, itemId);
      return next ? shieldTransitionPlan("select", input.state, next, inputs) : "conflict";
    }),
  );
}

// What the user changed, against what they were shown: the primary they
// saw, the primary they chose (only if they changed the selection), and
// only the fields they edited, each with the value they saw.
export type ShieldManagementRequest = { shownPrimary: string | null; primary: string | null; edits: ShieldFieldEdit[] };

// The source-management dialog's answer, or the Dashboard's Integrity
// (one edit), as one plan. It is checked against what the user was
// shown, not merely re-applied: if the primary changed, an edited field
// changed, or an edited source stopped participating, nothing is written
// and the result is a conflict. A changed selection starts a declined
// exclusive source at its baseline, or promotes an Overshield keeping its
// state.
export function manageEnergyShields(actor: Actor, request: ShieldManagementRequest): Promise<ShieldOperationResult> {
  return manualOperation(actor, async () => {
    const { shownPrimary } = request;
    const input = shieldPlanningInput(actor);
    const inputs = currentShieldInputs(actor, "baseline");
    if (!input || !inputs) return "failed";
    if (input.state.primarySourceId !== shownPrimary) return "conflict";
    let transition: ShieldPlan | null = null;
    if (request.primary !== null && request.primary !== shownPrimary) {
      const selected = selectPrimaryShield(input, request.primary);
      if (!selected) return "conflict";
      transition = shieldTransitionPlan("select", input.state, selected, inputs);
    }
    const plan = shieldEditPlan(shownPrimary, request.edits, transition);
    if (plan === "invalid") return "invalid";
    if (plan === null) return "unchanged";
    // One attempt: a stale plan means what the user acted on changed.
    const outcome = await submitted(actor, plan);
    return outcome === "stale" ? "conflict" : outcome;
  });
}

// The Dashboard's primary Integrity: one field of the primary, expected
// to still be the primary and to still hold the value shown.
export function adjustPrimaryIntegrity(actor: Actor, itemId: string, from: number, to: number): Promise<ShieldOperationResult> {
  return manageEnergyShields(actor, { shownPrimary: itemId, primary: null, edits: [{ itemId, field: "integrity", from, to }] });
}
