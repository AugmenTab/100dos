import { CONTENTS_DELETED, DELETE_INTERNAL_MAGAZINE, RESTORED, TREE_COPY } from "../items/operation-options.js";
import { type ItemCollectionRef, canModifyCollection, collectionDocument, operationTarget } from "../items/item-collection.js";
import { executePlan } from "./execute.js";
import { withShieldOperation } from "../energy-shield-operations.js";
import { debug } from "../logger.js";
import type { Dos100Item } from "../documents/item.js";
import { type InventoryPlan, type OperationRecord, type PlanResult, planErr } from "./plan.js";

// Paths holding a discriminated union or a keyed table, which must be
// replaced whole: a deep merge would leave the previous variant's fields
// (or removed snapshots) behind.
const REPLACED_PATHS = new Set(["system.storage", "system.ammunition", "system.weightBehavior"]);

// The batch for a plan on one collection: `target` addresses an Actor's
// Items (`parent`), a compendium (`pack`), or the world (neither).
function batchOperations(target: { parent?: Actor; pack?: string }, plan: InventoryPlan): object[] {
  const operations: object[] = [];
  if (plan.creates.length > 0) {
    operations.push({
      action: "create",
      documentName: "Item",
      ...target,
      keepId: true,
      data: plan.creates.map((c) => ({ ...c.data, _id: c._id })),
      // A copied tree is complete: its Containers don't copy contents again.
      ...(plan.kind === "copyTree" ? { [TREE_COPY]: true } : {}),
      ...(plan.kind === "reversal" || plan.kind === "compensation" ? { [RESTORED]: true } : {}),
    });
  }
  if (plan.updates.length > 0) {
    operations.push({
      action: "update",
      documentName: "Item",
      ...target,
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
      ...target,
      ids: plan.deletes.map((d) => d._id),
      // Unload & Delete removes a Weapon together with its locked
      // internal Magazine, which may otherwise only go with its Weapon; so
      // does deleting a Container's contents, Weapons among them.
      ...(plan.kind === "unloadAndDelete" || plan.kind === "deleteContents" ? { [DELETE_INTERNAL_MAGAZINE]: true } : {}),
      // A plan deletes exactly what it lists: a Container among its
      // deletes doesn't delete its contents as well (see
      // Dos100Item._preDeleteOperation), which would also start a second
      // operation on this Actor while this one holds its queue.
      [CONTENTS_DELETED]: true,
    });
  }
  return operations;
}

// Operations on one Actor run one at a time, in arrival order. On the
// executing client (see executor.ts) every inventory operation and every
// Energy Shield write (energy-shield-commit.ts) for the Actor passes
// through here, so the validation and write of one can't interleave with
// another's.
const queues = new Map<string, Promise<unknown>>();

export function serialized<T>(actorId: string, task: () => Promise<T>): Promise<T> {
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
// The same seam, for a use's spend (execution/spend-commit.ts).
export const commitBarrier = () => barrier;

// Debug Mode's account of an operation, on the client that executes it.
const reporter = (target: { name: string; uuid: string | null }) => (event: string, details: object) =>
  debug(`Inventory operation ${event}`, { ...details, target, executor: game.users.get(game.user?.id ?? "")?.name });

// Validates a plan against the Actor's live Items on this client, writes
// it as one batch, and reads the outcome back (see executePlan).
export function commitPlan(actor: Actor, plan: InventoryPlan, label: string): Promise<PlanResult<OperationRecord>> {
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return serialized(actor.id, () =>
    executePlan(plan, { actorId: actor.id, label }, {
      report: reporter({ name: actor.name, uuid: actor.uuid }),
      lookup: (id) => actor.items.get(id)?.toObject(),
      dependents: (id) => (actor.items.get(id) as Dos100Item | undefined)?.ownedGrantIds("childItemIds") ?? [],
      granted: (id) => ((actor.items.get(id) as Dos100Item | undefined)?.grantedItems ?? []).map((item) => item.id),
      all: () => Array.from(actor.items, (item) => item.toObject()),
      // One logical operation for Energy Shields: modifyBatch bypasses the
      // Item writers that mark operation boundaries.
      apply: (next) =>
        withShieldOperation(
          actor,
          async () => {
            const operations = batchOperations({ parent: actor }, next);
            if (operations.length > 0) await foundry.documents.modifyBatch(operations);
          },
          // Inside this Actor's queue: work the operation ends with runs here.
          { inQueue: true },
        ),
      newId: () => foundry.utils.randomID(),
      now: () => Date.now(),
      ...(barrier ? { beforeApply: barrier } : {}),
    }),
  );
}

// The narrow adaptation of the executor for Items outside any Actor (the
// world's Items, a compendium): the same expectation check, single batch,
// read-back and compensation, run on this client. There is no Actor to
// serialize on or route to a GM, so world and compendium plans from two
// clients aren't serialized against each other; their expectations still
// refuse a plan made against state that has since changed.
export function commitCollectionPlan(ref: Exclude<ItemCollectionRef, { kind: "actor" }>, plan: InventoryPlan, label: string): Promise<PlanResult<OperationRecord>> {
  if (!canModifyCollection(ref)) return Promise.resolve(planErr("permission"));
  const target = operationTarget(ref);
  return executePlan(plan, { actorId: ref.kind === "pack" ? ref.pack : "world", label }, {
    report: reporter({ name: ref.kind === "pack" ? ref.pack : "world", uuid: null }),
    lookup: (id) => collectionDocument(ref, id)?.toObject(),
    apply: async (next) => {
      const operations = batchOperations(target, next);
      if (operations.length > 0) await foundry.documents.modifyBatch(operations);
    },
    newId: () => foundry.utils.randomID(),
    now: () => Date.now(),
  });
}
