// The transactional model for inventory operations that touch several
// Items: an operation is first *planned* as data (no Document is touched),
// *validated* against the live documents just before commit, *committed*
// as one all-or-nothing batch, and *recorded* so it can later be reversed.
// Everything here is pure; committing lives in commit.ts.

export type OperationKind =
  | "refill"
  | "topUp"
  | "unload"
  | "install"
  | "eject"
  | "swap"
  | "recharge"
  | "fill"
  | "drain"
  | "reversal";

// A creation, with its id chosen at planning time so the plan (and its
// reversal) can refer to it before it exists.
export type PlannedCreate = { _id: string; data: Record<string, unknown> };

// An update replaces each listed path's value whole. Paths are dotted
// Document paths ("system.quantity", "system.storage").
export type PlannedUpdate = { _id: string; set: Record<string, unknown> };

// A precondition: the document exists (or, with `absent`, doesn't) and
// each listed path currently holds exactly the given value. A stale plan —
// one made against state that has since changed — fails its checks
// instead of spending the same ammunition twice.
export type Expectation = { _id: string; absent?: boolean; values?: Record<string, unknown> };

export type InventoryPlan = {
  kind: OperationKind;
  creates: PlannedCreate[];
  updates: PlannedUpdate[];
  // Deleted documents' full source, so a reversal can recreate them
  // without depending on documents that no longer exist.
  deletes: { _id: string; data: Record<string, unknown> }[];
  expectations: Expectation[];
  summary: OperationSummary;
};

// What the operation does, for confirmation dialogs and explanations.
export type OperationSummary = {
  // Rounds or units moved into storage, and back to loose inventory.
  loaded: number;
  returned: number;
  // Why loading stopped short of capacity, when it did.
  stopped: StopReason | null;
};

export type StopReason =
  | { reason: "capacity" }
  | { reason: "unavailable"; ammunition: string; position: number }
  | { reason: "noPattern" };

export const EMPTY_SUMMARY: OperationSummary = { loaded: 0, returned: 0, stopped: null };

// ── Errors ───────────────────────────────────────────────────────────────

export type InventoryErrorReason =
  | "notFound"
  | "wrongType"
  | "notDiscrete"
  | "notBattery"
  | "notTank"
  | "noPattern"
  | "emptyPattern"
  | "invalidPattern"
  | "incompatibleCaliber"
  | "incompatibleFamily"
  | "incompatibleTank"
  | "internalMagazine"
  | "notDetachable"
  | "noAmmunitionStorage"
  | "alreadyInstalled"
  | "installedElsewhere"
  | "nothingInstalled"
  | "full"
  | "empty"
  | "insufficient"
  | "invalidAmount"
  | "nothingToDo"
  | "stale"
  | "permission"
  | "busy"
  | "irreversible";

export type InventoryError = { reason: InventoryErrorReason; detail?: string };

export const INVENTORY_ERROR_LABELS: Record<InventoryErrorReason, string> = Object.fromEntries(
  ([
    "notFound", "wrongType", "notDiscrete", "notBattery", "notTank", "noPattern", "emptyPattern", "invalidPattern",
    "incompatibleCaliber", "incompatibleFamily", "incompatibleTank", "internalMagazine", "notDetachable",
    "noAmmunitionStorage", "alreadyInstalled", "installedElsewhere", "nothingInstalled", "full", "empty",
    "insufficient", "invalidAmount", "nothingToDo", "stale", "permission", "busy", "irreversible",
  ] as InventoryErrorReason[]).map((reason) => [reason, `DOS100.inventory.errors.${reason}`]),
) as Record<InventoryErrorReason, string>;

export type PlanResult<T = InventoryPlan> = { ok: true; value: T } | { ok: false; error: InventoryError };

export function planOk<T>(value: T): PlanResult<T> {
  return { ok: true, value };
}

export function planErr(reason: InventoryErrorReason, detail?: string): PlanResult<never> {
  return { ok: false, error: detail === undefined ? { reason } : { reason, detail } };
}

// ── Values and state ─────────────────────────────────────────────────────

// Deterministic JSON for comparing stored values: object keys sorted,
// array order kept.
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function sameValue(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

export function getPath(source: unknown, path: string): unknown {
  let current: unknown = source;
  for (const key of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

// The minimal view of a document the validator needs: its source.
export type DocumentState = { _id: string; source: Record<string, unknown> };

// Every expectation a plan's preconditions fail against current state.
export function failedExpectations(plan: Pick<InventoryPlan, "expectations">, lookup: (id: string) => Record<string, unknown> | undefined): string[] {
  const failures: string[] = [];
  for (const expectation of plan.expectations) {
    const source = lookup(expectation._id);
    if (expectation.absent) {
      if (source !== undefined) failures.push(`${expectation._id} already exists`);
      continue;
    }
    if (source === undefined) {
      failures.push(`${expectation._id} no longer exists`);
      continue;
    }
    for (const [path, value] of Object.entries(expectation.values ?? {})) {
      if (!sameValue(getPath(source, path), value)) failures.push(`${expectation._id}.${path} has changed`);
    }
  }
  return failures;
}

// ── Records and reversal ─────────────────────────────────────────────────

// What a committed operation did, self-contained: the values each updated
// path held before and after, created documents' ids and data, and
// deleted documents' full source.
export type OperationRecord = {
  id: string;
  kind: OperationKind;
  actorId: string;
  label: string;
  timestamp: number;
  creates: PlannedCreate[];
  updates: { _id: string; before: Record<string, unknown>; after: Record<string, unknown> }[];
  deletes: { _id: string; data: Record<string, unknown> }[];
};

export function recordPlan(
  plan: InventoryPlan,
  lookup: (id: string) => Record<string, unknown> | undefined,
  meta: { id: string; actorId: string; label: string; timestamp: number },
): OperationRecord {
  return {
    ...meta,
    kind: plan.kind,
    creates: plan.creates,
    updates: plan.updates.map(({ _id, set }) => ({
      _id,
      before: Object.fromEntries(Object.keys(set).map((path) => [path, structuredCloneSafe(getPath(lookup(_id), path))])),
      after: set,
    })),
    deletes: plan.deletes,
  };
}

function structuredCloneSafe<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

// The plan that undoes a recorded operation. Its preconditions are the
// recorded *after* state: if anything the operation touched has changed
// since (the ammunition was fired, the stack edited), the reversal fails
// as stale rather than overwrite that later change.
export function reversalPlan(record: OperationRecord): InventoryPlan {
  return {
    kind: "reversal",
    // Recreate what the operation deleted, with its original id.
    creates: record.deletes.map(({ _id, data }) => ({ _id, data })),
    updates: record.updates.map(({ _id, before }) => ({ _id, set: before })),
    // Delete what it created — only if it is exactly as created.
    deletes: record.creates.map(({ _id, data }) => ({ _id, data })),
    expectations: [
      ...record.deletes.map(({ _id }) => ({ _id, absent: true })),
      ...record.updates.map(({ _id, after }) => ({ _id, values: after })),
      ...record.creates.map(({ _id, data }) => ({ _id, values: createdValues(data) })),
    ],
    summary: EMPTY_SUMMARY,
  };
}

// The paths of a created document a reversal checks are unchanged.
function createdValues(data: Record<string, unknown>): Record<string, unknown> {
  const system = (data["system"] ?? {}) as Record<string, unknown>;
  const values: Record<string, unknown> = {};
  for (const key of ["quantity", "storage"]) if (key in system) values[`system.${key}`] = system[key];
  return values;
}
