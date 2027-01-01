// The transactional model for inventory operations that touch several
// Items: an operation is first *planned* as data (no Document is touched),
// *validated* against the live documents just before commit, *committed*
// as one Foundry batch, *verified* by reading the outcome back (a batch
// is not reliably all-or-nothing; see landedRecord), and *recorded* so it
// can later be reversed. Everything here is pure; executing lives in
// execute.ts, the Foundry side in commit.ts and executor.ts.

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
  | "unloadAndDelete"
  | "copyTree"
  | "deleteContents"
  | "adjustQuantity"
  | "useAction"
  | "reversal"
  | "compensation";

// A creation, with its id chosen at planning time so the plan (and its
// reversal) can refer to it before it exists.
export type PlannedCreate = { _id: string; data: Record<string, unknown> };

// An update replaces each listed path's value whole. Paths are dotted
// Document paths ("system.quantity", "system.storage").
export type PlannedUpdate = { _id: string; set: Record<string, unknown> };

// A precondition: the document exists (or, with `absent`, doesn't) and
// each listed path currently holds exactly the given value, or, listed in
// `missing`, holds none (said apart, since a value of `undefined` doesn't
// survive being sent to the executor). A stale plan —
// one made against state that has since changed — fails its checks
// instead of spending the same ammunition twice. With `unheld`, no
// detachable Weapon's link names the document (a spare Magazine still a
// spare, whichever Weapon's link changed meanwhile).
export type Expectation = { _id: string; absent?: boolean; values?: Record<string, unknown>; missing?: string[]; unheld?: boolean };

export type InventoryPlan = {
  kind: OperationKind;
  creates: PlannedCreate[];
  updates: PlannedUpdate[];
  // Deleted documents' full source, as planned. What a reversal recreates
  // is their source when the plan is committed (see recordPlan).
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
  // A detachable Magazine's rounds change only while it's a spare.
  | "contentsInstalled"
  | "nothingInstalled"
  | "full"
  | "empty"
  | "insufficient"
  | "invalidAmount"
  | "nothingToDo"
  | "stale"
  // An Undo refused because something the operation changed has changed
  // again since; unlike "stale", retrying can't help.
  | "undoStale"
  | "permission"
  | "busy"
  // Foundry refused the write; nothing changed.
  | "rejected"
  // Part of the write landed and was undone again; nothing changed.
  | "rolledBack"
  // Part of the write landed and couldn't be undone.
  | "irreversible"
  // The executing client didn't confirm the outcome (it disconnected or
  // timed out); the change may or may not have been applied.
  | "unconfirmed"
  // A submitted plan, or a request to the executing client, was malformed.
  | "invalidRequest";

export type InventoryError = { reason: InventoryErrorReason; detail?: string };

export const INVENTORY_ERROR_LABELS: Record<InventoryErrorReason, string> = Object.fromEntries(
  ([
    "notFound", "wrongType", "notDiscrete", "notBattery", "notTank", "noPattern", "emptyPattern", "invalidPattern",
    "incompatibleCaliber", "incompatibleFamily", "incompatibleTank", "internalMagazine", "notDetachable",
    "noAmmunitionStorage", "alreadyInstalled", "installedElsewhere", "contentsInstalled", "nothingInstalled", "full", "empty",
    "insufficient", "invalidAmount", "nothingToDo", "stale", "undoStale", "permission", "busy", "rejected", "rolledBack",
    "irreversible", "unconfirmed", "invalidRequest",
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

// The expectation that these paths still hold what `source` holds there.
export function expectSource(_id: string, source: Record<string, unknown>, paths: readonly string[]): Expectation {
  const unique = [...new Set(paths)];
  const missing = unique.filter((path) => getPath(source, path) === undefined);
  return {
    _id,
    values: Object.fromEntries(unique.filter((path) => !missing.includes(path)).map((path) => [path, getPath(source, path)])),
    ...(missing.length > 0 ? { missing } : {}),
  };
}

// The minimal view of a document the validator needs: its source.
export type DocumentState = { _id: string; source: Record<string, unknown> };

// Whether a stored Item is a detachable Weapon linking `id`.
function links(source: Record<string, unknown>, id: string): boolean {
  const ammunition = getPath(source, "system.ammunition") as { type?: unknown; magazineId?: unknown } | undefined;
  return ammunition?.type === "detachable" && ammunition.magazineId === id;
}

// Every expectation a plan's preconditions fail against current state.
// `all` lists every current source, for `unheld`; without it, an `unheld`
// expectation can't be verified and fails.
export function failedExpectations(
  plan: Pick<InventoryPlan, "expectations">,
  lookup: (id: string) => Record<string, unknown> | undefined,
  all?: () => Iterable<Record<string, unknown>>,
): string[] {
  const failures: string[] = [];
  for (const expectation of plan.expectations) {
    if (expectation.unheld) {
      const holder = all ? [...all()].find((source) => links(source, expectation._id)) : undefined;
      if (!all) failures.push(`${expectation._id}'s placement can't be checked`);
      else if (holder) failures.push(`${expectation._id} is installed in ${String(holder["_id"])}`);
    }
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
    for (const path of expectation.missing ?? []) {
      if (getPath(source, path) !== undefined) failures.push(`${expectation._id}.${path} has changed`);
    }
  }
  return failures;
}

// What a plan writes, by Item, for Debug Mode.
export function describePlan(plan: InventoryPlan, lookup: (id: string) => Record<string, unknown> | undefined) {
  const named = (id: string, data?: Record<string, unknown>) => ({ id, name: (data ?? lookup(id))?.["name"] ?? null });
  return {
    kind: plan.kind,
    size: { creates: plan.creates.length, updates: plan.updates.length, deletes: plan.deletes.length },
    items: {
      creates: plan.creates.map((c) => named(c._id, c.data)),
      updates: plan.updates.map((u) => ({ ...named(u._id), paths: Object.keys(u.set) })),
      deletes: plan.deletes.map((d) => named(d._id, d.data)),
    },
  };
}

// ── Records and reversal ─────────────────────────────────────────────────

// What a committed operation did, self-contained: the values each updated
// path held before and after, created documents' ids and data, and
// deleted documents' full source. Once it has landed, the created documents
// are those found then, with everything they granted (see withGranted).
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

// A deletion is recorded as the document is now, not as it was planned from:
// an edit since that the plan's expectations allow isn't lost by undoing it.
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
    deletes: plan.deletes.map(({ _id, data }) => ({ _id, data: structuredCloneSafe(lookup(_id) ?? data) })),
  };
}

function structuredCloneSafe<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

type Lookup = (id: string) => Record<string, unknown> | undefined;
type Listed = { _id: string; data: Record<string, unknown> }[];

// These documents with every one that belongs to them, at any depth, as they
// are now. Each comes before what it belongs to. `dependents` lists one's own.
function withTheirs(entries: Listed, lookup: Lookup, dependents: (id: string) => readonly string[]): Listed {
  const planned = new Map(entries.map((entry) => [entry._id, entry]));
  const all: Listed = [];
  const seen = new Set<string>();
  const visit = (_id: string) => {
    if (seen.has(_id)) return;
    seen.add(_id);
    for (const id of dependents(_id)) visit(id);
    const data = lookup(_id) ?? planned.get(_id)?.data;
    if (data) all.push({ _id, data });
  };
  for (const { _id } of entries) visit(_id);
  return all;
}

// The same plan with every document its deletions take along (an Item's
// granted children) listed too, so they are recorded, read back and restored like the rest, and nothing is
// left for a deletion to take.
export function withDependents(plan: InventoryPlan, lookup: Lookup, dependents: (id: string) => readonly string[]): InventoryPlan {
  return { ...plan, deletes: withTheirs(plan.deletes, lookup, dependents) };
}

// What landed, with its creations as they are now and every Item they
// granted, children and supplements alike: reversing it takes all of them
// back. `granted` lists one's own, of those that didn't exist before.
export function withGranted(landed: OperationRecord, lookup: Lookup, granted: (id: string) => readonly string[] = () => []): OperationRecord {
  return { ...landed, creates: structuredCloneSafe(withTheirs(landed.creates, lookup, granted)) };
}

// What says nothing about whether someone changed a document: when it was
// last written, and its place in a list, which moving another one can renumber.
const INCIDENTAL = new Set(["_id", "_stats", "sort"]);

// A created document is deleted by an Undo only while all of it is as it was
// created. A child linked to it since is listed in its flags, so it counts.
const expectUnchanged = ({ _id, data }: { _id: string; data: Record<string, unknown> }): Expectation => expectSource(_id, data, Object.keys(data).filter((key) => !INCIDENTAL.has(key)));

// The plan that undoes a recorded operation. Its preconditions are the
// recorded *after* state: if anything the operation touched has changed
// since (the ammunition was fired, the stack edited, a child linked to it),
// the reversal fails as stale rather than overwrite that later change, or
// delete it.
export function reversalPlan(record: OperationRecord): InventoryPlan {
  return {
    kind: "reversal",
    // Recreate what the operation deleted, with its original id.
    creates: record.deletes.map(({ _id, data }) => ({ _id, data })),
    updates: record.updates.map(({ _id, before }) => ({ _id, set: before })),
    // Delete what it created — only if all of it, and what it granted, is
    // exactly as created.
    deletes: record.creates.map(({ _id, data }) => ({ _id, data })),
    expectations: [
      ...record.deletes.map(({ _id }) => ({ _id, absent: true })),
      ...record.updates.map(({ _id, after }) => ({ _id, values: after })),
      ...record.creates.map(expectUnchanged),
    ],
    summary: EMPTY_SUMMARY,
  };
}

// ── Outcome ──────────────────────────────────────────────────────────────

// How much of a recorded operation is visible in the current state. A
// Foundry batch can land partially: the server dry-runs each operation
// separately and then applies them one at a time, stopping at the first
// that fails, without undoing the earlier ones; and a server-side
// rejection is reported to the client as a notification, not an
// exception. So what happened is read back from the documents rather
// than inferred from the call.
//
// An updated path whose before and after values are equal says nothing
// about whether the write landed, so it isn't counted either way.
export type AppliedState = "applied" | "none" | "partial";

export function landedRecord(
  record: OperationRecord,
  lookup: (id: string) => Record<string, unknown> | undefined,
): { state: AppliedState; landed: OperationRecord } {
  let decisive = 0;
  let landedCount = 0;
  const creates = record.creates.filter((c) => {
    decisive++;
    const landed = lookup(c._id) !== undefined;
    if (landed) landedCount++;
    return landed;
  });
  const deletes = record.deletes.filter((d) => {
    decisive++;
    const landed = lookup(d._id) === undefined;
    if (landed) landedCount++;
    return landed;
  });
  const updates = record.updates.flatMap((u) => {
    const source = lookup(u._id);
    const paths = Object.keys(u.after).filter((path) => {
      if (sameValue(u.before[path], u.after[path])) return false;
      decisive++;
      const landed = source !== undefined && sameValue(getPath(source, path), u.after[path]);
      if (landed) landedCount++;
      return landed;
    });
    if (paths.length === 0) return [];
    const pick = (values: Record<string, unknown>) => Object.fromEntries(paths.map((path) => [path, values[path]]));
    return [{ _id: u._id, before: pick(u.before), after: pick(u.after) }];
  });
  const state: AppliedState = landedCount === decisive ? "applied" : landedCount === 0 ? "none" : "partial";
  return { state, landed: { ...record, creates, updates, deletes } };
}

// The plan that undoes the part of an operation that landed, after a
// partial failure. It is the reversal of exactly that part.
export function compensationPlan(landed: OperationRecord): InventoryPlan {
  return { ...reversalPlan(landed), kind: "compensation" };
}

// ── Request validation ───────────────────────────────────────────────────

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === "string" && value !== "";

// Whether an untrusted value (a plan sent to the executing client) has the
// shape of an InventoryPlan. It doesn't judge whether the plan is wise —
// the expectations and Foundry's own validation do that — only that it
// can be executed without misbehaving.
export function isInventoryPlan(value: unknown): value is InventoryPlan {
  if (!isObject(value) || typeof value["kind"] !== "string") return false;
  const { creates, updates, deletes, expectations, summary } = value;
  const listOf = (list: unknown, ok: (entry: Record<string, unknown>) => boolean) =>
    Array.isArray(list) && list.every((entry) => isObject(entry) && isId(entry["_id"]) && ok(entry));
  return (
    listOf(creates, (c) => isObject(c["data"])) &&
    listOf(updates, (u) => isObject(u["set"])) &&
    listOf(deletes, (d) => isObject(d["data"])) &&
    listOf(expectations, (e) =>
      (e["absent"] === undefined || typeof e["absent"] === "boolean") &&
      (e["missing"] === undefined || (Array.isArray(e["missing"]) && e["missing"].every((path) => typeof path === "string"))) &&
      (e["unheld"] === undefined || typeof e["unheld"] === "boolean") &&
      (e["values"] === undefined || isObject(e["values"]))) &&
    isObject(summary)
  );
}
