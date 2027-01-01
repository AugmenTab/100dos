import {
  type InventoryPlan,
  type OperationRecord,
  type PlanResult,
  compensationPlan,
  describePlan,
  failedExpectations,
  landedRecord,
  planErr,
  planOk,
  recordPlan,
  withDependents,
  withGranted,
} from "./plan.js";

// What executing a plan needs from the world, injected so the decision
// logic is testable without Foundry.
export type ExecuteDeps = {
  // The current source of an Item on the Actor, or undefined.
  lookup(id: string): Record<string, unknown> | undefined;
  // Every Item's current source, for placement expectations (`unheld`).
  all?(): Iterable<Record<string, unknown>>;
  // What deleting an Item takes along with it (its granted children).
  dependents?(id: string): readonly string[];
  // Everything an Item granted, children and supplements.
  granted?(id: string): readonly string[];
  // Writes the plan. May throw; may also return without having written
  // all (or any) of it — the outcome is read back through lookup.
  apply(plan: InventoryPlan): Promise<void>;
  newId(): string;
  now(): number;
  // Test seam: awaited between validation and the write, to hold an
  // operation at its most race-prone point.
  beforeApply?: () => Promise<void>;
  // Told what happened, step by step, for Debug Mode.
  report?(event: string, details: object): void;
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
  requested: InventoryPlan,
  meta: { actorId: string; label: string },
  deps: ExecuteDeps,
): Promise<PlanResult<OperationRecord>> {
  const plan = deps.dependents ? withDependents(requested, deps.lookup, deps.dependents.bind(deps)) : requested;
  const about = { label: meta.label, ...describePlan(plan, deps.lookup) };
  const report = (event: string, details: object = {}) => deps.report?.(event, { ...about, ...details });
  const failures = failedExpectations(plan, deps.lookup, deps.all?.bind(deps));
  // A reversal lists all it may delete: anything more was linked since.
  if (requested.kind === "reversal") {
    const listed = new Set(requested.deletes.map((d) => d._id));
    failures.push(...plan.deletes.filter((d) => !listed.has(d._id)).map((d) => `${d._id} would be deleted too`));
  }
  if (failures.length > 0) {
    report("refused: stale, nothing written", { failures });
    return planErr("stale", failures.join("; "));
  }
  if (plan.creates.length + plan.updates.length + plan.deletes.length === 0) return planErr("nothingToDo");
  const record = recordPlan(plan, deps.lookup, { id: deps.newId(), actorId: meta.actorId, label: meta.label, timestamp: deps.now() });

  // What is there already is never this operation's creation: a restored
  // Item still lists the supplements that outlived it.
  const existing = new Set(plan.creates.length > 0 && deps.all ? [...deps.all()].map((source) => source["_id"]) : []);
  const granted = (id: string) => (deps.granted?.(id) ?? []).filter((given) => !existing.has(given));

  await deps.beforeApply?.();
  let error: unknown = null;
  try {
    await deps.apply(plan);
  } catch (caught) {
    error = caught;
  }
  const outcome = landedRecord(record, deps.lookup);
  if (outcome.state === "applied") {
    // Landed whole even if the call threw (a hook after the write).
    report("applied", { operation: record.id, ...(error === null ? {} : { error }) });
    return planOk(withGranted(record, deps.lookup, granted));
  }
  const detail = error === null ? "Foundry refused the change (see the notification)" : message(error);
  if (outcome.state === "none") {
    report("rejected: nothing written", { detail, error });
    return planErr("rejected", detail);
  }

  // Partial: undo exactly what landed, and what it granted.
  const landed = withGranted(outcome.landed, deps.lookup, granted);
  const compensation = compensationPlan(landed);
  report("partly applied: rolling back what landed", { detail, error, rollback: describePlan(compensation, deps.lookup) });
  let rollbackError: unknown = null;
  try {
    await deps.apply(compensation);
  } catch (caught) {
    // Judged by the read-back below.
    rollbackError = caught;
  }
  const after = landedRecord(landed, deps.lookup);
  if (after.state === "none") {
    report("rolled back: nothing changed", { detail, rollbackError });
    return planErr("rolledBack", detail);
  }
  // What is still changed, for repairing it by hand.
  report("not rolled back: the inventory is partly changed", { detail, rollbackError, remaining: after.landed });
  return planErr("irreversible", `${detail} (the inventory is partially changed)`);
}
