import type { PcDerivation } from "./derivation/prepare-pc.js";
import { type OperationEndContext, registerShieldOperationEnd } from "./energy-shield-operations.js";
import { serialized } from "./inventory/commit.js";
import { requestExecution } from "./inventory/executor.js";
import { type PlanResult, planErr, planOk } from "./inventory/plan.js";
import { type SenseRef, type StoredSenseSelection, sameSense } from "./sense.js";

// ── The Actor's selected Sense ──────────────────────────────────────────
//
// The selection is an authored Actor field (system.senses.selected): the
// owned Item id and Sense id of one selectable Sense, and a `choice` id
// fresh for each act of selecting; or null for ordinary vision. Selecting
// never equips or activates the granting Item.
//
// Every write of it is a plan run on the executor's authority, in the
// Actor's per-Actor queue, like inventory, Energy Shield and XP plans
// (docs/architecture.md, "Senses"). A plan names the selection it was
// decided against (the whole stored value, choice included) and is
// refused if that is no longer what's stored:
//   - selecting also requires the chosen Sense to be selectable on the
//     executor at its turn;
//   - the lifecycle's cleanup clears exactly the selection it found lost,
//     so a newer choice (another Sense, or the same one chosen again) is
//     never cleared.
//
// Preparation treats a selection whose Sense isn't available (its Item
// deleted, deactivated, unequipped, or the Sense removed or made passive)
// as none, and never writes. The cleanup runs when an Item operation on
// the Actor ends (the Energy Shield operation boundary), and the
// operation's writer waits for it: an awaited Item write returns with its
// lost selection already cleared, so an immediately following write that
// brings the Sense back doesn't bring the selection back with it, however
// long the cleanup queued. An operation that is the executor's own write
// inside the Actor's queue clears in place rather than queuing behind
// itself. Alpha limitation, as for shields: a write that bypasses the
// system's Item operations (a raw database edit) leaves the stale
// selection stored, read as none, until the next operation.

type SenseActor = Actor & { derivation?: PcDerivation };

export const SENSE_SELECTION_QUERY = "dos100.commitSenseSelection";

// `expected`: the stored selection the plan was decided against.
// `next`: what to store (null clears).
export type SenseSelectionPlan = { expected: StoredSenseSelection | null; next: StoredSenseSelection | null };

function storedSelection(actor: Actor): StoredSenseSelection | null {
  const stored = (actor.toObject().system as { senses?: { selected?: StoredSenseSelection | null } }).senses?.selected ?? null;
  return stored ? { itemId: stored.itemId, senseId: stored.senseId, choice: stored.choice ?? "" } : null;
}

function sameSelection(a: StoredSenseSelection | null, b: StoredSenseSelection | null): boolean {
  if (a === null || b === null) return a === b;
  return sameSense(a, b) && a.choice === b.choice;
}

function isSelection(value: unknown): value is StoredSenseSelection {
  if (value === null || typeof value !== "object") return false;
  const { itemId, senseId, choice } = value as Record<string, unknown>;
  return typeof itemId === "string" && itemId !== "" && typeof senseId === "string" && senseId !== "" && typeof choice === "string";
}

export function isSenseSelectionPlan(value: unknown): value is SenseSelectionPlan {
  if (value === null || typeof value !== "object") return false;
  const { expected, next } = value as Record<string, unknown>;
  return (expected === null || isSelection(expected)) && (next === null || isSelection(next));
}

function isSelectable(actor: Actor, ref: SenseRef): boolean {
  return ((actor as SenseActor).derivation?.senses.selectable ?? []).some((sense) => sameSense({ itemId: sense.itemId, senseId: sense.id }, ref));
}

// Whether the plan still applies to the Actor as stored and prepared on
// this client: why not, or null.
export function senseSelectionFailure(plan: SenseSelectionPlan, stored: StoredSenseSelection | null, selectable: (ref: SenseRef) => boolean): string | null {
  if (!sameSelection(stored, plan.expected)) return "the selection changed";
  if (plan.next !== null && !selectable(plan.next)) return "that Sense isn't selectable now";
  return null;
}

// The executor's check and write, without the queue: for a caller that
// already holds the Actor's place in it.
async function applySenseSelection(actor: Actor, plan: SenseSelectionPlan): Promise<PlanResult<true>> {
  const failure = senseSelectionFailure(plan, storedSelection(actor), (ref) => isSelectable(actor, ref));
  if (failure) return planErr("stale", failure);
  if (sameSelection(plan.expected, plan.next)) return planOk(true as const);
  let detail = "Foundry refused the change (see the notification)";
  try {
    await actor.update({ "system.senses.selected": plan.next });
  } catch (error) {
    detail = error instanceof Error ? error.message : String(error);
  }
  return sameSelection(storedSelection(actor), plan.next) ? planOk(true as const) : planErr("rejected", detail);
}

export function commitSenseSelection(actor: Actor, plan: SenseSelectionPlan): Promise<PlanResult<true>> {
  if (!actor.isOwner) return Promise.resolve(planErr("permission"));
  return serialized(actor.id, () => applySenseSelection(actor, plan));
}

export async function handleSenseSelectionQuery(data: unknown, context: { user: User }): Promise<PlanResult<true>> {
  if (data === null || typeof data !== "object") return planErr("invalidRequest");
  const { actorUuid, plan } = data as { actorUuid?: unknown; plan?: unknown };
  if (typeof actorUuid !== "string" || !isSenseSelectionPlan(plan)) return planErr("invalidRequest");
  const actor = fromUuidSync<unknown>(actorUuid);
  if (!(actor instanceof Actor)) return planErr("notFound", actorUuid);
  if (!actor.testUserPermission(context.user, "OWNER")) return planErr("permission");
  return commitSenseSelection(actor, plan);
}

// A seam for reproducing concurrency under test (game.dos100.senses.testing),
// not for play: told of each plan this client submits, as it submits it.
let submitObserver: ((plan: SenseSelectionPlan) => void) | null = null;

export function setSubmitObserver(next: ((plan: SenseSelectionPlan) => void) | null): void {
  submitObserver = next;
}

function submitSenseSelection(actor: Actor, plan: SenseSelectionPlan): Promise<PlanResult<true>> {
  submitObserver?.(structuredClone(plan));
  return requestExecution(SENSE_SELECTION_QUERY, { actorUuid: actor.uuid, plan }, () => commitSenseSelection(actor, plan));
}

function isStoredActor(actor: Actor): boolean {
  return (actor as Actor & { isToken?: boolean }).isToken === true || game.actors.get(actor.id) === actor;
}

// Clears the selection this client found lost, if it is still exactly
// what's stored. A refusal means it was replaced meanwhile: nothing to do.
export async function clearStaleSense(actor: Actor, context: OperationEndContext = { inQueue: false }): Promise<boolean> {
  const derivation = (actor as SenseActor).derivation;
  if (!derivation?.collection.staleSense || !actor.isOwner || !isStoredActor(actor)) return false;
  const lost = storedSelection(actor);
  if (lost === null) return false;
  const plan: SenseSelectionPlan = { expected: lost, next: null };
  const result = context.inQueue ? await applySenseSelection(actor, plan) : await submitSenseSelection(actor, plan);
  return result.ok;
}

registerShieldOperationEnd((actor, context) => {
  if (actor.type !== "pc") return;
  return clearStaleSense(actor, context);
});

// Selects one of the Actor's selectable Senses, or none, as decided
// against the selection stored now. Refused when that changed meanwhile
// or the Sense isn't selectable at the executor's turn.
export async function selectSense(actor: Actor, ref: SenseRef | null): Promise<boolean> {
  if (!actor.isOwner) return false;
  const current = storedSelection(actor);
  if (ref === null ? current === null : sameSense(current, ref)) return true;
  if (ref !== null && !isSelectable(actor, ref)) return false;
  const next = ref === null ? null : { itemId: ref.itemId, senseId: ref.senseId, choice: foundry.utils.randomID() };
  return (await submitSenseSelection(actor, { expected: current, next })).ok;
}
