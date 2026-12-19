import { type ItemCardSource, itemCardFlag } from "./item-card-source.js";
import {
  inertInlineRolls,
  shareableDescription,
} from "./shareable-description.js";

// Posting an Item description card (Phase 19.1): the Foundry side of
// item-card-source.ts and shareable-description.ts. It reads the source
// once and writes one ChatMessage; nothing about the Actor or its Items
// changes, and nothing is rolled or executed.

export const ITEM_CARD_TEMPLATE = "systems/100dos/templates/chat/item-card.hbs";

/** Who is speaking: the sheet's Actor, and the Token whose synthetic
 * Actor it is (null for a sidebar Actor). */
export type ItemCardSpeaker = {
  actor: Actor;
  token: foundry.documents.TokenDocument | null;
};

/** The speaker is the initiating sheet's Actor or Token, never the
 * canvas's controlled Token: core's getSpeaker infers one only when given
 * neither. Given a linked Actor, core picks one of that Actor's own active
 * Tokens (a controlled one first), or the Actor itself. */
export function itemCardSpeaker({
  actor,
  token,
}: ItemCardSpeaker): ChatSpeakerData {
  return ChatMessage.implementation.getSpeaker(token ? { token } : { actor });
}

/** The user's current message visibility (Public, In Character, GM,
 * Blind, Self), applied by core on creation (ChatMessage#_preCreate). */
export function currentMessageMode(): string {
  return game.settings.get("core", "messageMode") as string;
}

// A relative link in an Item's description resolves against that Item.
function relativeResolver(
  relativeTo: object | null,
): (relative: string) => string | null {
  return (relative) => {
    if (!relativeTo) return null;
    try {
      return (
        foundry.utils.parseUuid(relative, { relative: relativeTo })?.uuid ??
        null
      );
    } catch {
      return null;
    }
  };
}

/** The card's content: the shared template, rendered once from the
 * snapshot, with every inline roll made inert (the Item's name included).
 * Null when the description has nothing to share. */
export async function itemCardContent(
  source: ItemCardSource,
  typeLabel: string,
  relativeTo: object | null = null,
): Promise<string | null> {
  const description = shareableDescription(
    source.description,
    relativeResolver(relativeTo),
  );
  if (description === null) return null;
  const html = await foundry.applications.handlebars.renderTemplate(
    ITEM_CARD_TEMPLATE,
    { name: source.name, typeLabel, img: source.img, description },
  );
  return inertInlineRolls(html);
}

/**
 * Posts one message presenting `source` as it is now: its name, type,
 * image and shareable description are a snapshot in the content, so
 * editing or deleting the source later never changes it. With nothing to
 * share, warns the user and posts nothing.
 */
export async function postItemCard(
  source: ItemCardSource,
  speaker: ItemCardSpeaker,
  relativeTo: object | null = null,
): Promise<ChatMessage | null> {
  const typeLabel = game.i18n.localize(source.typeLabelKey);
  const content = await itemCardContent(source, typeLabel, relativeTo);
  if (content === null) {
    ui.notifications?.warn(
      game.i18n.format("DOS100.chat.itemCard.empty", { name: source.name }),
    );
    return null;
  }
  const message = await ChatMessage.implementation.create(
    {
      author: game.user?.id,
      speaker: itemCardSpeaker(speaker),
      content,
      flags: {
        [game.system.id]: {
          itemCard: itemCardFlag(source, typeLabel, speaker.actor.uuid),
        },
      },
    },
    // In Character would otherwise also show the card as a speech bubble.
    { messageMode: currentMessageMode(), chatBubble: false },
  );
  return message ?? null;
}
