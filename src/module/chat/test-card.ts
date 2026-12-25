import { gameText } from "../derivation/foundry-adapter.js";
import type { ResolvedTest, TestSnapshot } from "../test-resolution/resolve.js";
import { testSnapshot } from "../test-resolution/resolve.js";
import type { TestEntry } from "../test-resolution/selection.js";
import { type ItemCardSpeaker, itemCardSpeaker } from "./item-card.js";
import { inertInlineRolls } from "./shareable-description.js";
import { type TestCardView, initiativeCardView, testCardView } from "./test-card-view.js";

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
  return cardContent(testCardView(snapshot, gameText()));
}

async function cardContent(view: TestCardView): Promise<string> {
  const html = await foundry.applications.handlebars.renderTemplate(
    TEST_CARD_TEMPLATE,
    view,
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
 * Whether the speaker is still what the Test was opened for: a sidebar
 * Actor still in the world (never a Token's synthetic Actor standing in
 * for it), or a Token still placed in a Scene, still representing the same
 * Actor, whose base Actor still exists. A deleted or reassigned source
 * rolls nothing; nothing falls back to another Actor.
 */
export function speakerIsLive({ actor, token }: ItemCardSpeaker): boolean {
  if (!token) {
    const isToken = (actor as Actor & { isToken?: boolean }).isToken === true;
    return !isToken && game.actors.get(actor.id) === actor;
  }
  if (
    token.actor !== actor ||
    !token.actorId ||
    !game.actors.get(token.actorId)
  )
    return false;
  for (const scene of game.scenes ?? []) {
    for (const placed of scene.tokens) if (placed === token) return true;
  }
  return false;
}

export type PostTestOptions = {
  // Checked before the dice and again before the message: false rolls or
  // posts nothing (the caller cancelled, say).
  proceed?: () => boolean;
  // Called once the message is being created: from then on it will post.
  onCommit?: () => void;
};

/** Why postTestCard posted nothing: the source is gone, or the caller's
 * `proceed` said stop. */
export type PostTestRefusal = "gone" | "stopped";

/**
 * Rolls `resolved` and posts its card as `speaker`, under `mode`. One
 * message, with every evaluated Roll in order, or nothing: an error
 * before the message is created leaves no partial card. Before rolling
 * and again before writing, the speaker must still be live and `proceed`
 * must allow it; otherwise nothing is posted and the refusal is returned.
 */
export async function postTestCard(
  resolved: ResolvedTest,
  speaker: ItemCardSpeaker,
  mode: TestMessageMode,
  options: PostTestOptions = {},
): Promise<ChatMessage | PostTestRefusal | null> {
  const refusal = (): PostTestRefusal | null =>
    !speakerIsLive(speaker)
      ? "gone"
      : options.proceed && !options.proceed()
        ? "stopped"
        : null;
  const before = refusal();
  if (before) return before;
  const rolls = await evaluateTestRolls(resolved.sequence.targets.length);
  const snapshot = testSnapshot(resolved, rolls.map(rawResult));
  const content = await testCardContent(snapshot);
  const flag: TestCardFlag = {
    version: 1,
    actorUuid: speaker.actor.uuid,
    entry: snapshot.entry,
    count: snapshot.results.length,
  };
  const after = refusal();
  if (after) return after;
  options.onCommit?.();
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

/**
 * Rolls Initiative for `speaker` and posts it in the Test card: one native
 * 1d10 plus the prepared modifier, under `mode`. It goes to chat alone:
 * nothing is written to an Actor or the Combat Tracker. "gone" when the
 * source no longer exists, before or after the die.
 */
export async function postInitiativeCard(
  speaker: ItemCardSpeaker,
  initiative: { value: number; contributions: readonly { label: string; value: number }[] },
  mode: TestMessageMode,
): Promise<ChatMessage | "gone" | null> {
  if (!speakerIsLive(speaker)) return "gone";
  const roll = await new Roll("1d10 + @initiative", {
    initiative: initiative.value,
  }).evaluate();
  const die = roll.dice[0]?.results[0]?.result;
  if (die === undefined || roll.total !== die + initiative.value)
    throw new Error(`Unexpected Initiative result: ${String(roll.total)}`);
  const content = await cardContent(
    initiativeCardView(die, initiative, gameText()),
  );
  if (!speakerIsLive(speaker)) return "gone";
  const message = await ChatMessage.implementation.create(
    {
      author: game.user?.id,
      speaker: itemCardSpeaker(speaker),
      content,
      rolls: [roll],
      flags: {
        [game.system.id]: {
          initiativeCard: { version: 1, actorUuid: speaker.actor.uuid },
        },
      },
    },
    { messageMode: mode, chatBubble: false },
  );
  return message ?? null;
}
