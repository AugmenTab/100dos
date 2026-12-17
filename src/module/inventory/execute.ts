import {
  type InventoryPlan,
  type OperationRecord,
  type PlanResult,
  compensationPlan,
  failedExpectations,
  landedRecord,
  planErr,
  planOk,
  recordPlan,
} from "./plan.js";

// What executing a plan needs from the world, injected so the decision
// logic is testable without Foundry.
export type ExecuteDeps = {
  // The current source of an Item on the Actor, or undefined.
  lookup(id: string): Record<string, unknown> | undefined;
  // Every Item's current source, for placement expectations (`unheld`).
  all?(): Iterable<Record<string, unknown>>;
  // Writes the plan. May throw; may also return without having written
  // all (or any) of it — the outcome is read back through lookup.
  apply(plan: InventoryPlan): Promise<void>;
  newId(): string;
  now(): number;
  // Test seam: awaited between validation and the write, to hold an
  // operation at its most race-prone point.
  beforeApply?: () => Promise<void>;
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Validates a plan against current state, writes it, and reads back what
// actually happened:
// - everything landed: success, with the record for reversal;
// - nothing landed: "rejected" (Foundry refused it);
// - part landed: the landed part is reversed, then "rolledBack" if that
//   restored the prior state, or "irreversible" if it didn't.
// A failure is never reported as success, and a success always matches
// the documents.
export async function executePlan(
  plan: InventoryPlan,
  meta: { actorId: string; label: string },
  deps: ExecuteDeps,
): Promise<PlanResult<OperationRecord>> {
  const failures = failedExpectations(plan, deps.lookup, deps.all?.bind(deps));
  if (failures.length > 0) return planErr("stale", failures.join("; "));
  if (plan.creates.length + plan.updates.length + plan.deletes.length === 0) return planErr("nothingToDo");
  const record = recordPlan(plan, deps.lookup, { id: deps.newId(), actorId: meta.actorId, label: meta.label, timestamp: deps.now() });

  await deps.beforeApply?.();
  let error: unknown = null;
  try {
    await deps.apply(plan);
  } catch (caught) {
    error = caught;
  }
  const outcome = landedRecord(record, deps.lookup);
  if (outcome.state === "applied") return planOk(record);
  const detail = error === null ? "Foundry refused the change (see the notification)" : message(error);
  if (outcome.state === "none") return planErr("rejected", detail);

  // Partial: undo exactly what landed.
  try {
    await deps.apply(compensationPlan(outcome.landed));
  } catch {
    // Judged by the read-back below.
  }
  const after = landedRecord(outcome.landed, deps.lookup);
  return after.state === "none"
    ? planErr("rolledBack", detail)
    : planErr("irreversible", `${detail} (the inventory is partially changed)`);
}
