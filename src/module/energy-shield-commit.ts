import type { EnergyShieldState, EnergyShieldsSource } from "./energy-shield.js";
import { type ShieldPlan, applyShieldPlan, isShieldPlan, shieldInputFailures, shieldPlanFailures, shieldRoleFailures } from "./energy-shield-plan.js";
import { currentShieldInputs, eligibleShieldStackings } from "./energy-shield-inputs.js";
import { serialized } from "./inventory/commit.js";
import { type PlanResult, planErr, planOk } from "./inventory/plan.js";

// ── Energy Shield writes: the executor's side ───────────────────────────
//
// The same authority as inventory plans (docs/architecture.md, "Inventory
// transactions"): requests reach the active GM through a User query, the
// requester's ownership is checked, and each Actor's writes (shield and
// inventory alike) run one at a time through the same per-Actor queue.
// The executor only checks and writes: the plan's expectations against
// the Actor as stored and prepared now (its pools, and for a plan
// calculated from them the eligible sources and resolved figures), the
// roles the plan leaves against current eligibility, one Actor update of
// exactly the planned fields, then a read-back. A single Actor update is
// atomic, so the outcome is either applied or rejected (nothing written).

export const SHIELD_COMMIT_QUERY = "dos100.commitShieldPlan";

function storedShields(actor: Actor): EnergyShieldsSource {
  return (actor.toObject().system as { energyShields: EnergyShieldsSource }).energyShields;
}

// Test seam: awaited after validation and before the write.
let barrier: (() => Promise<void>) | null = null;
export function setShieldCommitBarrier(next: (() => Promise<void>) | null): void {
  barrier = next;
}

export function commitShieldPlan(actor: Actor, plan: ShieldPlan): Promise<PlanResult<true>> {
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return serialized(actor.id, async () => {
    const before = storedShields(actor);
    const failures = shieldPlanFailures(plan, before);
    const { inputs } = plan.expect;
    if (inputs) failures.push(...shieldInputFailures(inputs, currentShieldInputs(actor, inputs.basis)));
    if (failures.length > 0) return planErr("stale", failures.join("; "));
    const after = applyShieldPlan(plan, before);
    const roles = shieldRoleFailures(plan, before, after, eligibleShieldStackings(actor) ?? {});
    if (roles.length > 0) return planErr("stale", roles.join("; "));
    await barrier?.();
    // Each written source is written whole, merged from its current
    // state: only the planned fields differ from what is stored.
    const sources: Record<string, EnergyShieldState | foundry.data.operators.ForcedDeletion> = {};
    for (const id of Object.keys(plan.set)) sources[id] = after.sources[id]!;
    for (const id of plan.remove) sources[id] = new foundry.data.operators.ForcedDeletion();
    const update: Record<string, unknown> = {};
    if (Object.keys(sources).length > 0) update["system.energyShields.sources"] = sources;
    if (plan.primarySourceId !== undefined) update["system.energyShields.primarySourceId"] = plan.primarySourceId;
    if (Object.keys(update).length === 0) return planErr("nothingToDo");
    let detail = "Foundry refused the change (see the notification)";
    try {
      await actor.update(update);
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    return landed(plan, after, storedShields(actor)) ? planOk(true as const) : planErr("rejected", detail);
  });
}

// Whether every planned field reads back as planned.
function landed(plan: ShieldPlan, after: EnergyShieldsSource, stored: EnergyShieldsSource): boolean {
  if (plan.primarySourceId !== undefined && stored.primarySourceId !== plan.primarySourceId) return false;
  if (plan.remove.some((id) => id in stored.sources)) return false;
  return Object.keys(plan.set).every((id) => {
    const want = after.sources[id];
    const have = stored.sources[id];
    return want !== undefined && have !== undefined && have.integrity === want.integrity && have.remainingDelay === want.remainingDelay;
  });
}

// By UUID, so an unlinked token's own Actor is found too.
export type ShieldCommitRequest = { actorUuid: string; plan: ShieldPlan };

export async function handleShieldCommitQuery(data: unknown, context: { user: User }): Promise<PlanResult<true>> {
  if (data === null || typeof data !== "object") return planErr("invalidRequest");
  const { actorUuid, plan } = data as Partial<ShieldCommitRequest>;
  if (typeof actorUuid !== "string" || !isShieldPlan(plan)) return planErr("invalidRequest");
  const actor = fromUuidSync<unknown>(actorUuid);
  if (!(actor instanceof Actor)) return planErr("notFound", actorUuid);
  if (!actor.testUserPermission(context.user, "OWNER")) return planErr("permission");
  return commitShieldPlan(actor, plan);
}
