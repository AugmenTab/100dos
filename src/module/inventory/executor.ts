import { commitPlan } from "./commit.js";
import { SHIELD_COMMIT_QUERY, handleShieldCommitQuery } from "../energy-shield-commit.js";
import { XP_OPERATION_QUERY, handleXpOperationQuery } from "../xp-operation-commit.js";
import { SENSE_SELECTION_QUERY, handleSenseSelectionQuery } from "../sense-selection.js";
import { LEDGER_QUERY, handleLedgerQuery } from "../ledger-commit.js";
import { EMBEDDED_QUERY, handleEmbeddedQuery } from "../embedded-commit.js";
import { SCATTER_DIRECTION_QUERY, handleScatterDirectionQuery } from "../execution/scatter-direction.js";
import {
  type InventoryPlan,
  type OperationRecord,
  type PlanResult,
  isInventoryPlan,
  planErr,
  planOk,
  reversalPlan,
} from "./plan.js";

// Inventory operations are executed by one designated client, so that
// operations from different clients on the same Actor are validated and
// written one at a time instead of each validating against its own,
// possibly stale, copy (see docs/architecture.md, "Inventory operations").
//
// The executor is Foundry's designated active GM — the same choice on
// every client, so with several GMs connected exactly one executes. A
// plan is sent there through Foundry's own User query channel; the
// executor checks the requester owns the Actor and commits it through
// commitPlan, which serializes per Actor. With no GM connected, the
// requesting client executes its own plan: still validated and verified,
// but not serialized against other clients.

declare global {
  interface Game {
    users: Collection<User> & {
      // Foundry's designated GM: the connected GM with the highest role,
      // ties broken by id. The same User on every client.
      readonly activeGM: User | null;
    };
    actors: Collection<Actor>;
  }
}

export const COMMIT_QUERY = "dos100.commitInventoryPlan";

// Long enough for a slow batch; a lost executor is reported far sooner,
// when Foundry's server sees the disconnect.
const QUERY_TIMEOUT_MS = 15_000;

// "local" skips the executor, as when no GM is connected. A test seam:
// it lets the cross-client race be reproduced on demand.
export type ExecutorMode = "auto" | "local";
let mode: ExecutorMode = "auto";
export function setExecutorMode(next: ExecutorMode): void {
  mode = next;
}

// A test seam: pins the executor to one connected User instead of the
// designated GM. The E2E suite runs one GM per worker in one world, so
// without this every worker's operations would go to whichever worker's
// GM sorts first, coupling otherwise independent tests.
let pinnedExecutorId: string | null = null;
export function setExecutorUser(userId: string | null): void {
  pinnedExecutorId = userId;
}

export function inventoryExecutor(): User | null {
  if (mode === "local") return null;
  const pinned = pinnedExecutorId ? game.users.get(pinnedExecutorId) : undefined;
  return pinned?.active ? pinned : game.users.activeGM;
}

type CommitRequest = { actorId: string; plan: InventoryPlan; label: string };

function isCommitRequest(value: unknown): value is CommitRequest {
  if (value === null || typeof value !== "object") return false;
  const { actorId, plan, label } = value as Record<string, unknown>;
  return typeof actorId === "string" && typeof label === "string" && isInventoryPlan(plan);
}

// The executor's side. Returns a result rather than throwing, so the
// requester always gets a typed answer.
export async function handleCommitQuery(data: unknown, context: { user: User }): Promise<PlanResult<OperationRecord>> {
  if (!isCommitRequest(data)) return planErr("invalidRequest");
  const actor = game.actors.get(data.actorId);
  if (!actor) return planErr("notFound", data.actorId);
  if (!actor.testUserPermission(context.user, "OWNER")) return planErr("permission");
  return commitPlan(actor, data.plan, data.label);
}

export function registerInventoryExecutor(): void {
  CONFIG.queries[COMMIT_QUERY] = handleCommitQuery;
  CONFIG.queries[SHIELD_COMMIT_QUERY] = handleShieldCommitQuery;
  CONFIG.queries[XP_OPERATION_QUERY] = handleXpOperationQuery;
  CONFIG.queries[LEDGER_QUERY] = handleLedgerQuery;
  CONFIG.queries[SENSE_SELECTION_QUERY] = handleSenseSelectionQuery;
  CONFIG.queries[EMBEDDED_QUERY] = handleEmbeddedQuery;
  CONFIG.queries[SCATTER_DIRECTION_QUERY] = handleScatterDirectionQuery;
}

// Runs a request on the executor: locally when this client is the
// executor or none is connected, otherwise through a User query. An
// executor that doesn't answer is reported as unconfirmed, not retried.
export async function requestExecution<T>(query: string, payload: object, local: () => Promise<PlanResult<T>>): Promise<PlanResult<T>> {
  const executor = inventoryExecutor();
  if (!executor || executor.id === game.user?.id) return local();
  try {
    return (await executor.query(query, payload, { timeout: QUERY_TIMEOUT_MS })) as PlanResult<T>;
  } catch (error) {
    return planErr("unconfirmed", error instanceof Error ? error.message : String(error));
  }
}

// ── Requesting ───────────────────────────────────────────────────────────

const HISTORY_LIMIT = 20;
const history = new Map<string, OperationRecord[]>();

// This client's operations, in memory, per Actor; lost on reload.
export function operationHistory(actorId: string): readonly OperationRecord[] {
  return history.get(actorId) ?? [];
}

export function clearHistory(actorId: string): void {
  history.delete(actorId);
}

// One request per Actor at a time from this client (a double click),
// independent of the executor's own queue.
const busy = new Set<string>();

// Executes a plan through the executor and, on success, records it in
// this client's history (unless `record` is false, as for a reversal).
export async function submitPlan(
  actor: Actor,
  plan: InventoryPlan,
  label: string,
  options: { record?: boolean } = {},
): Promise<PlanResult<OperationRecord>> {
  // A plan executed on this client skips handleCommitQuery's check, and
  // this is public API (game.dos100.inventory.submit).
  if (!isInventoryPlan(plan) || typeof label !== "string") return planErr("invalidRequest");
  if (!actor.isOwner) return planErr("permission");
  if (busy.has(actor.id)) return planErr("busy");
  busy.add(actor.id);
  try {
    const result = await requestExecution(COMMIT_QUERY, { actorId: actor.id, plan, label }, () => commitPlan(actor, plan, label));
    if (result.ok && options.record !== false) {
      history.set(actor.id, [...(history.get(actor.id) ?? []), result.value].slice(-HISTORY_LIMIT));
    }
    return result;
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
  const result = await submitPlan(actor, reversalPlan(last), last.label, { record: false });
  if (!result.ok) return result.error.reason === "stale" ? planErr("undoStale", result.error.detail) : result;
  history.set(actor.id, records.slice(0, -1));
  return planOk(last);
}
