import {
  type InventoryPlan,
  type OperationRecord,
  type PlanResult,
  failedExpectations,
  planErr,
  planOk,
  recordPlan,
  reversalPlan,
} from "./plan.js";

// Paths holding a discriminated union or a keyed table, which must be
// replaced whole: a deep merge would leave the previous variant's fields
// (or removed snapshots) behind.
const REPLACED_PATHS = new Set(["system.storage", "system.ammunition"]);

// One operation at a time per Actor in this client, so two quick clicks
// can't both plan against the same state. Across clients, the
// precondition check right before the batch is what catches a stale plan;
// a write landing between that check and the batch is a known limitation
// (see docs/architecture.md).
const busy = new Set<string>();

const HISTORY_LIMIT = 20;
const history = new Map<string, OperationRecord[]>();

export function operationHistory(actorId: string): readonly OperationRecord[] {
  return history.get(actorId) ?? [];
}

function source(actor: Actor, id: string): Record<string, unknown> | undefined {
  return actor.items.get(id)?.toObject();
}

function batchOperations(actor: Actor, plan: InventoryPlan): object[] {
  const operations: object[] = [];
  if (plan.creates.length > 0) {
    operations.push({ action: "create", documentName: "Item", parent: actor, keepId: true, data: plan.creates.map((c) => ({ ...c.data, _id: c._id })) });
  }
  if (plan.updates.length > 0) {
    operations.push({
      action: "update",
      documentName: "Item",
      parent: actor,
      updates: plan.updates.map(({ _id, set }) => ({
        _id,
        ...Object.fromEntries(
          Object.entries(set).map(([path, value]) => [path, REPLACED_PATHS.has(path) ? foundry.data.operators.ForcedReplacement.create(value) : value]),
        ),
      })),
    });
  }
  if (plan.deletes.length > 0) {
    operations.push({ action: "delete", documentName: "Item", parent: actor, ids: plan.deletes.map((d) => d._id) });
  }
  return operations;
}

// Validates a plan against the Actor's live Items and applies it as one
// batched request, which Foundry applies entirely or not at all. On
// success the operation is recorded for reversal (unless `record` is
// false, as for a reversal itself).
export async function commitPlan(
  actor: Actor,
  plan: InventoryPlan,
  label: string,
  options: { record?: boolean } = {},
): Promise<PlanResult<OperationRecord>> {
  if (!actor.isOwner) return planErr("permission");
  if (busy.has(actor.id)) return planErr("busy");
  busy.add(actor.id);
  try {
    const failures = failedExpectations(plan, (id) => source(actor, id));
    if (failures.length > 0) return planErr("stale", failures.join("; "));
    const record = recordPlan(plan, (id) => source(actor, id), {
      id: foundry.utils.randomID(),
      actorId: actor.id,
      label,
      timestamp: Date.now(),
    });
    const operations = batchOperations(actor, plan);
    if (operations.length === 0) return planErr("nothingToDo");
    try {
      await foundry.documents.modifyBatch(operations);
    } catch (error) {
      // The batch is all-or-nothing; confirm nothing landed rather than
      // assume it, and say so plainly either way.
      const untouched = failedExpectations(plan, (id) => source(actor, id)).length === 0;
      return planErr(untouched ? "stale" : "irreversible", `${String(error)}${untouched ? "" : " (inventory may be partially changed)"}`);
    }
    if (options.record !== false) {
      const records = [...(history.get(actor.id) ?? []), record].slice(-HISTORY_LIMIT);
      history.set(actor.id, records);
    }
    return planOk(record);
  } finally {
    busy.delete(actor.id);
  }
}

// Reverses the Actor's most recent recorded operation, if nothing it
// touched has changed since. A rejected reversal leaves the record in
// place and changes nothing.
export async function undoLast(actor: Actor): Promise<PlanResult<OperationRecord>> {
  const records = history.get(actor.id) ?? [];
  const last = records[records.length - 1];
  if (!last) return planErr("nothingToDo");
  const result = await commitPlan(actor, reversalPlan(last), last.label, { record: false });
  if (result.ok) history.set(actor.id, records.slice(0, -1));
  return result.ok ? planOk(last) : result;
}

// Forgets recorded operations, e.g. when the Actor is deleted.
export function clearHistory(actorId: string): void {
  history.delete(actorId);
}
