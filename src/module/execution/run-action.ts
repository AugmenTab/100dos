import type { ItemCardSpeaker } from "../chat/item-card.js";
import { itemCardSpeaker } from "../chat/item-card.js";
import { type ActionCardMeta, type ActionCardView, type DeliveryLine, type ResourceLine } from "../chat/action-card-view.js";
import { inertInlineRolls } from "../chat/shareable-description.js";
import { type TestMessageMode, speakerIsLive } from "../chat/test-card.js";
import { DELIVERY_TRIGGERS, dealsPayload, effectiveEvasion, effectiveOnFailure, effectiveResponses } from "../items/action-authoring.js";
import type { RecipientRef, ResolutionInput, ResolutionSnapshot } from "./resolution.js";
import type { Dos100Actor } from "../documents/actor.js";
import type { EffectData } from "../items/effect.js";
import type { MagazineData } from "../items/magazine.js";
import { consumeRounds, isDiscreteStorage, pruneSnapshots } from "../items/storage.js";
import type { Dice } from "./attack-execution.js";
import type { Application, DeliverySource, PendingDelivery } from "./deliveries.js";
import { overrideDuration, reapplication } from "./effect-application.js";
import { type SpendLedger, alreadyApplied, applicationKey, ledgerOf, markApplied, nextLedger, paidAt, spendCheck, spendHolds } from "./pending-use.js";
import { type ChargeSpec, type PoolState, chargesSpent, spendFrom } from "./spending.js";
import type { UseSource } from "./use-context.js";
import { chargeCosts, poolStates } from "./use-context.js";

type TokenDocument = foundry.documents.TokenDocument;

// ── The Foundry side of an Action use (Phase 19.5) ──────────────────────
//
// Native Rolls for the dice, the resource writes, Effect application and
// the one chat message. Everything is decided first and written after,
// so a refused or failed use writes nothing; the dice are rolled once.

export const ACTION_CARD_TEMPLATE = "systems/100dos/templates/chat/action-card.hbs";

const P = "DOS100.actionCard";

// Dice as native Rolls, kept in order for the message.
export function nativeDice(): Dice & { rolls: Roll[] } {
  const rolls: Roll[] = [];
  const evaluate = async (formula: string) => {
    const roll = await new Roll(formula).evaluate();
    rolls.push(roll);
    return roll;
  };
  return {
    rolls,
    d100: async () => {
      const total = (await evaluate("1d100")).total;
      if (typeof total !== "number" || total < 1 || total > 100) throw new Error(`Unexpected 1d100 result: ${String(total)}`);
      return total;
    },
    damage: async (count, faces) => {
      const roll = await evaluate(`${count}d${faces}`);
      const term = (roll as unknown as { dice: { results: { result: number }[] }[] }).dice[0];
      return term ? term.results.map((r) => r.result) : [];
    },
  };
}

// ── Resources ───────────────────────────────────────────────────────────

// Each write with the fields' values the roll found (`before`, same keys),
// so it is written only over that state: once, never over a change made
// since, and never again on a replay.
export type Spend = {
  item: Record<string, unknown>;
  itemBefore: Record<string, unknown>;
  magazine: { id: string; update: Record<string, unknown>; before: Record<string, unknown> } | null;
  lines: ResourceLine[];
};

// The stored fields of a document, as plain data.
const stored = (doc: object, keys: readonly string[]): Record<string, unknown> => {
  const source = (doc as { _source?: object })._source ?? doc;
  return Object.fromEntries(keys.map((k) => [k, foundry.utils.deepClone(foundry.utils.getProperty(source, k))]));
};

const poolLine = (label: string, pool: PoolState, amount: number, rule: string): ResourceLine | null => {
  const change = spendFrom(pool, amount);
  if (pool.kind === "unlimited") return null;
  const text = change ? `${change.before} → ${change.after}` : game.i18n.format(`${P}.unchanged`, { value: String(pool.value) });
  return { label, text, tip: `<div class="dos100-tooltip"><div class="dos100-tooltip-header"><span class="dos100-tooltip-header-label">${rule}</span></div></div>` };
};

// The resources a use draws on, as they were when it was validated: taken
// before the first die, so a spend is computed and written over what the
// roll was allowed against, never over what another use (or a reload) left
// while the dice were rolling. A change since enters the spend's conflict.
export type SpendBasis = {
  consume: boolean;
  costs: { item: ChargeSpec; action: ChargeSpec };
  actionId: string;
  pools: { item: PoolState; action: PoolState };
  item: { name: string; stacking: { type: string; quantity: number } | null; stored: Record<string, unknown> };
  magazine: { id: string; label: string; storage: MagazineData["storage"]; stored: Record<string, unknown> } | null;
};

const itemSpendKeys = (actionId: string) => ["system.stacking.quantity", "system.actions.uses.value", `system.actions.items.${actionId}.uses.value`, "system.carried", "system.equipped"];

export function spendBasis(source: UseSource): SpendBasis {
  const system = source.item.system as { stacking?: { type: string; quantity: number }; ammunition?: { type: string; magazineId?: string | null } };
  const ammunition = system.ammunition;
  const magazineId = ammunition && ammunition.type !== "none" ? (ammunition.magazineId ?? null) : null;
  const mag = magazineId ? source.actor.items.get(magazineId) : undefined;
  return {
    consume: effectiveOnFailure(source.action).consume,
    costs: chargeCosts(source),
    actionId: source.actionId,
    pools: poolStates(source),
    item: { name: source.item.name ?? "", stacking: system.stacking ? { ...system.stacking } : null, stored: stored(source.item, itemSpendKeys(source.actionId)) },
    magazine: mag && mag.type === "magazine"
      ? {
          id: mag.id!,
          label: (mag.system as { nickname?: string }).nickname || mag.name || "",
          storage: foundry.utils.deepClone((mag.system as MagazineData).storage),
          stored: stored(mag, ["system.storage", "system.storage.value"]),
        }
      : null,
  };
}

const pick = (from: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, from[k]]));

// How many objects a throw takes from its stack: the one thrown, which is
// among those its Item cost names when that is paid in objects.
const objectsThrown = (pool: PoolState, itemCost: number): number => (pool.kind === "quantity" ? Math.max(1, itemCost) : 1);

// The same for a throw not yet rolled, taking its Tests to succeed.
export function objectsToThrow(source: UseSource, tests: number): number {
  return objectsThrown(poolStates(source).item, chargesSpent(chargeCosts(source).item, { tests, succeeded: tests }, effectiveOnFailure(source.action).consume));
}

// The writes for what was performed: charges (per use or per Test under
// the failure policy), rounds fired, and a thrown object's release, from
// the basis the use was validated against.
export function spendFor(basis: SpendBasis, performed: { tests: number; succeeded: number }, fired: number, released: boolean): Spend {
  const { consume, pools, costs } = basis;
  const itemCost = chargesSpent(costs.item, performed, consume);
  const actionCost = chargesSpent(costs.action, performed, consume);
  const item: Record<string, unknown> = {};
  const lines: ResourceLine[] = [];
  const rule = game.i18n.localize(`${P}.${consume ? "spendAlways" : "spendOnSuccess"}`);
  if (itemCost > 0 && pools.item.kind !== "unlimited") {
    const after = Math.max(0, pools.item.value - itemCost);
    item[pools.item.kind === "quantity" ? "system.stacking.quantity" : "system.actions.uses.value"] = after;
  }
  // Charges that are the stack's own objects are listed with the release.
  const thrownStack = released && basis.item.stacking?.type === "stack";
  const itemLine = thrownStack && pools.item.kind === "quantity" ? null : poolLine(game.i18n.localize(`${P}.itemCharges`), pools.item, itemCost, rule);
  if (itemLine && costs.item.amount > 0) lines.push(itemLine);
  if (actionCost > 0 && pools.action.kind !== "unlimited") item[`system.actions.items.${basis.actionId}.uses.value`] = Math.max(0, pools.action.value - actionCost);
  const actionLine = poolLine(game.i18n.localize(`${P}.actionCharges`), pools.action, actionCost, rule);
  if (actionLine && costs.action.amount > 0) lines.push(actionLine);

  let magazine: Spend["magazine"] = null;
  const mag = basis.magazine;
  if (fired > 0 && mag) {
    const storage = mag.storage;
    if (isDiscreteStorage(storage)) {
      const before = storage.sequence.reduce((sum, run) => sum + run.quantity, 0);
      const next = pruneSnapshots(consumeRounds(storage, fired));
      magazine = { id: mag.id, update: { "system.storage": next }, before: pick(mag.stored, ["system.storage"]) };
      lines.push({ label: mag.label, text: `${before} → ${before - Math.min(fired, before)}`, tip: null });
    } else {
      const before = storage.value;
      magazine = { id: mag.id, update: { "system.storage.value": Math.max(0, before - fired) }, before: pick(mag.stored, ["system.storage.value"]) };
      lines.push({ label: mag.label, text: `${before} → ${Math.max(0, before - fired)}`, tip: null });
    }
  }
  if (released) {
    const stacking = basis.item.stacking;
    if (stacking?.type === "stack") {
      const after = Math.max(0, stacking.quantity - objectsThrown(pools.item, itemCost));
      item["system.stacking.quantity"] = after;
      lines.push({ label: basis.item.name, text: `${stacking.quantity} → ${after}`, tip: null });
    } else {
      // An individual object leaves carried inventory, keeping its identity.
      item["system.carried"] = false;
      item["system.equipped"] = false;
      lines.push({ label: basis.item.name, text: game.i18n.localize(`${P}.released`), tip: null });
    }
  }
  return { item, itemBefore: pick(basis.item.stored, Object.keys(item)), magazine, lines };
}

// Whether a thrown object can be released now.
export function releasable(source: UseSource): boolean {
  const system = source.item.system as { stacking?: { type: string; quantity: number }; carried?: boolean };
  if (system.stacking?.type === "stack") {
    if (system.stacking.quantity < 1) return false;
    // A Gear stack is thrown wherever it is kept; a Weapon only from hand.
    if (source.item.type !== "weapon") return true;
  }
  return system.carried !== false;
}

// The Item's own spend (charges, release) and the Magazine's rounds, as
// separate writes: a retry after one succeeded redoes only the other. Each
// is written only over the state the roll found, with the resource's spend
// ledger (pending-use.ts) naming this execution in the same update. A
// replay finds its name and writes nothing; one changed since (another
// use, a reload) is never overwritten: "conflict", which stops
// publication until it is retried or adjusted by hand. A refused update,
// or one whose ledger didn't persist, is a failure, never paid.
export type SpendWrite = { state: "written"; rev: number | null } | "conflict";

type Writable = { uuid?: string; update(data: object): Promise<unknown> } & object;

const ledgerPath = () => `flags.${game.system.id}.spend`;

const liveLedger = (doc: object): SpendLedger => ledgerOf(foundry.utils.getProperty((doc as { _source?: object })._source ?? doc, ledgerPath()));

// One write at a time per document in this client: two uses here never
// read the same state.
const writing = new Map<string, Promise<unknown>>();

export async function serially<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prior = writing.get(key) ?? Promise.resolve();
  const next = prior.catch(() => undefined).then(fn);
  writing.set(key, next);
  try {
    return await next;
  } finally {
    if (writing.get(key) === next) writing.delete(key);
  }
}

export async function writeOver(doc: Writable, update: Record<string, unknown>, before: Record<string, unknown>, execution: string): Promise<SpendWrite> {
  if (Object.keys(update).length === 0) return { state: "written", rev: null };
  return serially(doc.uuid ?? "", async () => {
    const ledger = liveLedger(doc);
    const check = spendCheck(stored(doc, Object.keys(before)), before, ledger, execution);
    if (check === "paid") return { state: "written", rev: paidAt(ledger, execution) };
    if (check === "conflict") return "conflict";
    const next = nextLedger(ledger, execution);
    const result = await doc.update({ ...update, [ledgerPath()]: next });
    if (!result) throw new Error("The spend was refused");
    const rev = paidAt(liveLedger(doc), execution);
    if (rev === null) throw new Error("The spend wasn't kept");
    return { state: "written", rev };
  });
}

export async function writeItemSpend(source: UseSource, spend: Spend, execution: string): Promise<SpendWrite> {
  return writeOver(source.item, spend.item, spend.itemBefore, execution);
}

// The Magazine that was fired from, by identity.
export const spentMagazine = (source: UseSource, spend: Spend): Item | null => (spend.magazine ? (source.actor.items.get(spend.magazine.id) ?? null) : null);

export async function writeMagazineSpend(source: UseSource, spend: Spend, execution: string): Promise<SpendWrite> {
  if (!spend.magazine) return { state: "written", rev: null };
  const magazine = spentMagazine(source, spend);
  // Gone: nothing to spend from, a conflict.
  if (!magazine) return "conflict";
  return writeOver(magazine, spend.magazine.update, spend.magazine.before, execution);
}

// Whether a written spend still holds: a use on another client that read
// the same state and wrote after it took its place.
export function spendStillHolds(doc: object | null, execution: string, write: unknown): boolean {
  const w = write as SpendWrite | undefined;
  if (!w || w === "conflict" || w.rev === null) return true;
  if (!doc) return false;
  return spendHolds(liveLedger(doc), execution, w.rev);
}

// ── Delivered Effects ───────────────────────────────────────────────────

// A target token's recipient, resolved by the caller from the token the
// use recorded (on its own Scene, wherever the canvas is now): its Actor,
// or "gone" when that token or its Actor is no longer what was recorded.
export type TargetRecipient = { actor: Actor; name: string } | "gone";

type Recipient = { actor: Actor; name: string } | "gone" | null;

// Who delivers: the Action's identity (its Item's UUID and the Action id,
// which key every Effect it delivers) and its user, found live or "gone".
// A use has its source in hand; a later confirmed event (19.7–19.8) only
// the snapshot's identity, and the user's Actor if it still exists.
export type DeliveryIdentity = { itemUuid: string; actionId: string; userUuid: string; user: { actor: Actor; name: string } | "gone" };

function recipientFor(identity: DeliveryIdentity, recipient: Application["recipient"], target: (tokenId: string) => TargetRecipient): Recipient {
  if (recipient === "user") return identity.user;
  if (recipient === null) return null;
  return target(recipient);
}

function triggerText(delivery: DeliverySource): string {
  return game.i18n.localize(DELIVERY_TRIGGERS[delivery.trigger]);
}

// Applies what is known now; reports the rest. A failure is shown, never
// reported as applied.
export async function applyDeliveries(
  source: UseSource,
  applications: readonly Application[],
  pending: readonly PendingDelivery[],
  speakerToken: TokenDocument | null,
  target: (tokenId: string) => TargetRecipient,
  execution: string,
): Promise<DeliveryLine[]> {
  const identity: DeliveryIdentity = { itemUuid: source.item.uuid, actionId: source.actionId, userUuid: source.actor.uuid, user: { actor: source.actor, name: speakerToken?.name ?? source.actor.name ?? "" } };
  const lines = await deliverEffects(identity, applications, target, execution);
  for (const { delivery, reason } of pending) {
    lines.push({ name: delivery.effect.name, detail: triggerText(delivery), state: "pending", stateLabel: game.i18n.localize(`${P}.pendingReason.${reason}`), definition: JSON.stringify([delivery.effect.uuid, delivery.recipient, delivery.duration]) });
  }
  return lines;
}

// Each application once per execution and event: created, or extended or
// replaced by the Effect's own reapplication rule; a repeat of one already
// written is reported applied and writes nothing.
export async function deliverEffects(
  identity: DeliveryIdentity,
  applications: readonly Application[],
  target: (tokenId: string) => TargetRecipient,
  execution: string,
): Promise<DeliveryLine[]> {
  const lines: DeliveryLine[] = [];
  const state = (key: DeliveryLine["state"]) => game.i18n.localize(`${P}.${key}`);
  for (const application of applications) {
    const { delivery } = application;
    const recipient = recipientFor(identity, application.recipient, target);
    const to = application.recipient;
    if (recipient === "gone") {
      // Never someone else with the same token id: said, and left manual.
      lines.push({ name: delivery.effect.name, detail: `${triggerText(delivery)} · ${game.i18n.localize(`${P}.recipientGone`)}`, state: "manual", stateLabel: state("manual"), recipient: to });
      continue;
    }
    const detail = `${triggerText(delivery)}${recipient ? ` · ${recipient.name}` : ""}`;
    if (!recipient) {
      lines.push({ name: delivery.effect.name, detail, state: "manual", stateLabel: state("manual"), recipient: to });
      continue;
    }
    if (!recipient.actor.isOwner) {
      lines.push({ name: delivery.effect.name, detail, state: "failed", stateLabel: state("failed"), recipient: to });
      continue;
    }
    try {
      const effect = (await fromUuid(delivery.effect.uuid)) as Item | null;
      if (!effect || effect.type !== "effect") throw new Error(`Effect ${delivery.effect.uuid} not found`);
      const data = effect.system as EffectData;
      const duration = overrideDuration(data.duration, delivery.duration);
      const key = `${identity.itemUuid}.${identity.actionId}.${delivery.id}`;
      const effectUuid = delivery.effect.uuid;
      const sys = game.system.id;
      type Delivered = { key?: string; effectUuid?: string; applied?: unknown };
      const marked = (i: Item) => i.getFlag(sys, "delivered") as Delivered | undefined;
      // The same Effect, whoever and whatever delivered it: its stacking
      // rule is its own, so a second Tracer's Traced replaces the first.
      // A delivery row can come to name another Effect, so its key speaks
      // only for a record older than the Effect's own identity.
      const same = recipient.actor.items.filter((i) => marked(i)?.effectUuid === effectUuid);
      const older = recipient.actor.items.filter((i) => !marked(i)?.effectUuid && marked(i)?.key === key);
      const ours = [...same, ...older];
      // Written already by this execution (an attempt whose record wasn't
      // saved): applied, never created or extended twice.
      const applied = applicationKey(application);
      if (ours.some((i) => alreadyApplied(marked(i)?.applied, execution, applied))) {
        lines.push({ name: delivery.effect.name, detail, state: "applied", stateLabel: state("applied"), recipient: to });
        continue;
      }
      const existing = ours[0];
      const plan = reapplication(existing ? (existing.system as EffectData).duration : null, duration, data.stackingRule, (recipient.actor as Dos100Actor).derivation?.characteristics.scope);
      const flag = { key, effectUuid, actionId: identity.actionId, sourceUuid: identity.itemUuid, deliveryId: delivery.id, anchor: delivery.duration.anchor, user: identity.userUuid, applied: markApplied(null, execution, applied) };
      if (plan.type === "create" || !existing) {
        const created = effect.toObject() as Record<string, unknown> & { system: Record<string, unknown>; flags?: Record<string, Record<string, unknown>> };
        delete (created as { _id?: string })._id;
        // Delivered by play: temporary, deleted when it ends.
        created.system = { ...created.system, active: true, duration, deleteOnExpire: true };
        created.flags = { ...(created.flags ?? {}), [sys]: { ...(created.flags?.[sys] ?? {}), delivered: flag } };
        // A creation refused (by a hook or the server) applied nothing.
        const made = await recipient.actor.createEmbeddedDocuments("Item", [created]);
        if (!Array.isArray(made) || made.length === 0) throw new Error("The Effect wasn't created");
      } else {
        const updated = await existing.update({
          "system.active": true,
          "system.duration": plan.duration,
          "system.deleteOnExpire": true,
          // Whose it is now, with every application that wrote it.
          [`flags.${sys}.delivered`]: { ...flag, applied: markApplied(marked(existing)?.applied, execution, applied) },
        });
        if (!updated || !alreadyApplied(marked(existing)?.applied, execution, applied)) throw new Error("The Effect wasn't extended");
      }
      lines.push({ name: delivery.effect.name, detail, state: "applied", stateLabel: state("applied"), recipient: to });
    } catch (error) {
      console.error("100DOS | Effect delivery failed", error);
      lines.push({ name: delivery.effect.name, detail, state: "failed", stateLabel: state("failed"), recipient: to });
    }
  }
  return lines;
}

// ── The message ─────────────────────────────────────────────────────────

// Version 2 (19.6 review): every card names its execution and carries the
// resolution snapshot its audience may see. `withheld` marks the GMs'
// companion to a public card, which carries the whole snapshot.
export type ActionCardFlag = { version: 2; actorUuid: string; itemUuid: string; actionId: string; execution: string; resolution: ResolutionSnapshot; withheld?: true };

const cardFlag = (resolution: ResolutionSnapshot, withheld: boolean): ActionCardFlag => ({
  version: 2,
  actorUuid: resolution.source.actorUuid,
  itemUuid: resolution.source.itemUuid,
  actionId: resolution.source.actionId,
  execution: resolution.execution,
  resolution,
  ...(withheld ? { withheld: true as const } : {}),
});

// A message that wasn't created is a failure, never a silent success.
function created(message: ChatMessage | null | undefined): ChatMessage {
  if (!message) throw new Error("The Action card wasn't created");
  return message;
}

// The GMs' companion to a public card that left hidden recipients out:
// whispered, without dice (the public card carries them).
export async function postWithheldCard(view: ActionCardView, speaker: ItemCardSpeaker, resolution: ResolutionSnapshot): Promise<ChatMessage> {
  const html = await foundry.applications.handlebars.renderTemplate(ACTION_CARD_TEMPLATE, view);
  const message = await ChatMessage.implementation.create(
    { author: game.user?.id, speaker: itemCardSpeaker(speaker), content: inertInlineRolls(html), flags: { [game.system.id]: { actionCard: cardFlag(resolution, true) } } },
    { messageMode: "gm", chatBubble: false },
  );
  return created(message);
}

export async function postActionCard(view: ActionCardView, rolls: Roll[], speaker: ItemCardSpeaker, mode: TestMessageMode, resolution: ResolutionSnapshot): Promise<ChatMessage> {
  const html = await foundry.applications.handlebars.renderTemplate(ACTION_CARD_TEMPLATE, view);
  const message = await ChatMessage.implementation.create(
    { author: game.user?.id, speaker: itemCardSpeaker(speaker), content: inertInlineRolls(html), rolls, flags: { [game.system.id]: { actionCard: cardFlag(resolution, false) } } },
    { messageMode: mode, chatBubble: false },
  );
  return created(message);
}

// What every snapshot of this use shares, frozen at roll time: the
// source's identity and the response restrictions in force.
export function resolutionBase(source: UseSource, execution: string, kind: "attack" | "other", shooter: RecipientRef | null): Omit<ResolutionInput, "refs" | "pending"> {
  const legacy = game.i18n.localize("DOS100.action.responses.legacyName");
  return {
    execution,
    order: Date.now(),
    kind,
    source: { actorUuid: source.actor.uuid, itemUuid: source.item.uuid, actionId: source.actionId, itemName: source.item.name ?? "", actionName: source.action.name, actionType: source.action.type },
    shooter,
    // Copies: the snapshot never shares an object with the Action's data.
    ...(dealsPayload(source.action) ? {} : { harmless: true }),
    responses: { evasion: foundry.utils.deepClone(effectiveEvasion(source.action)), named: foundry.utils.deepClone(effectiveResponses(source.action, legacy)) },
  };
}

export function cardMeta(source: UseSource, patch: Partial<ActionCardMeta>): ActionCardMeta {
  const item = source.item;
  return {
    source: (item.system as { nickname?: string }).nickname || item.name || "",
    actionName: source.action.name,
    typeLabel: game.i18n.localize(`DOS100.action.type.${source.action.type}`),
    testLabel: null,
    modeLabel: null,
    timeLabel: game.i18n.localize(`DOS100.action.activation.types.${source.action.activation.type}`),
    rangeLabel: null,
    standard: null,
    resources: [],
    deliveries: [],
    effectNotes: source.action.notes?.effectNotes ?? [],
    footnotes: source.action.notes?.footnotes ?? [],
    details: [],
    notes: [],
    ...patch,
  };
}

export { speakerIsLive };
