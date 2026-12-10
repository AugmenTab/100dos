import type { EligibleShieldSource } from "./derivation/energy-shields.js";
import { type ShieldDecision, type ShieldPlanningInput, type ShieldResolution, reconcileShields, shieldDecision } from "./energy-shield-lifecycle.js";
import { type ShieldInputs, type ShieldPlan, shieldTransitionPlan } from "./energy-shield-plan.js";

// ── Reconciling one Actor, with its decisions (pure orchestration) ──────
//
// Plans the Actor's shield state from fresh inputs, asks a needed decision,
// and submits the plan; the Foundry side is injected. Nothing the user
// answers is applied to a situation they weren't shown:
//   - An answer is bound to the decision it answered, identified by its
//     signature: kind, current primary, candidates, and the figures the
//     dialog compared. After the answer everything is read again, and the
//     answer applies only if the same decision still arises.
//   - Otherwise the new decision is presented (marked as changed), or, if
//     none is needed any more, the rules decide. Either way a candidate the
//     user turned down (Cancel, or another chosen instead) stays declined:
//     it is never selected silently because its alternative disappeared.
//   - Pools changed while a dialog is open are kept: plans write only what
//     they change and expect only what they read.
//   - Each plan carries the derived inputs it was calculated from
//     (eligibility and resolved figures), read with its planning input, so
//     a change between the answer and the executor's turn makes it stale
//     even if no pool changed.
//   - A stale plan (the state or its inputs changed before the executor's
//     turn) is planned again from fresh state; an answer still applies to
//     its unchanged decision, so the user isn't asked twice.

export type ReconcileDeps = {
  // The planning input as of now, with declined candidates removed from
  // `introduced`. Null when the Actor can't be reconciled any more.
  input(declined: ReadonlySet<string>): ShieldPlanningInput | null;
  // The derived inputs as of now (basis "baseline"), read together with
  // the planning input a plan is made from.
  inputs(): ShieldInputs | null;
  // The figures the decision dialog compares for a source.
  figures(source: EligibleShieldSource): unknown;
  prompt(decision: ShieldDecision, input: ShieldPlanningInput, options: { changed: boolean }): Promise<ShieldResolution | null>;
  submit(plan: ShieldPlan): Promise<"applied" | "stale" | "failed">;
};

export type ReconcileOutcome = "applied" | "unchanged" | "failed" | "gone";

// Bounds the loop against a state that keeps changing under it.
const MAX_ROUNDS = 12;

export function decisionSignature(decision: ShieldDecision, figures: (source: EligibleShieldSource) => unknown): string {
  const row = (source: EligibleShieldSource) => [source.itemId, source.grant.stacking, figures(source)];
  return JSON.stringify([decision.kind, decision.kind === "replace" ? row(decision.current) : null, decision.candidates.map(row)]);
}

// The exclusive candidates an answer turned down: all of them on Cancel,
// the others when one was chosen. A stackable candidate isn't declined:
// promoting the best one is the rule, not a choice.
function declinedBy(decision: ShieldDecision, answer: ShieldResolution | null): string[] {
  return decision.candidates.filter((source) => source.grant.stacking === "exclusive" && source.itemId !== answer?.primary).map((source) => source.itemId);
}

type Answered = { decision: ShieldDecision; answer: ShieldResolution | null };

export async function reconcileWithDecisions(deps: ReconcileDeps): Promise<ReconcileOutcome> {
  const declined = new Set<string>();
  const answers = new Map<string, Answered>();
  // The signature just answered, awaiting confirmation that it still holds.
  let pending: string | null = null;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const input = deps.input(declined);
    if (!input) return "gone";
    const decision = shieldDecision(input);
    const signature = decision ? decisionSignature(decision, deps.figures) : null;
    if (pending !== null && pending !== signature) {
      // The answered decision no longer arises: keep only its refusals.
      const { decision: stale, answer } = answers.get(pending)!;
      for (const id of declinedBy(stale, answer)) declined.add(id);
      pending = null;
      continue;
    }
    pending = null;
    let planInput = input;
    let resolution: ShieldResolution | null = null;
    if (decision && signature) {
      const known = answers.get(signature);
      if (!known) {
        const answer = await deps.prompt(decision, input, { changed: answers.size > 0 });
        answers.set(signature, { decision, answer });
        pending = signature;
        continue;
      }
      resolution = known.answer;
      const refused = declinedBy(decision, resolution).filter((id) => !declined.has(id));
      if (refused.length > 0) {
        for (const id of refused) declined.add(id);
        const narrowed = deps.input(declined);
        if (!narrowed) return "gone";
        planInput = narrowed;
        // A retry sees the decision narrowed by the refusals: the same
        // answer covers it.
        const remaining = shieldDecision(narrowed);
        if (remaining) answers.set(decisionSignature(remaining, deps.figures), known);
      }
    }
    // Read in the same synchronous step as planInput: nothing can change
    // between them.
    const inputs = deps.inputs();
    if (!inputs) return "gone";
    const plan = shieldTransitionPlan("reconcile", planInput.state, reconcileShields(planInput, resolution), inputs);
    if (!plan) return "unchanged";
    const result = await deps.submit(plan);
    if (result !== "stale") return result;
  }
  return "failed";
}
