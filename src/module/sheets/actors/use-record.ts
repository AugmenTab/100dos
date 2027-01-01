import { type ActionCardMeta, type OtherPayload, type OtherTestResult, attackCardView, audienceSplit, cardAreas, otherCardView, publicHidden, withheldCardView, withoutTargets } from "../../chat/action-card-view.js";
import type { ItemCardSpeaker } from "../../chat/item-card.js";
import type { TestMessageMode } from "../../chat/test-card.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import type { Point } from "../../execution/area.js";
import { type Aim, type FinalArea, type HitPlan, type Landing, type Projectile, attackEvents, finalAreas, landing } from "../../execution/area-use.js";
import type { AttackExecution } from "../../execution/attack-execution.js";
import { type DeliverySource, type PendingDelivery, type TestEvent, immediateDeliveries } from "../../execution/deliveries.js";
import type { EmbeddingRules } from "../../embedded-objects.js";
import { type KeptWrite, type PendingStep, type StepOutcome, type StepRun, type StepResults, keepWrite, readWrite, runSteps, sameValue } from "../../execution/pending-use.js";
import { type RecipientRef, type ResolutionInput, type ResolutionSnapshot, attackResolution, audienceResolution, otherResolution, recordedRecipient } from "../../execution/resolution.js";
import type { SpendWrite } from "../../execution/spend-commit.js";
import { type Spend, applyDeliveries, postActionCard, postWithheldCard, spendStillHolds, spentMagazine, writeItemSpend, writeMagazineSpend } from "../../execution/run-action.js";
import type { UseSource } from "../../execution/use-context.js";
import { type SceneCandidate, canCreateRegions, candidates as sceneCandidates, createRegions, sceneFrame } from "./area-placement.js";
import type { DeliveryLine } from "../../chat/action-card-view.js";

// ── A rolled use, kept until it is published (19.6 review) ──────────────
//
// Everything a use needs once its dice are rolled, as plain data, saved
// before the first write. Publication runs as steps (pending-use.ts):
// each result is recorded as it completes, so a failure or a reload
// resumes with only the unfinished steps. A use waiting on its landing
// review is kept the same way; closing the review never confirms it. The
// record is removed once the card is posted.
//
// The record is the user's own: it lives on the User who rolled it
// (`flags.<system>.pendingUses.<execution>`), holding private dice and
// hidden recipients, and only that user resumes it. The acting Actor,
// which other owners share, keeps a reference without either: which
// execution, whose, and which Action. A record keeps only the tokens the
// use reached, never the rest of the Scene.

export type LandingPlan = { projectile: Projectile; aim: Aim; options: { maximum: number | null; wfm: boolean; reach: number | null } };

export type RecordedArea = {
  sceneId: string | null;
  shooterToken: string | null;
  shooter: Point | null;
  origin: "user" | "selectedPoint";
  wfm: boolean;
  // Null when nothing is placed on the Scene (unaimed, or no metre Scene).
  landings: Landing[] | null;
  // Each landing's projectile and aim, to land a GM direction given later.
  plans: LandingPlan[];
  directed: boolean;
};

export type { HitPlan };

export type RecordedAttack = {
  execution: AttackExecution;
  planned: number;
  reach: HitPlan[];
  // Hits ("test.hit") with an area: their recipients come from coverage.
  areaHits: string[];
  rounds: { key: string | null; abbreviation?: string; embedding: EmbeddingRules | null; rules?: { id: string; value: number | null }[] }[][];
  anatomy: Record<string, string>;
  area: RecordedArea | null;
};

export type RecordedOther = {
  card: { test: OtherTestResult | null; payload: OtherPayload | null; recipients: { id?: string; name: string; img: string | null; distance: number | null; state: string | null }[]; self: boolean };
  test: { outcome: "success" | "failure"; critical: boolean; degrees: number; roll: number; tn: number } | null;
  events: TestEvent[];
  targets: string[];
};

export type PendingUse = {
  version: 1;
  id: string;
  // Who rolled it (the only one who resumes it), and on which Actor.
  user: string;
  actorUuid: string;
  itemId: string;
  actionId: string;
  // "review": waiting on its landings' confirmation; "commit": publishing.
  stage: "review" | "commit";
  mode: TestMessageMode;
  rolls: object[];
  spend: Spend;
  // The card's header and resources, without its deliveries.
  meta: ActionCardMeta;
  notes: string[];
  sources: DeliverySource[];
  targets: (RecipientRef & { id: string })[];
  resolution: Omit<ResolutionInput, "refs" | "pending">;
  attack: RecordedAttack | null;
  other: RecordedOther | null;
  steps: StepResults;
  // A conflicting spend the user has adjusted by hand: publication goes on,
  // and the card says so.
  spendResolved?: true;
};

// `named`: only the tokens the final areas caught. `hidden`: every token
// the use names (its direct targets and the caught) that is hidden now.
type Frozen = { areas: FinalArea[] | null; named: SceneCandidate[]; hidden: string[]; notes: string[] };
type Delivered = { lines: DeliveryLine[]; pending: PendingDelivery[] };
type Placed = { ids: [string, string[]][]; refused: boolean };

const FLAG = "pendingUses";

// The record as its flag keeps it: the spend's paths as lists (keepWrite).
type KeptSpend = Omit<Spend, "item" | "itemBefore" | "magazine"> & { item: KeptWrite; itemBefore: KeptWrite; magazine: { id: string; update: KeptWrite; before: KeptWrite; rev?: number } | null };
type KeptUse = Omit<PendingUse, "spend"> & { spend: KeptSpend };

const kept = (record: PendingUse): KeptUse => {
  const { spend } = record;
  const magazine = spend.magazine && { ...spend.magazine, update: keepWrite(spend.magazine.update), before: keepWrite(spend.magazine.before) };
  return { ...record, spend: { ...spend, item: keepWrite(spend.item), itemBefore: keepWrite(spend.itemBefore), magazine } };
};

const revived = (stored: KeptUse): PendingUse => {
  const { spend } = stored;
  const magazine = spend.magazine && { ...spend.magazine, update: readWrite(spend.magazine.update), before: readWrite(spend.magazine.before) };
  return { ...stored, spend: { ...spend, item: readWrite(spend.item), itemBefore: readWrite(spend.itemBefore), magazine } };
};

// The Actor's reference to a kept use: no dice, no recipients.
export type PendingUseRef = { version: 1; id: string; user: string; itemId: string; actionId: string };

type FlagHolder = { getFlag(scope: string, key: string): unknown; setFlag(scope: string, key: string, value: unknown): Promise<unknown>; unsetFlag(scope: string, key: string): Promise<unknown> };

const me = () => game.user as unknown as (FlagHolder & { id: string }) | undefined;

// This user's unfinished use of this Action on this Actor, if any.
export function pendingUseFor(actor: Actor, itemId: string, actionId: string): PendingUse | null {
  const all = (me()?.getFlag(game.system.id, FLAG) as Record<string, KeptUse> | undefined) ?? {};
  const found = Object.values(all).find((r) => r?.version === 1 && r.actorUuid === actor.uuid && r.itemId === itemId && r.actionId === actionId);
  // A copy: the resumed record is worked on, never the flag's own data.
  return found ? revived(foundry.utils.deepClone(found)) : null;
}

// Every use this user has yet to finish on this Actor: Item id → Action id.
export function unfinishedUses(actor: Actor): Map<string, string> {
  const all = (me()?.getFlag(game.system.id, FLAG) as Record<string, KeptUse> | undefined) ?? {};
  return new Map(Object.values(all).filter((r) => r?.version === 1 && r.actorUuid === actor.uuid).map((r) => [r.itemId, r.actionId]));
}

// The Actor's references to kept uses, by anyone.
export function pendingUseRefs(actor: Actor): PendingUseRef[] {
  const all = (actor.getFlag(game.system.id, FLAG) as Record<string, PendingUseRef | null> | undefined) ?? {};
  return Object.values(all).filter((r): r is PendingUseRef => r?.version === 1);
}

export async function savePendingUse(actor: Actor, record: PendingUse): Promise<void> {
  const user = me();
  if (!user) throw new Error("No user to keep the use");
  // A copy: the stored data never shares an object with the live record.
  // A refused update resolves without the document: that is a failed save.
  const data = foundry.utils.deepClone(kept(record));
  const saved = await user.setFlag(game.system.id, `${FLAG}.${record.id}`, data);
  // A refused update resolves without the document; so does one that
  // changed nothing (the record already stored as it is), which is kept.
  const stored = () => (user.getFlag(game.system.id, FLAG) as Record<string, unknown> | undefined)?.[record.id];
  // Foundry expands any dotted key it stores, so both are compared so.
  const plain = (value: unknown) => foundry.utils.expandObject(JSON.parse(JSON.stringify({ value: value ?? null })));
  if (!saved && !sameValue(plain(stored()), plain(data))) throw new Error("The use wasn't kept");
  // The Actor's reference is reconciled apart: the use is kept on its
  // user either way, and the next save writes a reference that's missing.
  if (!pendingUseRefs(actor).some((r) => r.id === record.id)) {
    const ref: PendingUseRef = { version: 1, id: record.id, user: record.user, itemId: record.itemId, actionId: record.actionId };
    try {
      await actor.setFlag(game.system.id, `${FLAG}.${record.id}`, ref);
    } catch (error) {
      console.error("100DOS | Couldn't reference a kept use on its Actor", error);
    }
  }
}

async function clearPendingUse(actor: Actor, id: string): Promise<void> {
  await me()?.unsetFlag(game.system.id, `${FLAG}.${id}`);
  await actor.unsetFlag(game.system.id, `${FLAG}.${id}`);
}

// A landing given the GM's direction after the roll.
export function directedLanding(area: RecordedArea, index: number, current: Landing, face: number): Landing | null {
  const plan = area.plans[index];
  return plan ? landing(plan.projectile, plan.aim, area.shooter, { face, dice: current.awaiting ?? [] }, plan.options) : null;
}

// Every token the use touched, by token id.
function refsOf(record: PendingUse, named: readonly SceneCandidate[]): Map<string, RecipientRef> {
  const refs = new Map<string, RecipientRef>();
  for (const { id, ...ref } of record.targets) refs.set(id, ref);
  for (const c of named) refs.set(c.id, { tokenUuid: c.tokenUuid, actorUuid: c.actorUuid, name: c.name });
  return refs;
}

// The card, its snapshot and the GMs' companion, from the recorded steps.
function publication(record: PendingUse) {
  const text = gameText();
  const frozen = record.steps.freeze as Frozen;
  const delivered = record.steps.deliveries as Delivered;
  const placed = (record.steps.regions as Placed | undefined) ?? { ids: [], refused: false };
  const regions = new Map(placed.ids);
  const named = frozen.named;
  const names = new Map(named.map((c) => [c.id, { name: c.name, img: c.img }]));
  const refs = refsOf(record, named);
  // A public card never names a hidden token, whether an area caught it or
  // the use targeted it: rows, firing order, recipients, Effect lines and
  // snapshot alike. The GMs' companion names what was left out.
  // Hidden at freeze, or hidden now (a retried post).
  const hidden = publicHidden(record.mode, frozen.hidden ?? named.filter((c) => c.hidden).map((c) => c.id), refs, (uuid) => !!fromUuidSync<{ hidden?: boolean }>(uuid)?.hidden);
  const split = audienceSplit(frozen.areas, delivered.lines, hidden);
  const input: ResolutionInput = { ...record.resolution, refs, pending: delivered.pending };
  // A stack's count as the spend found and left it.
  const quantity = (record.steps.item as Exclude<SpendWrite, string> | undefined)?.quantity;
  const resources = quantity ? record.meta.resources.map((line) => (line.objects ? { ...line, text: `${quantity[0]} → ${quantity[1]}` } : line)) : record.meta.resources;
  const meta = { ...record.meta, resources, deliveries: split.deliveries };
  const problem = spendProblem(record);
  const notes = [
    ...record.notes,
    ...frozen.notes,
    ...(placed.refused ? [game.i18n.localize("DOS100.actionCard.area.noRegions")] : []),
    ...(problem ? [game.i18n.localize(`DOS100.actionCard.${problem}`)] : []),
  ];
  let view;
  let snapshot: ResolutionSnapshot;
  // The direct targets withheld from the public card, for the GMs.
  let withheldTargets: string[] = [];
  const attack = record.attack;
  const wfm = !!attack?.area?.wfm;
  if (attack) {
    const areaHits = new Set(attack.areaHits);
    snapshot = attackResolution(
      input,
      attack.execution,
      (i, j) => ({ ...(attack.rounds[i]?.[j] ?? { key: null, embedding: null }), area: areaHits.has(`${i + 1}.${j + 1}`) }),
      frozen.areas,
      (id) => (id ? (attack.anatomy[id] ?? null) : null),
      (t, h, p) => regions.get(`${t}.${h}.${p}`) ?? [],
    );
    const withAreas = { ...meta, notes: [...meta.notes, ...notes], areas: frozen.areas ? cardAreas(split.areas, names, wfm, text) : [] };
    view = attackCardView(withAreas, withoutTargets(attack.execution, hidden), attack.planned, text);
    withheldTargets = attack.execution.rows.filter((r) => r.target?.id && hidden.has(r.target.id)).map((r) => game.i18n.format("DOS100.actionCard.withheldTarget", { test: String(r.index + 1), name: r.target!.name }));
  } else {
    const other = record.other!;
    snapshot = otherResolution(input, other.test, other.targets);
    const card = { ...other.card, recipients: other.card.recipients.filter((r) => !r.id || !hidden.has(r.id)), targeted: other.targets.length > 0 };
    view = otherCardView({ ...meta, notes: [...meta.notes, ...notes] }, card, text);
    withheldTargets = other.card.recipients.filter((r) => r.id && hidden.has(r.id)).map((r) => r.name);
  }
  const withheld = split.withheld || withheldTargets.length
    ? withheldCardView(meta, cardAreas(split.withheld?.areas ?? [], names, wfm, text), split.withheld?.deliveries ?? [], text, withheldTargets)
    : null;
  const hiddenUuids = new Set([...hidden].flatMap((id) => (refs.get(id) ? [refs.get(id)!.tokenUuid] : [])));
  return { view, snapshot, public: audienceResolution(snapshot, hiddenUuids), withheld };
}

// The documents a retry looks through for its own earlier writes.
type Flagged = { id: string; flags: Record<string, unknown> };
const world = () => game as unknown as { messages?: { contents: Flagged[] }; scenes?: { get(id: string): { regions: { contents: Flagged[] } } | undefined } };

// This execution's card (or the GMs' companion), already posted.
function postedCard(execution: string, withheld: boolean): string | undefined {
  const sys = game.system.id;
  const found = world().messages?.contents.find((m) => {
    const flag = (m.flags[sys] as { actionCard?: { execution?: string; withheld?: true } } | undefined)?.actionCard;
    return flag?.execution === execution && !!flag.withheld === withheld;
  });
  return found?.id ?? undefined;
}

function steps(record: PendingUse, source: UseSource, speaker: ItemCardSpeaker): StepRun<PendingUse>[] {
  const run = (name: PendingStep, fn: () => Promise<unknown>, reconcile?: () => Promise<unknown>): StepRun<PendingUse> => ({ name, run: fn, ...(reconcile ? { reconcile } : {}) });
  return [
    run("item", () => writeItemSpend(source, record.spend, record.id)),
    run("magazine", () => writeMagazineSpend(source, record.spend, record.id)),
    // Who is caught is read now, from the Scene as it is, and frozen.
    run("freeze", async (): Promise<Frozen> => {
      const area = record.attack?.area;
      const frame = area ? sceneFrame(area.sceneId) : null;
      let areas: FinalArea[] | null = null;
      const notes: string[] = [];
      if (area?.landings && !frame) notes.push(game.i18n.localize("DOS100.actionCard.area.manual"));
      if (area?.landings && frame) {
        if (area.directed) notes.push(game.i18n.localize("DOS100.actionCard.area.gmDirectionManual"));
        areas = finalAreas(area.landings, { origin: area.origin }, area.shooter, sceneCandidates(frame, area.shooterToken));
      }
      // Only who was caught is kept; the rest of the Scene never is.
      const caught = new Set((areas ?? []).flatMap((a) => a.recipients.map((r) => r.id)));
      const named = area && frame ? sceneCandidates(frame, area.shooterToken).filter((c) => caught.has(c.id)) : [];
      // Every token the use names, hidden now: a public card leaves it out.
      const hiddenTarget = (uuid: string) => !!fromUuidSync<{ hidden?: boolean }>(uuid)?.hidden;
      const hidden = [...new Set([...record.targets.filter((t) => hiddenTarget(t.tokenUuid)).map((t) => t.id), ...named.filter((c) => c.hidden).map((c) => c.id)])];
      return { areas, named, hidden, notes };
    }),
    // Deliveries apply once every hit's recipients are final.
    run("deliveries", async (): Promise<Delivered> => {
      const frozen = record.steps.freeze as Frozen;
      const events = record.attack ? attackEvents(record.attack.reach, record.attack.areaHits, frozen.areas) : record.other!.events;
      const recipients = record.attack ? [...new Set(events.flatMap((e) => e.targets))] : record.other!.targets.length ? record.other!.targets : [null];
      const { apply, pending } = immediateDeliveries(record.sources, events, recipients);
      // Each target by the token the use recorded, on its own Scene.
      const refs = refsOf(record, frozen.named);
      const target = (id: string) => recordedRecipient(refs.get(id), (uuid) => fromUuidSync<{ name?: string | null; actor?: Actor | null }>(uuid));
      return { lines: await applyDeliveries(source, apply, pending, speaker.token, target, record.id), pending: [...pending] };
    }),
    run("regions", async (): Promise<Placed> => {
      const frozen = record.steps.freeze as Frozen;
      const area = record.attack?.area;
      const frame = area ? sceneFrame(area.sceneId) : null;
      if (!frame || !frozen.areas?.some((a) => a.placement)) return { ids: [], refused: false };
      if (!canCreateRegions()) return { ids: [], refused: true };
      const link = { execution: record.id, actorUuid: source.actor.uuid, itemUuid: source.item.uuid, actionId: record.actionId };
      const ids = await createRegions(frame, frozen.areas, { name: record.meta.actionName, mode: record.mode, link });
      return { ids: [...ids.entries()], refused: false };
    }, async () => {
      // This execution's Regions, already on its Scene.
      const area = record.attack?.area;
      const scene = area?.sceneId ? world().scenes?.get(area.sceneId) : null;
      const sys = game.system.id;
      const ours = (scene?.regions.contents ?? []).flatMap((r) => {
        const link = (r.flags[sys] as { area?: { execution?: string; test: number; hit: number; part: number } } | undefined)?.area;
        return link?.execution === record.id ? [{ key: `${link.test}.${link.hit}.${link.part}`, id: r.id }] : [];
      });
      if (ours.length === 0) return undefined;
      const ids = new Map<string, string[]>();
      for (const { key, id } of ours) ids.set(key, [...(ids.get(key) ?? []), id]);
      return { ids: [...ids.entries()], refused: false } satisfies Placed;
    }),
    run("card", async () => {
      const p = publication(record);
      const rolls = record.rolls.map((r) => Roll.fromData(r));
      return (await postActionCard(p.view, rolls, speaker, record.mode, p.public)).id;
    }, async () => postedCard(record.id, false)),
    run("withheld", async () => {
      const p = publication(record);
      return p.withheld ? (await postWithheldCard(p.withheld, speaker, p.snapshot)).id : null;
    }, async () => postedCard(record.id, true)),
  ];
}

// Spends what the roll performed at once, before any review: the charges
// and rounds are reserved, so another use meanwhile draws on what is left
// and a resumed use never writes over it.
// The record is kept first: nothing is written for a use that isn't.
export async function reserveUse(record: PendingUse, source: UseSource, speaker: ItemCardSpeaker): Promise<StepOutcome> {
  try {
    await savePendingUse(source.actor, record);
  } catch (error) {
    return { done: false, failed: "keep", error };
  }
  const spend = steps(record, source, speaker).filter((s) => s.name === "item" || s.name === "magazine");
  return runSteps(record, spend, (r) => savePendingUse(source.actor, r));
}

const SPENDS = ["item", "magazine"] as const;

// What stands between a use and its spend, if anything (its message's key):
// the resource changed, or whether it was spent can't be told any more.
export function spendProblem(record: PendingUse): "spendConflict" | "spendUnknown" | null {
  const states = SPENDS.map((s) => record.steps[s]);
  return states.includes("unknown") ? "spendUnknown" : states.includes("conflict") ? "spendConflict" : null;
}

// Before the public card is posted, on every attempt: a spend overwritten
// since (by hand, or with no GM to take turns through) is no longer this
// use's, and every conflict is tried again, since the resource may be
// back as the roll found it. One still in conflict, or whose outcome can't
// be told, stops publication until the user says it was adjusted by hand. Frozen recipients and what was
// already delivered or placed stay as they are. Once the card exists (its
// checkpoint alone may have failed) the use was published: nothing is
// rechecked or charged again.
function settleSpends(record: PendingUse, source: UseSource): void {
  if (record.spendResolved || "card" in record.steps || postedCard(record.id, false) !== undefined) return;
  const docs = { item: source.item as object, magazine: spentMagazine(source, record.spend) };
  for (const name of SPENDS) {
    if (!(name in record.steps)) continue;
    if (typeof record.steps[name] === "string" || !spendStillHolds(docs[name], record.id, record.steps[name])) delete record.steps[name];
  }
}

const spendUnresolved = (record: PendingUse) => !record.spendResolved && spendProblem(record) !== null;

const PUBLIC_POSTS: readonly PendingStep[] = ["card", "withheld"];

// Publishes a confirmed use, performing only its unfinished steps; on
// success its record is removed.
export async function completeUse(record: PendingUse, source: UseSource, speaker: ItemCardSpeaker): Promise<StepOutcome> {
  const actor = source.actor;
  const save = (r: PendingUse) => savePendingUse(actor, r);
  // Kept before any write (a first save that failed is retried here, with
  // the same execution and dice).
  try {
    await save(record);
  } catch (error) {
    return { done: false, failed: "keep", error };
  }
  const all = steps(record, source, speaker);
  const spendSteps = all.filter((s) => (SPENDS as readonly string[]).includes(s.name));
  const settled = async (): Promise<StepOutcome> => {
    settleSpends(record, source);
    const spent = await runSteps(record, spendSteps, save);
    if (!spent.done) return spent;
    if (spendUnresolved(record)) return { done: false, failed: "spend", error: new Error("A spend conflicts") };
    return { done: true };
  };
  const first = await settled();
  if (!first.done) return first;
  // Everything up to the public post, then the spends once more just
  // before it: a write displaced meanwhile is caught here, not published.
  const prepared = await runSteps(record, all.filter((s) => !PUBLIC_POSTS.includes(s.name)), save);
  if (!prepared.done) return prepared;
  const again = await settled();
  if (!again.done) return again;
  const outcome = await runSteps(record, all, save);
  if (outcome.done) {
    try {
      await clearPendingUse(actor, record.id);
    } catch (error) {
      // Published; a stale record would only offer to finish nothing.
      console.error("100DOS | Couldn't clear a finished use", error);
    }
  }
  return outcome;
}
