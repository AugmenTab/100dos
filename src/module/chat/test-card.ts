import { gameText } from "../derivation/foundry-adapter.js";
import type { ResolvedTest, TestSnapshot } from "../test-resolution/resolve.js";
import { testSnapshot } from "../test-resolution/resolve.js";
import type { TestEntry } from "../test-resolution/selection.js";
import { type ItemCardSpeaker, itemCardSpeaker } from "./item-card.js";
import { inertInlineRolls } from "./shareable-description.js";
import { testCardView } from "./test-card-view.js";

// Posting a Test (Phase 19.2): evaluate one native 1d100 Roll per Test,
// in order, then write one ChatMessage carrying all of them and a card
// rendered once from the snapshot. The evaluated Rolls are the results:
// nothing is rolled again to display them. Nothing about the Actor or
// its Items is written.

export const TEST_CARD_TEMPLATE = "systems/100dos/templates/chat/test-card.hbs";

// The message visibility modes a Test offers (keys of
// CONFIG.ChatMessage.modes), applied by core in ChatMessage#_preCreate.
export const TEST_MESSAGE_MODES = ["public", "gm", "blind", "self"] as const;
export type TestMessageMode = (typeof TEST_MESSAGE_MODES)[number];

export function isTestMessageMode(value: unknown): value is TestMessageMode {
  return TEST_MESSAGE_MODES.includes(value as TestMessageMode);
}

// The user's current message mode as a Test's initial visibility. In
// Character, which a Test has no use for, reads as Public.
export function initialTestMessageMode(): TestMessageMode {
  const mode = game.settings.get("core", "messageMode");
  return isTestMessageMode(mode) ? mode : "public";
}

// One independent native Roll per Test, evaluated in order.
export async function evaluateTestRolls(count: number): Promise<Roll[]> {
  const rolls: Roll[] = [];
  for (let i = 0; i < count; i++)
    rolls.push(await new Roll("1d100").evaluate());
  return rolls;
}

function rawResult(roll: Roll): number {
  const total = roll.total;
  if (
    typeof total !== "number" ||
    !Number.isInteger(total) ||
    total < 1 ||
    total > 100
  )
    throw new Error(`Unexpected 1d100 result: ${String(total)}`);
  return total;
}

/** The card's content, rendered once from the snapshot, with any `[[`
 * in authored text made inert. */
export async function testCardContent(snapshot: TestSnapshot): Promise<string> {
  const html = await foundry.applications.handlebars.renderTemplate(
    TEST_CARD_TEMPLATE,
    testCardView(snapshot, gameText()),
  );
  return inertInlineRolls(html);
}

// The message flag: provenance only. The results live in the native Rolls
// and the rendered card, which core withholds from a viewer who may not
// see them; the flag carries none.
export type TestCardFlag = {
  version: 1;
  actorUuid: string;
  entry: TestEntry;
  count: number;
};

/**
 * Rolls `resolved` and posts its card as `speaker`, under `mode`. One
 * message, with every evaluated Roll in order, or nothing: an error
 * before the message is created leaves no partial card.
 */
export async function postTestCard(
  resolved: ResolvedTest,
  speaker: ItemCardSpeaker,
  mode: TestMessageMode,
): Promise<ChatMessage | null> {
  const rolls = await evaluateTestRolls(resolved.sequence.targets.length);
  const snapshot = testSnapshot(resolved, rolls.map(rawResult));
  const content = await testCardContent(snapshot);
  const flag: TestCardFlag = {
    version: 1,
    actorUuid: speaker.actor.uuid,
    entry: snapshot.entry,
    count: snapshot.results.length,
  };
  const message = await ChatMessage.implementation.create(
    {
      author: game.user?.id,
      speaker: itemCardSpeaker(speaker),
      content,
      rolls,
      flags: { [game.system.id]: { testCard: flag } },
    },
    { messageMode: mode, chatBubble: false },
  );
  return message ?? null;
}
