import type { RecipientRef } from "./resolution.js";

// ── Who a chat control acts on (Phase 19.9) ─────────────────────────────
//
// One rule for every application and response control in the chat log:
//
//   1. An explicit binding: a named recipient's button, explicit Self (the
//      acting Actor), or a response card's responder. It is that recipient
//      or nobody; an invalid one is never replaced by someone else.
//   2. The clicking user's controlled tokens. A shared card's recipient
//      list only informs, and targets are never read.
//   3. With none controlled, the user's assigned Character (a GM's too).
//   4. Otherwise nobody.
//
// Controlled tokens are never replaced by the Character, even when none of
// them is eligible. Tokens of one linked Actor count once; unlinked tokens
// are Actors of their own. Pure: sheets/actors/chat-recipients.ts reads
// the canvas and the user.

// `eligible`: this user may change it here (owned, a prepared character).
export type RecipientCandidate = { ref: RecipientRef; eligible: boolean };

export type RecipientRoute = "explicit" | "controlled" | "character" | "none";

export type ResolvedRecipients = {
  route: RecipientRoute;
  recipients: RecipientRef[];
  // Ineligible entries left out: a count only, never who they are.
  omitted: number;
};

// A recipient's identity: its token, or its Actor when it has none.
export const recipientKey = (ref: RecipientRef): string => ref.tokenUuid || (ref.actorUuid ?? "");

export function resolveRecipients(input: { explicit: RecipientCandidate | null; controlled: readonly RecipientCandidate[]; character: RecipientCandidate | null }): ResolvedRecipients {
  const { explicit, controlled, character } = input;
  if (explicit) return of("explicit", [explicit]);
  if (controlled.length) return of("controlled", controlled);
  if (character) return of("character", [character]);
  return { route: "none", recipients: [], omitted: 0 };
}

function of(route: RecipientRoute, candidates: readonly RecipientCandidate[]): ResolvedRecipients {
  const recipients = new Map<string, RecipientRef>();
  let omitted = 0;
  for (const { ref, eligible } of candidates) {
    if (!eligible) omitted++;
    // A linked Actor's second token is the same recipient, not an omission.
    else if (!recipients.has(ref.actorUuid ?? ref.tokenUuid)) recipients.set(ref.actorUuid ?? ref.tokenUuid, ref);
  }
  return { route, recipients: [...recipients.values()], omitted };
}
