import { DELETE_INTERNAL_MAGAZINE } from "../documents/item.js";
import { executePlan } from "./execute.js";
import { type InventoryPlan, type OperationRecord, type PlanResult, planErr } from "./plan.js";

// Paths holding a discriminated union or a keyed table, which must be
// replaced whole: a deep merge would leave the previous variant's fields
// (or removed snapshots) behind.
const REPLACED_PATHS = new Set(["system.storage", "system.ammunition"]);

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
    operations.push({
      action: "delete",
      documentName: "Item",
      parent: actor,
      ids: plan.deletes.map((d) => d._id),
      // Unload & Delete removes a Weapon together with its locked
      // internal Magazine, which may otherwise only go with its Weapon.
      ...(plan.kind === "unloadAndDelete" ? { [DELETE_INTERNAL_MAGAZINE]: true } : {}),
    });
  }
  return operations;
}

// Operations on one Actor run one at a time, in arrival order. On the
// executing client (see executor.ts) every inventory operation for the
// Actor passes through here, so the validation and write of one can't
// interleave with another's.
const queues = new Map<string, Promise<unknown>>();

function serialized<T>(actorId: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(actorId) ?? Promise.resolve();
  const next = previous.then(task, task);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  queues.set(actorId, settled);
  void settled.then(() => {
    if (queues.get(actorId) === settled) queues.delete(actorId);
  });
  return next;
}

// Test seam: awaited after validation and before the write.
let barrier: (() => Promise<void>) | null = null;
export function setCommitBarrier(next: (() => Promise<void>) | null): void {
  barrier = next;
}

// Validates a plan against the Actor's live Items on this client, writes
// it as one batch, and reads the outcome back (see executePlan).
export function commitPlan(actor: Actor, plan: InventoryPlan, label: string): Promise<PlanResult<OperationRecord>> {
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return serialized(actor.id, () =>
    executePlan(plan, { actorId: actor.id, label }, {
      lookup: (id) => actor.items.get(id)?.toObject(),
      apply: async (next) => {
        const operations = batchOperations(actor, next);
        if (operations.length > 0) await foundry.documents.modifyBatch(operations);
      },
      newId: () => foundry.utils.randomID(),
      now: () => Date.now(),
      ...(barrier ? { beforeApply: barrier } : {}),
    }),
  );
}
