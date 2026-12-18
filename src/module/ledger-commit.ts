import { serialized } from "./inventory/commit.js";
import { requestExecution } from "./inventory/executor.js";
import { type PlanResult, planErr, planOk } from "./inventory/plan.js";
import { type LedgerPlan, isLedgerPlan, ledgerAfter, ledgerPlanLanded } from "./ledger-operations.js";

// ── Ledger row operations: the executor's side ──────────────────────────
//
// The same authority as XP operations (xp-operation-commit.ts): a request
// reaches the active GM through a User query, the requester's ownership is
// checked, and the write runs in the Actor's shared queue, so it is
// ordered with every XP append (purchases, refunds, manual entries) and
// every other ledger plan. The ledger is read at the write, the plan
// applied to it, and the result read back.

export const LEDGER_QUERY = "dos100.commitLedgerOperation";

// Test seam: awaited in the queue, before the ledger is read for the write.
let barrier: (() => Promise<void>) | null = null;
export function setLedgerBarrier(next: (() => Promise<void>) | null): void {
  barrier = next;
}

function storedLedger(actor: Actor, plan: LedgerPlan): { id: string }[] {
  const system = actor.toObject().system as Record<string, { ledger?: { id: string }[] } | undefined>;
  return system[plan.kind]?.ledger ?? [];
}

export function commitLedgerPlan(actor: Actor, plan: LedgerPlan): Promise<PlanResult<true>> {
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return serialized(actor.id, async () => {
    await barrier?.();
    const next = ledgerAfter(storedLedger(actor, plan), plan);
    if (next === null) return planOk(true as const);
    let detail = "Foundry refused the change (see the notification)";
    try {
      await actor.update({ [`system.${plan.kind}.ledger`]: next });
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    return ledgerPlanLanded(storedLedger(actor, plan), plan) ? planOk(true as const) : planErr("rejected", detail);
  });
}

// By UUID, so an unlinked token's own Actor is found too.
export type LedgerRequest = { actorUuid: string; plan: LedgerPlan };

export async function handleLedgerQuery(data: unknown, context: { user: User }): Promise<PlanResult<true>> {
  if (data === null || typeof data !== "object") return planErr("invalidRequest");
  const { actorUuid, plan } = data as Partial<LedgerRequest>;
  if (typeof actorUuid !== "string" || !isLedgerPlan(plan)) return planErr("invalidRequest");
  const actor = fromUuidSync<unknown>(actorUuid);
  if (!(actor instanceof Actor)) return planErr("notFound", actorUuid);
  if (!actor.testUserPermission(context.user, "OWNER")) return planErr("permission");
  return commitLedgerPlan(actor, plan);
}

// The requester's side: runs the plan on the executor.
export function submitLedgerPlan(actor: Actor, plan: LedgerPlan): Promise<PlanResult<true>> {
  if (!isLedgerPlan(plan)) return Promise.resolve(planErr("invalidRequest"));
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return requestExecution(LEDGER_QUERY, { actorUuid: actor.uuid, plan }, () => commitLedgerPlan(actor, plan));
}
