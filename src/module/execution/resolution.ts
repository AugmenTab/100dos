import type { ActionResponse, DeliveryDuration, EffectDelivery, EffectiveEvasion } from "../items/action-authoring.js";
import {
  type EmbeddedConsequence,
  type EmbeddedLocation,
  type EmbeddingRules,
  type SupercombineCardRow,
  type SupercombineEvent,
  supercombineCardRows,
} from "../embedded-objects.js";
import type { AttackExecution } from "./attack-execution.js";
import type { Zone } from "./area.js";
import type { FinalArea } from "./area-use.js";
import type { Contribution } from "../contribution.js";
import type { DeliverySource, PendingDelivery } from "./deliveries.js";
import { recipientKey } from "./recipients.js";

// ── What a use resolved, kept for what comes next (19.5–19.6 review) ────
//
// A card's rendered text and flat Rolls can't say which token, round,
// landing or pending trigger belonged to a hit once Items are edited or
// the world reloads. Every Action card therefore carries this versioned
// snapshot: the ordered Tests and their hits, each hit's round identity
// and embedding rules, every recipient by token (so two tokens of one name
// stay apart), every final area, what waits on a later event, and the
// response restrictions in force. It is frozen at publication and never
// reads its source again, so it outlives the source's deletion.
//
// A public card carries only the audience-safe part (no hidden token);
// the GMs' companion carries the whole. Pure.

export const RESOLUTION_VERSION = 2;

// A recipient by its token (the key), with its Actor and name as resolved.
export type RecipientRef = { tokenUuid: string; actorUuid: string | null; name: string };

export type ResolvedLocation =
  | { kind: "resolved"; key: string; label: string; anatomy: string | null }
  | { kind: "reversed"; digits: string }
  // `key` and `anatomy` when the target's anatomy names the called label.
  | { kind: "called"; label: string; key: string | null; anatomy: string | null }
  | { kind: "choose" };

// A round's effective Special Rule as fired: its id and resolved value
// (null for a rule without one).
export type ResolvedRule = { id: string; value: number | null };

export type ResolvedHit = {
  hit: number;
  // `abbreviation`: the Ammunition's authored one, as fired. Absent when
  // it has none, and on older cards.
  round: { position: number | null; name: string | null; key: string | null; standard: boolean; abbreviation?: string };
  damage: { total: number; dice: number[]; base: number; pierce: number; types: string[]; specialDamage: number } | null;
  embedding: EmbeddingRules | null;
  // The weighted Outcome the hit became (Handle Strike), whose changes its
  // damage already has. Absent when none did, and on older cards.
  outcome?: string;
  // 19.7: the die rolled, the round's effective rules, and Kinetic's
  // conditional die (rolled with the damage, counted only unshielded).
  // Absent on older cards.
  die?: "d5" | "d10";
  rules?: ResolvedRule[];
  kinetic?: number | null;
  // Whether the child's round had an area to place: with no final area it
  // reached nobody automatically, unlike a direct child. Absent on older
  // cards (read as direct).
  area?: boolean;
};

export type ResolvedTest = {
  test: number;
  outcome: "success" | "failure";
  critical: boolean;
  hit: boolean;
  degrees: number;
  roll: number;
  tn: number;
  // The Test's target (a token UUID), or null for none.
  target: string | null;
  location: ResolvedLocation | null;
  hits: ResolvedHit[];
  // 19.7: what re-judges the original roll against a corrected target
  // number: the ordinary target (a Called Shot's fallback), whether it was
  // a Called Shot or decided without a roll, and the roll's reversed
  // digits (an ordinary location on any recipient's anatomy). Absent on
  // older cards.
  ordinary?: number;
  called?: boolean;
  automatic?: boolean;
  digits?: string | null;
  // The Called Shot's chosen location, kept apart from where the roll fell
  // (a fallback's location is the digits'), so a corrected result can move
  // between them. Absent on older cards and where the target is withheld.
  calledAt?: { label: string; key: string | null; anatomy: string | null } | null;
  // Fired at nobody: whoever is chosen afterwards may answer it or take its
  // damage. A target only withheld from this copy never reads as that.
  // Absent on a targeted Test, and on older cards.
  open?: true;
};

// 19.7: the attacker's side of an opposition, frozen: the Test option's
// critical bands and the attacking Characteristic's modifier.
export type ResolvedOpposition = { critical: { success: number; failure: number }; characteristicModifier: number | null };

export type ResolvedArea = {
  test: number;
  hit: number;
  part: number;
  aim: { x: number; y: number };
  final: { x: number; y: number };
  // The placed shape's facing (degrees), or null when nothing was placed.
  direction: number | null;
  scatter: { face: number; metres: number; dice: number[] } | null;
  moved: boolean;
  recipients: { target: string; zone: Zone; amount: number | null }[];
  // The Regions it left on the Scene.
  regions: string[];
};

// A delivery waiting on a later event, with everything needed to apply it
// once that event is confirmed: who receives it, its duration override
// and anchor, and where it came from (the Action, the Magazine, or a
// fired round).
export type ResolvedPending = {
  deliveryId: string;
  effect: { uuid: string; name: string };
  reason: PendingDelivery["reason"];
  trigger: string;
  round: number | null;
  responseId: string | null;
  recipient: EffectDelivery["recipient"];
  duration: DeliveryDuration;
  origin: DeliverySource["origin"];
  source: string;
};

// The responses in force, as authored at the time: Evasion's effective
// rule and each named response's own Tests (their options, bonuses and
// critical bands), so they read the same after the Action changes.
export type ResolvedResponses = {
  evasion: EffectiveEvasion;
  named: ActionResponse[];
};

// What one use chose for itself (19.4 §4, 19.5 §§1, 5): the damage type it
// dealt when several were allowed, and the on/off Special Rules it changed
// (Nonlethal for an unarmed strike, say). Later resolution reads these, not
// the Action, which never changes.
export type UseChoices = { damageType: string | null; rules: { id: string; change: "enable" | "disable" }[] };
export const NO_CHOICES: UseChoices = { damageType: null, rules: [] };

// 19.9: the one payload a Healing or Other use rolled for every recipient,
// frozen as it was rolled: the formula used (an override's, with the
// authored one it replaced), the dice and what they came to. "withheld": a
// failed Test whose policy rolls nothing, which is not a rolled zero.
export type PayloadKind = "healing" | "damage";
export type RolledPayload = {
  state: "rolled";
  kind: PayloadKind;
  formula: string;
  original: string | null;
  total: number;
  dice: number[];
  die: "d5" | "d10";
  base: number;
  pierce: number;
  types: string[];
  specialDamage: number;
  // The Action's own Special Rules in force, for damage applied at a
  // location; absent when it has none.
  rules?: ResolvedRule[];
};
export type ResolvedPayload = RolledPayload | { state: "withheld"; kind: PayloadKind };

// 19.10: a Conditional chosen for this use, as applied to each of its Tests:
// its row and Item (never looked up again), its source's name and its value.
export type AppliedConditional = { key: string; itemId: string; label: string; value: number };

export function appliedConditionals(contributions: readonly Contribution[]): AppliedConditional[] {
  return contributions.flatMap(({ key, itemId, label, value }) => (key && itemId ? [{ key, itemId, label, value }] : []));
}

export type ResolutionSnapshot = {
  version: typeof RESOLUTION_VERSION;
  execution: string;
  // Publication order across executions (consequences ingest in it).
  order: number;
  kind: "attack" | "other";
  source: { actorUuid: string; itemUuid: string; actionId: string; itemName: string; actionName: string; actionType: string };
  shooter: RecipientRef | null;
  // A list, not a map keyed by UUID: flag keys can't hold dots.
  recipients: RecipientRef[];
  tests: ResolvedTest[];
  areas: ResolvedArea[];
  pending: ResolvedPending[];
  responses: ResolvedResponses;
  use: UseChoices;
  // 19.7; absent on older cards (no automated responses), and (19.9) on a
  // Healing or Other use without an initiating Test.
  opposition?: ResolvedOpposition;
  // 19.9, a Healing or Other use only: its payload (null: the Action has
  // none) and whether its target is explicitly Self. Absent on older cards,
  // which offer no application.
  payload?: ResolvedPayload | null;
  self?: boolean;
  // Whether a Healing or Other use had any target, kept whatever this
  // copy's audience may see of them: with none listed, only a use that had
  // none is open to whoever responds. Never who, or how many. Absent on
  // older cards, whose list is all there is to go by.
  targeted?: boolean;
  // Its initiating Test as named at the time ("Medicine (INT)").
  testLabel?: string;
  // Absent when none was chosen, and on older cards.
  conditionals?: AppliedConditional[];
};

export type ResolutionInput = {
  conditionals?: AppliedConditional[];
  use?: UseChoices;
  opposition?: ResolvedOpposition;
  payload?: ResolvedPayload | null;
  self?: boolean;
  testLabel?: string;
  execution: string;
  order: number;
  kind: ResolutionSnapshot["kind"];
  source: ResolutionSnapshot["source"];
  shooter: RecipientRef | null;
  // Token id → its reference, for every token this use touched.
  refs: ReadonlyMap<string, RecipientRef>;
  pending: readonly PendingDelivery[];
  responses: ResolvedResponses;
  // The Action deals no damage (absent when it does).
  harmless?: boolean;
};

// A recorded recipient, found again: the token its UUID names (on the
// Scene it was on, never a same-id token elsewhere) and that token's Actor,
// only while it is still the Actor recorded (a synthetic Actor's UUID runs
// through its token). "gone" otherwise; never someone guessed.
export function recordedRecipient<A extends { uuid: string; name?: string | null }>(
  ref: RecipientRef | undefined,
  lookup: (tokenUuid: string) => { name?: string | null; actor?: A | null } | null,
): { actor: A; name: string } | "gone" {
  const token = ref ? lookup(ref.tokenUuid) : null;
  const actor = token?.actor ?? null;
  if (!ref || !token || !actor || (ref.actorUuid !== null && actor.uuid !== ref.actorUuid)) return "gone";
  return { actor, name: token.name ?? actor.name ?? ref.name };
}

const recipientsOf = (refs: ReadonlyMap<string, RecipientRef>, ids: Iterable<string | null>): RecipientRef[] => {
  const out = new Map<string, RecipientRef>();
  for (const id of ids) {
    const ref = id ? refs.get(id) : undefined;
    if (ref && !out.has(ref.tokenUuid)) out.set(ref.tokenUuid, ref);
  }
  return [...out.values()];
};

const recipientIn = (snapshot: ResolutionSnapshot, key: string) => snapshot.recipients.find((r) => recipientKey(r) === key) ?? null;

const uuidOf = (refs: ReadonlyMap<string, RecipientRef>, id: string | null) => (id ? (refs.get(id)?.tokenUuid ?? null) : null);

// A hit of an Attack that deals no damage, when something waits on the hit
// itself (an On Hit Effect, a Needle to lodge): confirmed like any other,
// for 0. Nothing was rolled, and the card shows none.
const HARMLESS_HIT = { total: 0, dice: [], base: 0, pierce: 0, types: [], specialDamage: 0 };

// An Attack's snapshot. `round(test, hit)` gives a planned child's round
// key and embedding rules (both 0-based); `anatomy(tokenId)` the anatomy
// source Item a resolved location belongs to; `regions(test, hit, part)`
// the Regions an area left.
export function attackResolution(
  input: ResolutionInput,
  execution: AttackExecution,
  round: (test: number, hit: number) => { key: string | null; abbreviation?: string; embedding: EmbeddingRules | null; rules?: ResolvedRule[]; area?: boolean },
  areas: readonly FinalArea[] | null,
  anatomy: (tokenId: string | null) => string | null,
  regions: (test: number, hit: number, part: number) => string[] = () => [],
): ResolutionSnapshot {
  const { refs } = input;
  const onHit = input.pending.some((p) => p.reason === "hit");
  const tests: ResolvedTest[] = execution.rows.map((row, i) => {
    const r = row.result;
    const id = row.target?.id ?? null;
    const target = uuidOf(refs, id);
    let location: ResolvedLocation | null = null;
    if (r.hit) {
      if (r.location?.kind === "choose") location = { kind: "choose" };
      else if (r.location?.kind === "called" && row.calledLocation) {
        const key = row.calledKey ?? null;
        location = { kind: "called", label: row.calledLocation, key, anatomy: key ? anatomy(id) : null };
      }
      else if (row.hitLocation?.kind === "resolved") location = { kind: "resolved", key: row.hitLocation.key, label: row.hitLocation.label, anatomy: anatomy(id) };
      else if (r.location?.kind === "reversed") location = { kind: "reversed", digits: r.location.digits };
    }
    return {
      test: row.index + 1,
      outcome: r.outcome,
      critical: r.critical,
      hit: r.hit,
      degrees: r.degrees,
      roll: r.roll,
      tn: row.tn,
      target,
      ...(target === null ? { open: true as const } : {}),
      location,
      hits: row.hits.map((h, j) => {
        const planned = round(i, j);
        return {
          hit: j + 1,
          round: { position: h.round.position, name: h.round.name, key: planned.key, standard: h.round.standard, ...(planned.abbreviation ? { abbreviation: planned.abbreviation } : {}) },
          damage: h.damage ? { total: h.damage.total, dice: [...h.damage.dice], base: h.damage.base, pierce: h.damage.pierce, types: [...h.types], specialDamage: h.specialDamage } : input.harmless && (onHit || (planned.embedding?.needle ?? null) !== null) ? { ...HARMLESS_HIT, dice: [], types: [] } : null,
          embedding: planned.embedding,
          ...(h.outcome ? { outcome: h.outcome.label } : {}),
          die: h.die,
          rules: (planned.rules ?? []).map((r) => ({ ...r })),
          kinetic: h.kinetic ?? null,
          ...(planned.area !== undefined ? { area: planned.area } : {}),
        };
      }),
      ordinary: row.ordinary,
      called: row.calledLocation !== null,
      automatic: r.automatic,
      digits: r.location?.kind === "reversed" ? r.location.digits : null,
      calledAt: row.calledLocation ? { label: row.calledLocation, key: row.calledKey ?? null, anatomy: row.calledKey ? anatomy(id) : null } : null,
    };
  });
  const resolvedAreas: ResolvedArea[] = (areas ?? []).map((a) => ({
    test: a.landing.test,
    hit: a.landing.hit,
    part: a.landing.part ?? 1,
    aim: a.landing.aim,
    final: a.landing.final,
    direction: a.placement?.direction ?? null,
    scatter: a.landing.scatter ? { face: a.landing.scatter.face, metres: a.landing.scatter.metres, dice: [...a.landing.scatter.dice] } : null,
    moved: a.landing.moved,
    recipients: a.recipients.flatMap((c) => {
      const uuid = uuidOf(refs, c.id);
      return uuid ? [{ target: uuid, zone: c.zone, amount: c.amount }] : [];
    }),
    regions: regions(a.landing.test, a.landing.hit, a.landing.part ?? 1),
  }));
  const touched = [...execution.rows.map((r) => r.target?.id ?? null), ...(areas ?? []).flatMap((a) => a.recipients.map((c) => c.id))];
  return {
    version: RESOLUTION_VERSION,
    execution: input.execution,
    order: input.order,
    kind: input.kind,
    source: input.source,
    shooter: input.shooter,
    recipients: recipientsOf(refs, touched),
    tests,
    areas: resolvedAreas,
    pending: pendingOf(input.pending),
    responses: input.responses,
    use: input.use ?? NO_CHOICES,
    ...oppositionOf(input),
    ...conditionalsOf(input),
  };
}

const conditionalsOf = ({ conditionals }: ResolutionInput): { conditionals?: AppliedConditional[] } => (conditionals?.length ? { conditionals: conditionals.map((c) => ({ ...c })) } : {});

const oppositionOf = ({ opposition }: ResolutionInput): { opposition?: ResolvedOpposition } => (opposition ? { opposition: { critical: { ...opposition.critical }, characteristicModifier: opposition.characteristicModifier } } : {});

// A snapshot's pending deliveries, as the delivery path takes them.
export function pendingSources(snapshot: ResolutionSnapshot): DeliverySource[] {
  return snapshot.pending.map((p) => ({
    id: p.deliveryId,
    effect: { uuid: p.effect.uuid, name: p.effect.name, img: "" },
    recipient: p.recipient,
    trigger: p.trigger as DeliverySource["trigger"],
    responseId: p.responseId,
    duration: p.duration,
    origin: p.origin,
    source: p.source,
    round: p.round,
  }));
}

function pendingOf(pending: readonly PendingDelivery[]): ResolvedPending[] {
  return pending.map(({ delivery, reason }) => ({
    deliveryId: delivery.id,
    effect: { uuid: delivery.effect.uuid, name: delivery.effect.name },
    reason,
    trigger: delivery.trigger,
    round: delivery.round,
    responseId: delivery.responseId,
    recipient: delivery.recipient,
    duration: { ...delivery.duration },
    origin: delivery.origin,
    source: delivery.source,
  }));
}

// A Healing or Other use's snapshot: its one Test (if any) and recipients.
export function otherResolution(
  input: ResolutionInput,
  test: { outcome: "success" | "failure"; critical: boolean; degrees: number; roll: number; tn: number } | null,
  targets: readonly string[],
): ResolutionSnapshot {
  const { refs } = input;
  return {
    version: RESOLUTION_VERSION,
    execution: input.execution,
    order: input.order,
    kind: input.kind,
    source: input.source,
    shooter: input.shooter,
    recipients: recipientsOf(refs, targets),
    targeted: targets.length > 0,
    tests: test ? [{ test: 1, ...test, hit: test.outcome === "success", target: targets.length === 1 ? uuidOf(refs, targets[0]!) : null, location: null, hits: [] }] : [],
    areas: [],
    pending: pendingOf(input.pending),
    responses: input.responses,
    use: input.use ?? NO_CHOICES,
    ...oppositionOf(input),
    ...conditionalsOf(input),
    ...(input.payload !== undefined ? { payload: input.payload && { ...input.payload } } : {}),
    ...(input.self !== undefined ? { self: input.self } : {}),
    ...(input.testLabel !== undefined ? { testLabel: input.testLabel } : {}),
  };
}

// Whether a Healing or Other card is open to whoever its click resolves
// to: nobody was targeted. A list emptied for its audience isn't that.
export const openToAnyone = (snapshot: ResolutionSnapshot): boolean => snapshot.recipients.length === 0 && !snapshot.targeted;

// An Attack's Tests fired at nobody that someone chosen afterwards could
// still answer or take: one whose every hit a placed area decided is its
// final recipients', under their own names.
export const openTests = (snapshot: ResolutionSnapshot): ResolvedTest[] =>
  snapshot.kind !== "attack" ? [] : snapshot.tests.filter((t) => t.open && (!t.hits.length || t.hits.some((h) => !snapshot.areas.some((a) => a.test === t.test && a.hit === h.hit))));

// What a card's "No Token Targeted" row covers, aimed at whoever was chosen
// for it: only those Tests, and never a hit a placed area decided (kept as
// decided, reaching nobody here). What was aimed at someone, and each
// area's own recipients, answer under their own names. The dice, results,
// damage and rounds are the card's own, and the card never changes.
export function boundTo(snapshot: ResolutionSnapshot, ref: RecipientRef): ResolutionSnapshot {
  const key = recipientKey(ref);
  const tests = openTests(snapshot);
  const covered = new Set(tests.map((t) => t.test));
  return {
    ...snapshot,
    recipients: recipientIn(snapshot, key) ? snapshot.recipients : [...snapshot.recipients, ref],
    tests: tests.map((t) => ({ ...t, target: key })),
    areas: snapshot.areas.filter((a) => covered.has(a.test)).map((a) => ({ ...a, recipients: [] })),
  };
}

// Whether any of these recorded detonations came from a Test of this Attack
// fired at nobody, whose recipient the card doesn't name.
export function openSupercombine(snapshot: ResolutionSnapshot, events: Record<string, SupercombineEvent>): boolean {
  const mine = Object.values(events).filter((e) => e.trigger.executionId === snapshot.execution);
  return mine.length > 0 && openTests(snapshot).some((t) => mine.some((e) => e.trigger.testIndex === t.test));
}

// Which of an Actor's linked tokens such a detonation struck, for its name:
// the one its results were recorded on; else any, when they share a name.
// Null when that can't be told: never a guess by the order Scenes come in.
export function struckToken<T extends { uuid: string; name: string | null }>(snapshot: ResolutionSnapshot, events: Record<string, SupercombineEvent>, placed: readonly T[]): T | null {
  const open = new Set(openTests(snapshot).map((t) => t.test));
  const recorded = new Set(Object.values(events).filter((e) => e.trigger.executionId === snapshot.execution && open.has(e.trigger.testIndex)).flatMap((e) => (e.results ?? []).map((r) => r.tokenUuid)));
  const struck = placed.filter((t) => recorded.has(t.uuid));
  const among = struck.length ? struck : placed;
  return among.length && among.every((t) => t.name === among[0]!.name) ? among[0]! : null;
}

// ── Audience ─────────────────────────────────────────────────────────────

// The snapshot a public card may carry: no hidden token (by token UUID)
// anywhere in it. A Test whose target is hidden keeps its roll, without
// the target or where the hit fell on it (a called label, a location key
// and its anatomy Item all describe the target); only raw digits stay.
export function audienceResolution(snapshot: ResolutionSnapshot, hidden: ReadonlySet<string>): ResolutionSnapshot {
  if (hidden.size === 0) return snapshot;
  const isHidden = (uuid: string | null) => !!uuid && hidden.has(uuid);
  return {
    ...snapshot,
    recipients: snapshot.recipients.filter((r) => !hidden.has(r.tokenUuid)),
    tests: snapshot.tests.map((t) => (isHidden(t.target) ? { ...t, target: null, location: t.location?.kind === "reversed" ? t.location : null, calledAt: null } : t)),
    areas: snapshot.areas.map((a) => ({ ...a, recipients: a.recipients.filter((r) => !hidden.has(r.target)) })),
  };
}

// ── What a confirmed hit means for its recipient ────────────────────────

// The facts later resolution established for one hit on one recipient.
export type ConfirmedHit = {
  test: number;
  hit: number;
  recipient: string;
  status: "confirmed" | "provisional";
  hitConfirmed: boolean;
  shieldIntercepted: boolean | null;
  woundDamage: number | null;
  messageId: string | null;
};

// Whether this Test's hit actually reached the recipient: its target, or
// someone its own final area caught. Anyone else in the execution isn't.
function reached(snapshot: ResolutionSnapshot, test: ResolvedTest, hit: number, recipient: string): boolean {
  if (!recipientIn(snapshot, recipient)) return false;
  if (test.target === recipient) return true;
  return snapshot.areas.some((a) => a.test === test.test && a.hit === hit && a.recipients.some((r) => r.target === recipient));
}

// The embedded-object consequence of a confirmed hit, from the snapshot
// alone (its source may be gone): the exact Test and hit, its round, its
// embedding rules, its location on the recipient's anatomy, and who fired.
export function hitConsequence(snapshot: ResolutionSnapshot, confirmed: ConfirmedHit): EmbeddedConsequence | null {
  const test = snapshot.tests.find((t) => t.test === confirmed.test);
  const hit = test?.hits.find((h) => h.hit === confirmed.hit);
  if (!test || !hit || !hit.embedding || !reached(snapshot, test, hit.hit, confirmed.recipient)) return null;
  // A resolved or called location on the recipient's own anatomy; an area
  // recipient other than the Test's target has none of its own.
  const at = test.location;
  const onTarget = test.target === confirmed.recipient;
  const location: EmbeddedLocation | null = onTarget && (at?.kind === "resolved" || at?.kind === "called") && at.key && at.anatomy
    ? { sourceItemId: at.anatomy, locationId: at.key, label: at.label }
    : null;
  return consequenceOf(snapshot, test, hit, null, confirmed, location);
}

function consequenceOf(
  snapshot: ResolutionSnapshot,
  test: ResolvedTest,
  hit: ResolvedHit,
  part: number | null,
  facts: Pick<ConfirmedHit, "status" | "hitConfirmed" | "shieldIntercepted" | "woundDamage" | "messageId">,
  location: EmbeddedLocation | null,
): EmbeddedConsequence {
  return {
    provenance: { executionId: snapshot.execution, testIndex: test.test, hitIndex: hit.hit, ...(part !== null ? { partIndex: part } : {}), roundId: hit.round.key, messageId: facts.messageId },
    order: snapshot.order,
    status: facts.status,
    hit: facts.hitConfirmed,
    rules: hit.embedding!,
    quantity: 1,
    shieldIntercepted: facts.shieldIntercepted,
    woundDamage: facts.woundDamage,
    damage: hit.damage ? String(hit.damage.base) : "",
    location,
    source: { instance: snapshot.source.itemUuid, itemUuid: snapshot.source.itemUuid, label: snapshot.source.itemName },
    shooter: snapshot.shooter ? { actorUuid: snapshot.shooter.actorUuid, tokenUuid: snapshot.shooter.tokenUuid, label: snapshot.shooter.name } : null,
  };
}

// One applied damage event on the recipient it actually reached (19.8):
// the effective recipient, area part and location the Apply Damage form
// established, not the Test's original target or recorded location. A
// direct child may have been redirected to the recipient; an area part
// must be one whose final coverage caught them. Each part is its own
// contribution (its own Wounds, its own key), never summed with another.
export type AppliedHit = {
  test: number;
  hit: number;
  part: number | null;
  recipient: string;
  // Where it struck, on the recipient's current anatomy.
  location: EmbeddedLocation | null;
  shieldIntercepted: boolean;
  woundDamage: number;
  messageId: string | null;
};

export function appliedConsequence(snapshot: ResolutionSnapshot, applied: AppliedHit): EmbeddedConsequence | null {
  const test = snapshot.tests.find((t) => t.test === applied.test);
  const hit = test?.hits.find((h) => h.hit === applied.hit);
  if (!test || !hit || !hit.embedding || !recipientIn(snapshot, applied.recipient)) return null;
  if (applied.part !== null && !snapshot.areas.some((a) => a.test === test.test && a.hit === hit.hit && a.part === applied.part && a.recipients.some((r) => r.target === applied.recipient))) return null;
  return consequenceOf(snapshot, test, hit, applied.part, { status: "confirmed", hitConfirmed: true, shieldIntercepted: applied.shieldIntercepted, woundDamage: applied.woundDamage, messageId: applied.messageId }, applied.location);
}

// A confirmed Supercombine shown on the card's exact Test and hit, beside
// (never merged into) that hit's own damage.
export type SupercombineProjection = SupercombineCardRow & { recipient: RecipientRef | null; hitDamage: number | null; round: string | null };

export function supercombineProjection(snapshot: ResolutionSnapshot, recipient: string, events: Record<string, SupercombineEvent>): SupercombineProjection[] {
  return supercombineCardRows(events, snapshot.execution).flatMap((row) => {
    const hit = snapshot.tests.find((t) => t.test === row.testIndex)?.hits.find((h) => h.hit === row.hitIndex);
    if (!hit) return [];
    return [{ ...row, recipient: recipientIn(snapshot, recipient), hitDamage: hit.damage?.total ?? null, round: hit.round.name }];
  });
}
