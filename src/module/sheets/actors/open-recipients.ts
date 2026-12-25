import { stored } from "../../embedded-commit.js";
import type { SupercombineEvent } from "../../embedded-objects.js";
import { type RecipientRef, type ResolutionSnapshot, openSupercombine, struckToken } from "../../execution/resolution.js";
import { liveRecipient } from "./defender.js";

// ── Who a Supercombine of an Attack fired at nobody struck ──────────────
//
// The card names no recipient for those Tests, so they are found by what
// was recorded on them: a detonation naming this execution and one of its
// open Tests. Only whom this viewer may be told of: a player never learns
// of a hidden token, nor of a token-less Actor they have no view of. A
// linked Actor goes by the token recorded as struck; with that token gone
// or never recorded, by its own name, or "Unknown" to a player who can't
// see the Actor.

type Token = { uuid: string; name: string | null; hidden: boolean; actorLink: boolean; actorId: string | null; actor: Actor | null; _source: { delta?: { system?: { embedded?: { events?: Record<string, SupercombineEvent> } } } | null } };

export function openRecipients(snapshot: ResolutionSnapshot): RecipientRef[] {
  if (!snapshot.tests.some((t) => t.open)) return [];
  const gm = !!game.user?.isGM;
  const named = new Set(snapshot.recipients.flatMap((r) => liveRecipient(r)?.actor.uuid ?? []));
  const tokens = Array.from(game.scenes ?? []).flatMap((scene) => Array.from(scene.tokens as unknown as Iterable<Token>));
  const out: RecipientRef[] = [];
  for (const actor of game.actors) {
    if (actor.type !== "pc" || named.has(actor.uuid) || !openSupercombine(snapshot, stored(actor).events)) continue;
    const known = gm || (!!game.user && actor.testUserPermission(game.user as unknown as User, "LIMITED"));
    const placed = tokens.filter((t) => t.actorLink && t.actorId === actor.id);
    if (!gm && (placed.length ? placed.some((t) => t.hidden) : !known)) continue;
    const token = struckToken(snapshot, stored(actor).events, placed);
    out.push({ tokenUuid: token?.uuid ?? "", actorUuid: actor.uuid, name: token?.name ?? (known ? actor.name : null) ?? game.i18n.localize("DOS100.damage.unknownRecipient") });
  }
  // An unlinked token's own record is in its delta: read there, so no other
  // token's Actor is built just to look.
  for (const token of tokens) {
    const events = token.actorLink ? undefined : token._source.delta?.system?.embedded?.events;
    if (!events || (token.hidden && !gm) || !openSupercombine(snapshot, events)) continue;
    const actor = token.actor;
    if (actor && !named.has(actor.uuid)) out.push({ tokenUuid: token.uuid, actorUuid: actor.uuid, name: token.name ?? actor.name ?? "" });
  }
  return out;
}
