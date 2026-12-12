import type { PcDerivation } from "./derivation/prepare-pc.js";
import { registerShieldOperationEnd } from "./energy-shield-operations.js";
import { type SenseRef, sameSense } from "./sense.js";

// ── The Actor's selected Sense ──────────────────────────────────────────
//
// The selection is an authored Actor field (system.senses.selected): the
// owned Item id and Sense id of one selectable Sense, or null for
// ordinary vision. Selecting never equips or activates the granting Item.
//
// Preparation treats a selection whose Sense is no longer available (its
// Item deleted, deactivated, unequipped, or the Sense removed or made
// passive) as none, and never writes. The lifecycle clears it: when an
// Item operation on the Actor ends (the same boundary the Energy Shield
// reconciler uses), the client that ran it clears a stale selection, so a
// returning source is never re-selected automatically. Alpha limitation,
// as for shields: a write that bypasses the system's Item operations (a
// raw database edit) leaves the stale selection stored, still read as
// none, until the next operation.

type SenseActor = Actor & { derivation?: PcDerivation };

function storedSelection(actor: Actor): SenseRef | null {
  return ((actor.toObject().system as { senses?: { selected?: SenseRef | null } }).senses?.selected ?? null) as SenseRef | null;
}

function isStoredActor(actor: Actor): boolean {
  return (actor as Actor & { isToken?: boolean }).isToken === true || game.actors.get(actor.id) === actor;
}

// Clears a stale selection, if the stored one is still the stale one.
export async function clearStaleSense(actor: Actor): Promise<boolean> {
  const derivation = (actor as SenseActor).derivation;
  if (!derivation?.collection.staleSense || !actor.isOwner || !isStoredActor(actor)) return false;
  const stale = storedSelection(actor);
  if (stale === null) return false;
  await actor.update({ "system.senses.selected": null });
  return storedSelection(actor) === null;
}

registerShieldOperationEnd((actor) => {
  if (actor.type !== "pc") return;
  void clearStaleSense(actor).catch((error: unknown) => console.error("100DOS | Sense selection cleanup failed", error));
});

// Selects one of the Actor's selectable Senses, or none. Refuses a Sense
// that isn't available now (the choice the user saw is out of date).
export async function selectSense(actor: Actor, ref: SenseRef | null): Promise<boolean> {
  if (!actor.isOwner) return false;
  const selectable = (actor as SenseActor).derivation?.senses.selectable ?? [];
  if (ref !== null && !selectable.some((sense) => sameSense({ itemId: sense.itemId, senseId: sense.id }, ref))) return false;
  if (ref === null ? storedSelection(actor) === null : sameSense(storedSelection(actor), ref)) return true;
  await actor.update({ "system.senses.selected": ref });
  return true;
}
