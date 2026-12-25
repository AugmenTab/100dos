import { stored } from "../../embedded-commit.js";
import type { SupercombineEvent } from "../../embedded-objects.js";
import { type RecipientRef, type ResolutionSnapshot, openSupercombine } from "../../execution/resolution.js";
import { liveRecipient } from "./defender.js";

// ── Who a Supercombine of an Attack fired at nobody struck ──────────────
//
// The card names no recipient for those Tests, so they are found by what
// was recorded on them: a detonation naming this execution and one of its
// open Tests. Only whom this viewer may be told of: a player never learns
// of a hidden token, nor of a token-less Actor they have no view of.

type Token = { uuid: string; name: string | null; hidden: boolean; actorLink: boolean; actorId: string | null; actor: Actor | null; _source: { delta?: { system?: { embedded?: { events?: Record<string, SupercombineEvent> } } } | null } };

export function openRecipients(snapshot: ResolutionSnapshot): RecipientRef[] {
  if (!snapshot.tests.some((t) => t.open)) return [];
  const gm = !!game.user?.isGM;
  const named = new Set(snapshot.recipients.flatMap((r) => liveRecipient(r)?.actor.uuid ?? []));
  const tokens = Array.from(game.scenes ?? []).flatMap((scene) => Array.from(scene.tokens as unknown as Iterable<Token>));
  const out: RecipientRef[] = [];
  for (const actor of game.actors) {
    if (actor.type !== "pc" || named.has(actor.uuid) || !openSupercombine(snapshot, stored(actor).events)) continue;
    const placed = tokens.filter((t) => t.actorLink && t.actorId === actor.id);
    if (!gm && (placed.length ? placed.some((t) => t.hidden) : !game.user || !actor.testUserPermission(game.user as unknown as User, "LIMITED"))) continue;
    out.push({ tokenUuid: placed[0]?.uuid ?? "", actorUuid: actor.uuid, name: placed[0]?.name ?? actor.name ?? "" });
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
