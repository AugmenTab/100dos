import { commitBarrier, serialized } from "../inventory/commit.js";
import { requestExecution } from "../inventory/executor.js";
import { INVENTORY_ERROR_LABELS, type PlanResult, planErr, planOk } from "../inventory/plan.js";
import { withShieldOperation } from "../energy-shield-operations.js";
import { QUANTITY_PATH, type SpendLedger, ledgerCovers, ledgerOf, nextLedger, paidAt, spendCheck, takeObjects } from "./pending-use.js";

// ── A rolled use's spend: the executor's side ───────────────────────────
//
// The same authority as inventory plans (inventory/executor.ts): a request
// reaches the active GM through a User query, the requester's ownership of
// the Actor is checked, and the write takes its turn in the Actor's one
// queue, so it never crosses an Inventory step, a plain use or a reload.
// It is written only over the state the roll found, with the resource's
// spend ledger (pending-use.ts) naming the execution in the same update.
//   - Sent again, it finds its name there and writes nothing: an answer
//     that was lost is asked for again, never spent again.
//   - Sent again after so many other changes that its name may have dropped
//     out of the ledger, it is "unknown": nothing is written, and the user
//     checks the resource by hand before the use is published.
//   - A stack's objects are taken from however many there are (takeObjects).
//   - Anything else changed since is a "conflict", which stops publication
//     until it is tried again or adjusted by hand.
//   - A refused update, or one whose ledger didn't persist, is a failure.

export const SPEND_QUERY = "dos100.commitSpend";

// `quantity`: a stack's count before and after, where it isn't as rolled.
export type SpendWrite = { state: "written"; rev: number | null; quantity?: [number, number] } | "conflict" | "unknown";

// `since`: the resource's ledger revision when the use was rolled.
export type SpendRequest = { actorUuid: string; itemId: string; update: Record<string, unknown>; before: Record<string, unknown>; execution: string; since: number };

const ledgerPath = () => `flags.${game.system.id}.spend`;

// The stored fields of a document, as plain data.
export const stored = (doc: object, keys: readonly string[]): Record<string, unknown> => {
  const source = (doc as { _source?: object })._source ?? doc;
  return Object.fromEntries(keys.map((k) => [k, foundry.utils.deepClone(foundry.utils.getProperty(source, k))]));
};

export const liveLedger = (doc: object): SpendLedger => ledgerOf(stored(doc, [ledgerPath()])[ledgerPath()]);

function paid(ledger: SpendLedger, execution: string): SpendWrite | null {
  const rev = paidAt(ledger, execution);
  if (rev === null) return null;
  const quantity = ledger.recent.find((e) => e.execution === execution)?.quantity;
  return { state: "written", rev, ...(quantity ? { quantity } : {}) };
}

export function commitSpend(actor: Actor, request: Omit<SpendRequest, "actorUuid">): Promise<PlanResult<SpendWrite>> {
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  const { itemId, before, execution, since } = request;
  return serialized(actor.id, async () => {
    const item = actor.items.get(itemId);
    // Gone: nothing to spend from.
    if (!item) return planOk<SpendWrite>("conflict");
    const ledger = liveLedger(item);
    const already = paid(ledger, execution);
    if (already) return planOk(already);
    if (!ledgerCovers(ledger, since)) return planOk<SpendWrite>("unknown");
    const live = stored(item, Object.keys(before));
    let update = request.update;
    let quantity: [number, number] | undefined;
    if (spendCheck(live, before, ledger, execution) === "conflict") {
      const taken = takeObjects(live, before, update);
      if (!taken) return planOk<SpendWrite>("conflict");
      quantity = taken;
      update = { [QUANTITY_PATH]: taken[1] };
    }
    await commitBarrier()?.();
    let detail = "Foundry refused the change (see the notification)";
    try {
      await withShieldOperation(actor, () => item.update({ ...update, [ledgerPath()]: nextLedger(ledger, execution, quantity) }), { inQueue: true });
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    // Judged by what is stored now, not by the call.
    const written = paid(liveLedger(item), execution);
    return written ? planOk(written) : planErr("rejected", detail);
  });
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function isSpendRequest(value: unknown): value is SpendRequest {
  if (!isObject(value)) return false;
  const { actorUuid, itemId, update, before, execution, since } = value;
  return Number.isInteger(since) && [actorUuid, itemId, execution].every((v) => typeof v === "string" && v !== "") && isObject(before) && isObject(update) && Object.keys(update).every((path) => path.startsWith("system."));
}

export async function handleSpendQuery(data: unknown, context: { user: User }): Promise<PlanResult<SpendWrite>> {
  if (!isSpendRequest(data)) return planErr("invalidRequest");
  const actor = fromUuidSync<unknown>(data.actorUuid);
  if (!(actor instanceof Actor)) return planErr("notFound", data.actorUuid);
  if (!actor.testUserPermission(context.user, "OWNER")) return planErr("permission");
  return commitSpend(actor, data);
}

// The requester's side. An outcome that isn't known is thrown, never sent
// again here: the use stops before it is published, and finishing it asks
// the executor, whose ledger says whether it was paid.
export async function submitSpend(actor: Actor, itemId: string, update: Record<string, unknown>, before: Record<string, unknown>, execution: string, since: number): Promise<SpendWrite> {
  if (Object.keys(update).length === 0) return { state: "written", rev: null };
  const request = { itemId, update, before, execution, since };
  const local = () => commitSpend(actor, request);
  // A compendium's Actor is loaded only where it is open: changed from here.
  const result = actor.pack ? await local() : await requestExecution(SPEND_QUERY, { actorUuid: actor.uuid, ...request }, local);
  if (result.ok) return result.value;
  throw new Error(game.i18n.format(INVENTORY_ERROR_LABELS[result.error.reason], { detail: result.error.detail ?? "" }));
}
