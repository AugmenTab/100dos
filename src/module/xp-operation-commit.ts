import { serialized } from "./inventory/commit.js";
import { requestExecution } from "./inventory/executor.js";
import { type PlanResult, planErr, planOk } from "./inventory/plan.js";
import { type XpOperationPlan, isXpOperationPlan, xpPlanFailures, xpPlanLanded } from "./xp-operations.js";

// ── XP operations: the executor's side ──────────────────────────────────
//
// The same authority as inventory and Energy Shield plans
// (docs/architecture.md, "Inventory transactions"): a request reaches the
// active GM through a User query, the requester's ownership is checked,
// and the Actor's writes run one at a time through the shared per-Actor
// queue. The executor checks the plan's expectations against the Actor as
// stored and prepared now, then makes one Actor update holding the
// planned record and the ledger with the entry appended to the ledger
// *as it now is* (so entries recorded meanwhile are kept), and reads it
// back. A single Actor update is atomic: applied, or nothing written.

export const XP_OPERATION_QUERY = "dos100.commitXpOperation";

// Test seam: awaited after validation and before the write.
let barrier: (() => Promise<void>) | null = null;
export function setXpOperationBarrier(next: (() => Promise<void>) | null): void {
  barrier = next;
}

function storedSystem(actor: Actor): Record<string, unknown> {
  return actor.toObject().system as Record<string, unknown>;
}

export function commitXpOperation(actor: Actor, plan: XpOperationPlan): Promise<PlanResult<true>> {
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return serialized(actor.id, async () => {
    const source = storedSystem(actor);
    const failures = xpPlanFailures(plan, source, actor.system);
    if (failures.length > 0) return planErr("stale", failures.join("; "));
    await barrier?.();
    // The ledger as it is now, at the write: never the copy read for the
    // checks, so nothing recorded meanwhile is replaced.
    const current = storedSystem(actor);
    const ledger = ((current.xp as { ledger?: unknown[] } | undefined)?.ledger ?? []) as unknown[];
    const update: Record<string, unknown> = { "system.xp.ledger": [...ledger, plan.entry] };
    for (const [path, value] of Object.entries(plan.set)) update[`system.${path}`] = value;
    for (const path of plan.remove) update[`system.${path}`] = new foundry.data.operators.ForcedDeletion();
    let detail = "Foundry refused the change (see the notification)";
    try {
      await actor.update(update);
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    return xpPlanLanded(plan, storedSystem(actor)) ? planOk(true as const) : planErr("rejected", detail);
  });
}

// By UUID, so an unlinked token's own Actor is found too.
export type XpOperationRequest = { actorUuid: string; plan: XpOperationPlan };

export async function handleXpOperationQuery(data: unknown, context: { user: User }): Promise<PlanResult<true>> {
  if (data === null || typeof data !== "object") return planErr("invalidRequest");
  const { actorUuid, plan } = data as Partial<XpOperationRequest>;
  if (typeof actorUuid !== "string" || !isXpOperationPlan(plan)) return planErr("invalidRequest");
  const actor = fromUuidSync<unknown>(actorUuid);
  if (!(actor instanceof Actor)) return planErr("notFound", actorUuid);
  if (!actor.testUserPermission(context.user, "OWNER")) return planErr("permission");
  return commitXpOperation(actor, plan);
}

// The requester's side: runs the plan on the executor. Called after the
// user's dialog has settled, never while one is open.
export function submitXpOperation(actor: Actor, plan: XpOperationPlan): Promise<PlanResult<true>> {
  if (!isXpOperationPlan(plan)) return Promise.resolve(planErr("invalidRequest"));
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return requestExecution(XP_OPERATION_QUERY, { actorUuid: actor.uuid, plan }, () => commitXpOperation(actor, plan));
}
