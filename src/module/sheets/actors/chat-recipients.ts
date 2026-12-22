import { type RecipientCandidate, type ResolvedRecipients, resolveRecipients } from "../../execution/recipients.js";
import type { RecipientRef, ResolutionSnapshot } from "../../execution/resolution.js";
import { defenderState, liveRecipient } from "./defender.js";

// ── A chat control's recipients, read when it is clicked (Phase 19.9) ───
//
// The Foundry side of execution/recipients.ts: the clicking user's
// controlled tokens and assigned Character as they are now. The caller
// keeps the result for as long as its form is open, so a later canvas
// selection never redirects it, and checks each again before writing.

type ControlledToken = { document: { uuid: string; name?: string | null }; name?: string | null; actor: Actor | null };

const env = globalThis as unknown as {
  canvas?: { tokens?: { controlled?: ControlledToken[] } };
  game: { user?: { character?: Actor | null } };
};

// Whether this user may change this recipient now: still who was recorded,
// owned (every Actor is, for a GM), and a prepared character.
export function eligibleRecipient(ref: RecipientRef): Actor | null {
  const actor = liveRecipient(ref)?.actor ?? null;
  return actor?.isOwner && defenderState(actor) ? actor : null;
}

const candidate = (ref: RecipientRef): RecipientCandidate => ({ ref, eligible: eligibleRecipient(ref) !== null });

// An explicit Self's recipient: the acting Actor itself, with or without a
// token (a synthetic one through its own).
export const selfRecipient = (snapshot: ResolutionSnapshot): RecipientRef => ({ tokenUuid: "", actorUuid: snapshot.source.actorUuid, name: snapshot.shooter?.name ?? snapshot.source.itemName });

export function chatRecipients(explicit: RecipientRef | null): ResolvedRecipients {
  const character = env.game.user?.character ?? null;
  return resolveRecipients({
    explicit: explicit ? candidate(explicit) : null,
    controlled: (env.canvas?.tokens?.controlled ?? []).map((t) => candidate({ tokenUuid: t.document.uuid, actorUuid: t.actor?.uuid ?? null, name: t.document.name ?? t.actor?.name ?? "" })),
    character: character ? candidate({ tokenUuid: "", actorUuid: character.uuid, name: character.name ?? "" }) : null,
  });
}
