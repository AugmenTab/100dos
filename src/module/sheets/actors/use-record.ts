import { type ActionCardMeta, type OtherPayload, type OtherTestResult, attackCardView, audienceSplit, cardAreas, otherCardView, withheldCardView } from "../../chat/action-card-view.js";
import type { ItemCardSpeaker } from "../../chat/item-card.js";
import type { TestMessageMode } from "../../chat/test-card.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import type { Point } from "../../execution/area.js";
import { type Aim, type FinalArea, type Landing, type Projectile, finalAreas, landing } from "../../execution/area-use.js";
import type { AttackExecution } from "../../execution/attack-execution.js";
import { type DeliverySource, type PendingDelivery, type TestEvent, attackEvent, immediateDeliveries } from "../../execution/deliveries.js";
import type { EmbeddingRules } from "../../embedded-objects.js";
import { type PendingStep, type StepOutcome, type StepRun, type StepResults, runSteps } from "../../execution/pending-use.js";
import { type RecipientRef, type ResolutionInput, type ResolutionSnapshot, attackResolution, audienceResolution, otherResolution } from "../../execution/resolution.js";
import { type Spend, applyDeliveries, postActionCard, postWithheldCard, writeItemSpend, writeMagazineSpend } from "../../execution/run-action.js";
import type { UseSource } from "../../execution/use-context.js";
import { type SceneCandidate, canCreateRegions, candidates as sceneCandidates, createRegions, sceneFrame } from "./area-placement.js";
import type { DeliveryLine } from "../../chat/action-card-view.js";

// ── A rolled use, kept until it is published (19.6 review) ──────────────
//
// Everything a use needs once its dice are rolled, as plain data on the
// user's Actor (`flags.<system>.pendingUses.<execution>`), saved before
// the first write. Publication runs as steps (pending-use.ts): each
// result is recorded as it completes, so a failure or a reload resumes
// with only the unfinished steps. A use waiting on its landing review is
// kept the same way; closing the review never confirms it. The record is
// removed once the card is posted.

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

// Who each hit reaches when it has no area: its Test's target.
export type HitPlan = { test: number; outcome: TestEvent["outcome"]; critical: boolean; hits: { round: number | null; target: string | null }[] };

export type RecordedAttack = {
  execution: AttackExecution;
  planned: number;
  reach: HitPlan[];
  // Hits ("test.hit") with an area: their recipients come from coverage.
  areaHits: string[];
  rounds: { key: string | null; embedding: EmbeddingRules | null }[][];
  anatomy: Record<string, string>;
  area: RecordedArea | null;
};

export type RecordedOther = {
  card: { test: OtherTestResult | null; payload: OtherPayload | null; recipients: { name: string; img: string | null; distance: number | null; state: string | null }[]; self: boolean };
  test: { outcome: "success" | "failure"; critical: boolean; degrees: number; roll: number; tn: number } | null;
  events: TestEvent[];
  targets: string[];
};

export type PendingUse = {
  version: 1;
  id: string;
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
};

type Frozen = { areas: FinalArea[] | null; named: SceneCandidate[]; notes: string[] };
type Delivered = { lines: DeliveryLine[]; pending: PendingDelivery[] };
type Placed = { ids: [string, string[]][]; refused: boolean };

const FLAG = "pendingUses";

// The Actor's unfinished use of this Action, if any.
export function pendingUseFor(actor: Actor, itemId: string, actionId: string): PendingUse | null {
  const all = (actor.getFlag(game.system.id, FLAG) as Record<string, PendingUse> | undefined) ?? {};
  return Object.values(all).find((r) => r?.version === 1 && r.itemId === itemId && r.actionId === actionId) ?? null;
}

export async function savePendingUse(actor: Actor, record: PendingUse): Promise<void> {
  // A copy: the Actor's data never shares an object with the live record.
  await actor.setFlag(game.system.id, `${FLAG}.${record.id}`, foundry.utils.deepClone(record));
}

async function clearPendingUse(actor: Actor, id: string): Promise<void> {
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

function attackEvents(attack: RecordedAttack, areas: readonly FinalArea[] | null): TestEvent[] {
  const covered = new Map<string, FinalArea[]>();
  for (const a of areas ?? []) {
    const key = `${a.landing.test}.${a.landing.hit}`;
    covered.set(key, [...(covered.get(key) ?? []), a]);
  }
  const areaHits = new Set(attack.areaHits);
  return attack.reach.map((t) =>
    attackEvent(t.test, t.outcome, t.critical, t.hits.map((h, j) => {
      const key = `${t.test}.${j + 1}`;
      // A hit with an area reaches its final coverage; one whose coverage
      // isn't known is left for manual resolution (null).
      const placed = (covered.get(key) ?? []).filter((a) => a.placement);
      const recipients = placed.length ? [...new Set(placed.flatMap((a) => a.recipients.map((r) => r.id)))] : areaHits.has(key) ? [null] : [h.target];
      return { round: h.round, recipients };
    })),
  );
}

// The card, its snapshot and the GMs' companion, from the recorded steps.
function publication(record: PendingUse) {
  const text = gameText();
  const frozen = record.steps.freeze as Frozen;
  const delivered = record.steps.deliveries as Delivered;
  const placed = (record.steps.regions as Placed | undefined) ?? { ids: [], refused: false };
  const regions = new Map(placed.ids);
  const named = frozen.named;
  const names = new Map(named.map((c) => [c.id, c.name]));
  // A public card never names a hidden token; the GMs get the rest.
  const hidden = record.mode === "public" ? named.filter((c) => c.hidden) : [];
  const split = audienceSplit(frozen.areas, delivered.lines, new Set(hidden.map((c) => c.id)));
  const input: ResolutionInput = { ...record.resolution, refs: refsOf(record, named), pending: delivered.pending };
  const meta = { ...record.meta, deliveries: split.deliveries };
  const notes = [...record.notes, ...frozen.notes, ...(placed.refused ? [game.i18n.localize("DOS100.actionCard.area.noRegions")] : [])];
  let view;
  let snapshot: ResolutionSnapshot;
  const attack = record.attack;
  const wfm = !!attack?.area?.wfm;
  if (attack) {
    snapshot = attackResolution(
      input,
      attack.execution,
      (i, j) => attack.rounds[i]?.[j] ?? { key: null, embedding: null },
      frozen.areas,
      (id) => (id ? (attack.anatomy[id] ?? null) : null),
      (t, h, p) => regions.get(`${t}.${h}.${p}`) ?? [],
    );
    const withAreas = { ...meta, notes: [...meta.notes, ...notes], areas: frozen.areas ? cardAreas(split.areas, names, wfm, text) : [] };
    view = attackCardView(withAreas, attack.execution, attack.planned, text);
  } else {
    const other = record.other!;
    snapshot = otherResolution(input, other.test, other.targets);
    view = otherCardView({ ...meta, notes: [...meta.notes, ...notes] }, other.card, text);
  }
  const withheld = split.withheld ? withheldCardView(meta, cardAreas(split.withheld.areas, names, wfm, text), split.withheld.deliveries, text) : null;
  return { view, snapshot, public: audienceResolution(snapshot, new Set(hidden.map((c) => c.tokenUuid))), withheld };
}

function steps(record: PendingUse, source: UseSource, speaker: ItemCardSpeaker): StepRun<PendingUse>[] {
  const run = (name: PendingStep, fn: () => Promise<unknown>): StepRun<PendingUse> => ({ name, run: fn });
  return [
    run("item", () => writeItemSpend(source, record.spend)),
    run("magazine", () => writeMagazineSpend(source, record.spend)),
    // Who is caught is read now, from the Scene as it is, and frozen.
    run("freeze", async (): Promise<Frozen> => {
      const area = record.attack?.area;
      if (!area) return { areas: null, named: [], notes: [] };
      const frame = sceneFrame(area.sceneId);
      const named = frame ? sceneCandidates(frame, area.shooterToken) : [];
      if (!area.landings) return { areas: null, named, notes: [] };
      if (!frame) return { areas: null, named, notes: [game.i18n.localize("DOS100.actionCard.area.manual")] };
      const notes = area.directed ? [game.i18n.localize("DOS100.actionCard.area.gmDirectionManual")] : [];
      return { areas: finalAreas(area.landings, { origin: area.origin }, area.shooter, named), named, notes };
    }),
    // Deliveries apply once every hit's recipients are final.
    run("deliveries", async (): Promise<Delivered> => {
      const frozen = record.steps.freeze as Frozen;
      const events = record.attack ? attackEvents(record.attack, frozen.areas) : record.other!.events;
      const recipients = record.attack ? [...new Set(events.flatMap((e) => e.targets))] : record.other!.targets.length ? record.other!.targets : [null];
      const { apply, pending } = immediateDeliveries(record.sources, events, recipients);
      return { lines: await applyDeliveries(source, apply, pending, speaker.token), pending: [...pending] };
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
    }),
    run("card", async () => {
      const p = publication(record);
      const rolls = record.rolls.map((r) => Roll.fromData(r));
      return (await postActionCard(p.view, rolls, speaker, record.mode, p.public)).id;
    }),
    run("withheld", async () => {
      const p = publication(record);
      return p.withheld ? (await postWithheldCard(p.withheld, speaker, p.snapshot)).id : null;
    }),
  ];
}

// Publishes a confirmed use, performing only its unfinished steps; on
// success its record is removed.
export async function completeUse(record: PendingUse, source: UseSource, speaker: ItemCardSpeaker): Promise<StepOutcome> {
  const actor = source.actor;
  const outcome = await runSteps(record, steps(record, source, speaker), (r) => savePendingUse(actor, r));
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
