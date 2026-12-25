import type { PcSystem } from "../../actors/pc.js";
import type { Dos100Actor } from "../../documents/actor.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import { derivationLabels } from "../../derivation/labels.js";
import {
  type TestMessageMode,
  initialTestMessageMode,
  postInitiativeCard,
  postTestCard,
  speakerIsLive,
} from "../../chat/test-card.js";
import {
  initialDialogState,
  testDialogModel,
} from "../../test-resolution/dialog-model.js";
import type {
  TestActorView,
  TestEntry,
} from "../../test-resolution/selection.js";
import type { ItemCardSpeaker } from "../../chat/item-card.js";
import { isCharacteristicId } from "../../characteristic.js";

// The Foundry side of a Test from the PC sheet: a fresh view of the Actor
// for each step, the entry a sheet control names, and the quick roll.
// Shift + Click and the dialog's Roll resolve through the same model
// (test-resolution/dialog-model.ts) and post through the same card.

const P = "DOS100.test";

// What the Actor offers a Test now, or null before it has prepared.
export function testActorView(actor: Actor): TestActorView | null {
  const derivation = (actor as Dos100Actor).derivation;
  if (actor.type !== "pc" || !derivation) return null;
  const system = actor.system as PcSystem;
  return {
    skills: system.skills,
    educations: system.educations,
    derivation,
    labels: derivationLabels(gameText()),
  };
}

// The entry a sheet control names by its data attributes: a Test kind and
// a stable identifier (a Characteristic id or a record key), never a name.
export function testEntryFrom(dataset: DOMStringMap): TestEntry | null {
  const { testKind: kind, testId: id } = dataset;
  if (!id) return null;
  if (kind === "characteristic")
    return isCharacteristicId(id) ? { kind, id } : null;
  if (kind === "skill" || kind === "education") return { kind, identifier: id };
  return null;
}

export function testEntryKey(entry: TestEntry): string {
  return entry.kind === "characteristic"
    ? `characteristic:${entry.id}`
    : `${entry.kind}:${entry.identifier}`;
}

// Only an owner of the Actor rolls its Tests.
export function canTest(actor: Actor): boolean {
  if (actor.isOwner) return true;
  ui.notifications?.warn(game.i18n.localize(`${P}.warning.permission`));
  return false;
}

export function warnUnavailable(): void {
  ui.notifications?.warn(game.i18n.localize(`${P}.warning.unavailable`));
}

// The Actor or Token the Test was made for was deleted or reassigned.
export function warnGone(): void {
  ui.notifications?.warn(game.i18n.localize(`${P}.warning.gone`));
}

export function warnFailed(error: unknown): void {
  console.error("100DOS | Test failed", error);
  ui.notifications?.error(game.i18n.localize(`${P}.warning.failed`));
}

// Shift + Click: one Test with fresh defaults (Challenging, no modifier,
// Mythic applied where it can be, one Test), under the user's current
// message mode, through the same resolution as the dialog.
export async function quickTest(
  speaker: ItemCardSpeaker,
  entry: TestEntry,
  mode: TestMessageMode = initialTestMessageMode(),
): Promise<ChatMessage | null> {
  if (!speakerIsLive(speaker)) {
    warnGone();
    return null;
  }
  if (!canTest(speaker.actor)) return null;
  const view = testActorView(speaker.actor);
  const state = view ? initialDialogState(view, entry) : null;
  const resolved =
    view && state
      ? testDialogModel(view, entry, state, gameText()).resolved
      : null;
  if (!resolved) {
    warnUnavailable();
    return null;
  }
  try {
    const posted = await postTestCard(resolved, speaker, mode);
    if (posted === "gone") warnGone();
    if (typeof posted === "string" || !posted) return null;
    return posted;
  } catch (error) {
    warnFailed(error);
    return null;
  }
}

// The Dashboard's Initiative control: 1d10 plus the Actor's prepared
// Initiative, posted at once under the user's current message mode.
export async function rollInitiative(
  speaker: ItemCardSpeaker,
): Promise<ChatMessage | null> {
  if (!speakerIsLive(speaker)) {
    warnGone();
    return null;
  }
  if (!canTest(speaker.actor)) return null;
  const { value, contributions } = (speaker.actor.system as PcSystem)
    .initiative;
  if (value === null) {
    warnUnavailable();
    return null;
  }
  try {
    const posted = await postInitiativeCard(
      speaker,
      { value, contributions },
      initialTestMessageMode(),
    );
    if (posted === "gone") warnGone();
    return posted === "gone" ? null : posted;
  } catch (error) {
    warnFailed(error);
    return null;
  }
}
