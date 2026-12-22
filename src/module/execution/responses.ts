import { type AnatomyLocation, locationKeyOf, resolveHitLocation } from "../body-location.js";
import { EVASION_RESPONSE_ID } from "../items/action-authoring.js";
import { type DamageType, isDamageType } from "../items/damage.js";
import { type CriticalBands, DEFAULT_CRITICAL, resolveAttackTest, reversedDigits } from "./attack-resolution.js";
import { type DamageEvent, type DefenderState, type EventCost, resolveSequence } from "./damage-engine.js";
import type { RecipientRef, ResolutionSnapshot, ResolvedHit, ResolvedTest } from "./resolution.js";

// ── Responding to an Attack (Phase 19.7) ───────────────────────────────
//
// Everything a defender's response decides, from the Attack card's frozen
// snapshot and the defender's current defenses: which executed Tests reach
// them (directly or through an area's final coverage), each Test as
// corrected (target, location, Attack Modifier) re-judged from its
// original roll, the response penalties in order, the opposition, and the
// damage each scenario would cost. Pure: the dice are supplied, nothing is
// written, and the snapshot is never changed.
//
// Penalties (CU1 p.22, the packet's sequence): Evade takes −10 per earlier
// attempted response; Parry −10 per earlier Evade and per earlier lost
// Parry (a passed Parry that loses the opposition is lost); a named
// response takes none, and counts as an earlier attempt for Evade. Before
// rolling, an unresolved earlier Parry makes a later Parry's target a range.
//
// Opposition: a failed response loses; against a standing miss a passed
// response wins (and never turns the miss into a hit). Otherwise critical
// precedence (an ordinary success never beats a critical hit), then
// Degrees of Success, then the Characteristic modifiers, then a D10
// roll-off repeated until the dice differ. A Resistance response has no
// opposition: it is decided by its own Test, and never negates the hit.

export type MethodKind = "evade" | "parry" | "named";

export type ResponseMethod = {
  // "evade", "parry", or a named response's id.
  id: string;
  kind: MethodKind;
  // The response a delivery links to (Evasion's id, or the named one).
  responseId: string;
  resolution: "opposed" | "resistance";
  label: string;
  // The defender's prepared Test with its permitted bonus, or null when it
  // doesn't resolve now.
  value: number | null;
  contributions: { label: string; value: number }[];
  characteristicModifier: number | null;
  critical: CriticalBands;
};

// The responses an execution's frozen rules allow, in button order: Evade
// (Evasion with AGI) and Parry (Evasion with WFM) where its Attack type and
// authored restriction allow each, then each named response with at least
// one Test option. A disabled Evasion offers neither, by any path.
export type LegalMethod = { id: string; kind: MethodKind; responseId: string; name: string | null };

export function legalMethods(snapshot: Pick<ResolutionSnapshot, "responses">): LegalMethod[] {
  const out: LegalMethod[] = [];
  const evasion = snapshot.responses.evasion;
  if (evasion.state === "default" || evasion.state === "override") {
    if (evasion.characteristics.includes("agi")) out.push({ id: "evade", kind: "evade", responseId: EVASION_RESPONSE_ID, name: null });
    if (evasion.characteristics.includes("wfm")) out.push({ id: "parry", kind: "parry", responseId: EVASION_RESPONSE_ID, name: null });
  }
  for (const response of snapshot.responses.named) {
    if (response.options.length) out.push({ id: `named:${response.id}`, kind: "named", responseId: response.id, name: response.name });
  }
  return out;
}

// ── Penalties ────────────────────────────────────────────────────────────

export type PriorAttempt = { kind: MethodKind; won: boolean | null };

export const RESPONSE_PENALTY = -10;

// A response's penalty from the attempts before it: a range while an
// earlier Parry is unresolved (low: all such lost, high: all won).
// Never −0: a penalty of none reads and compares as 0.
const tens = (count: number) => (count === 0 ? 0 : count * RESPONSE_PENALTY);

export function responsePenalty(kind: MethodKind, prior: readonly PriorAttempt[]): { low: number; high: number } {
  if (kind === "named") return { low: 0, high: 0 };
  if (kind === "evade") return { low: tens(prior.length), high: tens(prior.length) };
  const evades = prior.filter((p) => p.kind === "evade").length;
  const lost = prior.filter((p) => p.kind === "parry" && p.won === false).length;
  const open = prior.filter((p) => p.kind === "parry" && p.won === null).length;
  return { low: tens(evades + lost + open), high: tens(evades + lost) };
}

// ── Opposition ───────────────────────────────────────────────────────────

export type Side = { success: boolean; critical: boolean; degrees: number; modifier: number | null };

export type OppositionReason = "failed" | "miss" | "criticalHit" | "critical" | "degrees" | "modifier" | "rolloff" | "resisted";

export type Opposition = { won: boolean; reason: OppositionReason; rolloff: { attack: number; defense: number }[] };

export const MAX_ROLLOFFS = 20;

export async function oppose(attack: Side & { hit: boolean }, response: Side, d10: () => Promise<number>): Promise<Opposition> {
  const result = (won: boolean, reason: OppositionReason, rolloff: Opposition["rolloff"] = []): Opposition => ({ won, reason, rolloff });
  if (!response.success) return result(false, "failed");
  if (!attack.hit) return result(true, "miss");
  if (attack.critical !== response.critical) return result(response.critical, response.critical ? "critical" : "criticalHit");
  if (attack.degrees !== response.degrees) return result(response.degrees > attack.degrees, "degrees");
  if (attack.modifier !== null && response.modifier !== null && attack.modifier !== response.modifier) return result(response.modifier > attack.modifier, "modifier");
  const rolls: Opposition["rolloff"] = [];
  for (let i = 0; i < MAX_ROLLOFFS; i++) {
    const roll = { attack: await d10(), defense: await d10() };
    rolls.push(roll);
    if (roll.attack !== roll.defense) return result(roll.defense > roll.attack, "rolloff", rolls);
  }
  // Never reached with real dice; a stalemate keeps the hit.
  return result(false, "rolloff", rolls);
}

// ── Rows ─────────────────────────────────────────────────────────────────

// One row's edits in the dialog: whether it is responded to, how, and its
// corrections. `target` is the corrected target's token UUID; `location`
// a location key chosen on the defender (null: the recorded or derived one).
export type RowDraft = {
  test: number;
  selected: boolean;
  method: string;
  target: string | null;
  location: string | null;
  attackModifier: number;
  responseModifier: number;
};

export type LocationSource = "recorded" | "digits" | "called" | "chosen" | "blast" | "choose" | "manual";

export type RowLocation = { key: string | null; label: string | null; source: LocationSource };

export type AttackFacts = { hit: boolean; critical: boolean; degrees: number; tn: number; fallback: boolean };

export type RowFacts = {
  test: ResolvedTest;
  original: AttackFacts & { target: string | null };
  corrected: AttackFacts & { target: string | null };
  adjusted: boolean;
  redirected: boolean;
  // How the row reaches the defender as corrected: a direct target, an
  // area's final coverage, or not at all.
  exposure: "direct" | "area" | null;
  // Reaches the defender as it stands (an unopposed hit if not responded to).
  own: boolean;
  // What it costs the defender if it lands, in firing order (hits, then
  // area parts); empty when no damage was rolled.
  events: DamageEvent[];
  location: RowLocation;
  damage: { total: number | null; pierce: number | null };
  // The area's zone for the defender, when an area reaches them.
  zone: "kill" | "blast" | "area" | null;
};

export type DefenderView = {
  ref: RecipientRef;
  state: DefenderState;
  anatomy: Readonly<Record<string, AnatomyLocation>> | null;
};

const FACES: Record<string, number> = { d5: 5, d10: 10 };

export function hitRules(hit: ResolvedHit): Record<string, number | true> {
  return Object.fromEntries((hit.rules ?? []).map((r) => [r.id, r.value ?? true]));
}

export function damageEvent(test: ResolvedTest, hit: ResolvedHit, place: { location: string | "leastArmored" | null; zone: DamageEvent["zone"]; amount: number | null; part: number | null }): DamageEvent | null {
  if (!hit.damage) return null;
  const types = hit.damage.types.filter(isDamageType) as DamageType[];
  return {
    key: `${test.test}.${hit.hit}${place.part !== null ? `.${place.part}` : ""}`,
    test: test.test,
    hit: hit.hit,
    part: place.part,
    damage: place.amount ?? hit.damage.total,
    dice: [...hit.damage.dice],
    faces: FACES[hit.die ?? "d10"] ?? 10,
    pierce: hit.damage.pierce,
    types: types.length ? types : ["universal"],
    rules: hitRules(hit),
    bonus: hit.damage.specialDamage,
    kinetic: hit.kinetic ?? null,
    location: place.location,
    zone: place.zone,
  };
}

// The Test re-judged from its original roll against the corrected target
// number, keeping its critical bands, Called Shot fallback and automatic
// result. Uncorrected, the recorded facts stand exactly.
export function correctedFacts(snapshot: ResolutionSnapshot, test: ResolvedTest, modifier: number): AttackFacts {
  if (modifier === 0) return { hit: test.hit, critical: test.critical, degrees: test.degrees, tn: test.tn, fallback: false };
  const bands = snapshot.opposition?.critical ?? DEFAULT_CRITICAL;
  const result = resolveAttackTest(test.roll, { ordinary: (test.ordinary ?? test.tn) + modifier, target: test.tn + modifier, called: !!test.called }, bands, snapshot.opposition?.characteristicModifier ?? null, !!test.automatic);
  return { hit: result.hit, critical: result.critical, degrees: result.degrees, tn: test.tn + modifier, fallback: result.fallback };
}

// Where a row lands on the defender: a location chosen in the dialog; the
// recorded one when the target is unchanged; else the roll's reversed
// digits (or a Called Shot's label) read on the defender's own anatomy.
// A critical hit's location is the attacker's choice: chosen here.
function rowLocation(test: ResolvedTest, draft: RowDraft, facts: AttackFacts, defender: DefenderView): RowLocation {
  const known = (key: string | null | undefined) => (key ? (defender.state.locations.find((l) => l.key === key) ?? null) : null);
  if (draft.location) {
    const chosen = known(draft.location);
    if (chosen) return { key: chosen.key, label: chosen.label, source: "chosen" };
  }
  const same = draft.target === test.target;
  const at = test.location;
  if (same && at && (at.kind === "resolved" || at.kind === "called") && known(at.key)) {
    const found = known(at.key)!;
    return { key: found.key, label: found.label, source: at.kind === "resolved" ? "recorded" : "called" };
  }
  if (facts.critical && facts.hit) return { key: null, label: null, source: "choose" };
  if (test.called && !facts.fallback && at?.kind === "called") {
    const key = locationKeyOf(defender.anatomy, at.label);
    const found = known(key);
    return found ? { key: found.key, label: found.label, source: "called" } : { key: null, label: at.label, source: "manual" };
  }
  const digits = test.digits ?? (at?.kind === "reversed" ? at.digits : reversedDigits(test.roll));
  const read = resolveHitLocation(defender.anatomy, digits);
  const found = read.kind === "resolved" ? known(read.key) : null;
  return found ? { key: found.key, label: found.label, source: "digits" } : { key: null, label: null, source: "manual" };
}

const hasArea = (snapshot: ResolutionSnapshot, test: number, hit: number) => snapshot.areas.some((a) => a.test === test && a.hit === hit);

export function rowFacts(snapshot: ResolutionSnapshot, draft: RowDraft, defender: DefenderView): RowFacts | null {
  const test = snapshot.tests.find((t) => t.test === draft.test);
  if (!test) return null;
  const me = defender.ref.tokenUuid;
  const corrected = correctedFacts(snapshot, test, draft.attackModifier);
  const location = rowLocation(test, draft, corrected, defender);
  const direct = test.hits.filter((h) => !hasArea(snapshot, test.test, h.hit));
  const events: DamageEvent[] = [];
  let zone: RowFacts["zone"] = null;
  // Hits without an area reach the defender as the corrected target.
  for (const hit of direct) {
    const e = damageEvent(test, hit, { location: location.key, zone: null, amount: null, part: null });
    if (e) events.push(e);
  }
  // Hits with an area reach whoever its final coverage caught, each part
  // once, at its zone's amount; Blast and Kill strike the least armored.
  let covered = false;
  for (const area of snapshot.areas.filter((a) => a.test === test.test)) {
    const mine = area.recipients.find((r) => r.target === me);
    if (!mine) continue;
    covered = true;
    zone = mine.zone;
    const hit = test.hits.find((h) => h.hit === area.hit);
    if (!hit) continue;
    const explosive = mine.zone === "kill" || mine.zone === "blast";
    const e = damageEvent(test, hit, { location: explosive ? "leastArmored" : location.key, zone: mine.zone, amount: mine.amount, part: area.part });
    if (e) events.push(e);
  }
  const onMe = draft.target === me && direct.length > 0;
  const exposure: RowFacts["exposure"] = covered ? "area" : onMe ? "direct" : null;
  return {
    test,
    original: { target: test.target, hit: test.hit, critical: test.critical, degrees: test.degrees, tn: test.tn, fallback: false },
    corrected: { ...corrected, target: draft.target },
    adjusted: draft.attackModifier !== 0,
    redirected: draft.target !== test.target,
    exposure,
    own: covered || (onMe && corrected.hit),
    events,
    location: covered && events.every((e) => e.location === "leastArmored") ? { key: null, label: null, source: "blast" } : location,
    damage: {
      total: events.length ? events.reduce((sum, e) => sum + e.damage, 0) : null,
      pierce: events.length ? Math.max(...events.map((e) => e.pierce)) : null,
    },
    zone,
  };
}

// Whether a row starts selected: the defender's own hits and exposures.
export const defaultSelected = (facts: RowFacts): boolean => facts.own;

// The rows a defender sees: every executed Test in firing order.
export function initialDrafts(snapshot: ResolutionSnapshot, defender: DefenderView, method: string): RowDraft[] {
  return snapshot.tests.map((t) => {
    const draft: RowDraft = { test: t.test, selected: false, method, target: t.target, location: null, attackModifier: 0, responseModifier: 0 };
    const facts = rowFacts(snapshot, draft, defender);
    return { ...draft, selected: !!facts && defaultSelected(facts) };
  });
}

// ── Planning: target numbers before the roll ─────────────────────────────

export type PlannedResponse = { test: number; method: ResponseMethod; low: number | null; high: number | null; penalty: { low: number; high: number } };

export function planResponses(drafts: readonly RowDraft[], methods: ReadonlyMap<string, ResponseMethod>, situational: number): PlannedResponse[] {
  const prior: PriorAttempt[] = [];
  const out: PlannedResponse[] = [];
  for (const draft of drafts) {
    if (!draft.selected) continue;
    const method = methods.get(draft.method);
    if (!method) continue;
    const penalty = responsePenalty(method.kind, prior);
    const base = method.value === null ? null : method.value + situational + draft.responseModifier;
    out.push({ test: draft.test, method, low: base === null ? null : base + penalty.low, high: base === null ? null : base + penalty.high, penalty });
    prior.push({ kind: method.kind, won: null });
  }
  return out;
}

// ── Projections ──────────────────────────────────────────────────────────

export type RowTaken = { costs: EventCost[]; shieldLost: number; woundsLost: number; special: boolean; problem: boolean; possible: boolean };

export type Projection = {
  current: DefenderState;
  fail: DefenderState;
  succeed: DefenderState;
  failRows: number[];
  succeedRows: number[];
  taken: (RowTaken | null)[];
};

const takenOf = (costs: EventCost[], possible: boolean): RowTaken => ({
  costs,
  shieldLost: costs.reduce((s, c) => s + c.shieldLost, 0),
  woundsLost: costs.reduce((s, c) => s + c.woundsLost, 0),
  special: costs.some((c) => c.special !== null),
  problem: costs.some((c) => c.problem !== null),
  possible,
});

// Current pools; every selected row plus the remaining own hits if every
// response fails; only the unopposed own hits if every one succeeds. Each
// row's Taken is its cost landing after the earlier selected responses
// succeeded (earlier unopposed hits still spent the pools). Independent
// state copies: Taken cells are never summed into a scenario.
export function project(state: DefenderState, rows: readonly (RowFacts | null)[], drafts: readonly RowDraft[]): Projection {
  let fail = state;
  let succeed = state;
  const failRows: number[] = [];
  const succeedRows: number[] = [];
  const taken = rows.map((facts, i) => {
    if (!facts) return null;
    const draft = drafts[i]!;
    const cost = facts.events.length ? resolveSequence(succeed, facts.events) : null;
    if (draft.selected || facts.own) {
      fail = resolveSequence(fail, facts.events).end;
      failRows.push(facts.test.test);
    }
    if (facts.own && !draft.selected && cost) {
      succeed = cost.end;
      succeedRows.push(facts.test.test);
    } else if (facts.own && !draft.selected) succeedRows.push(facts.test.test);
    return cost ? takenOf(cost.costs, !facts.own) : null;
  });
  return { current: state, fail, succeed, failRows, succeedRows, taken };
}

// ── Rolling ──────────────────────────────────────────────────────────────

export type ResponseDice = { d100(): Promise<number>; d10(): Promise<number> };

export type ResponseAttempt = {
  method: string;
  kind: MethodKind;
  responseId: string;
  resolution: "opposed" | "resistance";
  label: string;
  base: number;
  situational: number;
  modifier: number;
  penalty: number;
  tn: number;
  roll: number;
  success: boolean;
  critical: boolean;
  degrees: number;
  characteristicModifier: number | null;
  opposition: Opposition;
};

export type ResponseOutcome = "evaded" | "parried" | "avoided" | "resisted" | "unresisted" | "hit" | "miss" | "unopposed";

export type RespondedRow = {
  test: number;
  facts: RowFacts;
  attempt: ResponseAttempt | null;
  outcome: ResponseOutcome;
  // Still reaches the defender after the responses.
  lands: boolean;
};

const outcomeOf = (facts: RowFacts, attempt: ResponseAttempt | null): { outcome: ResponseOutcome; lands: boolean } => {
  // An area's exposure stands without a hit: only a response removes it.
  // Responding to a Test aimed at someone else takes it on (the studies'
  // "takes these shots if the Evasions fail").
  const reaches = facts.exposure === "area" || ((facts.exposure === "direct" || attempt !== null) && facts.corrected.hit);
  if (!attempt) return { outcome: reaches ? "unopposed" : "miss", lands: reaches };
  if (attempt.resolution === "resistance") return { outcome: !reaches ? "miss" : attempt.opposition.won ? "resisted" : "unresisted", lands: reaches };
  if (!reaches) return { outcome: "miss", lands: false };
  if (!attempt.opposition.won) return { outcome: "hit", lands: true };
  return { outcome: attempt.kind === "evade" ? "evaded" : attempt.kind === "parry" ? "parried" : "avoided", lands: false };
};

// The selected rows in firing order, each rolled once with the penalties
// its actual predecessors earned; every other row on the defender kept as
// it stands (unopposed or missed). A row whose method doesn't resolve is
// never rolled: the caller refuses the submission first.
export async function rollResponses(
  snapshot: ResolutionSnapshot,
  rows: readonly (RowFacts | null)[],
  drafts: readonly RowDraft[],
  methods: ReadonlyMap<string, ResponseMethod>,
  situational: number,
  dice: ResponseDice,
): Promise<RespondedRow[]> {
  const prior: PriorAttempt[] = [];
  const out: RespondedRow[] = [];
  const attackModifier = snapshot.opposition?.characteristicModifier ?? null;
  for (let i = 0; i < rows.length; i++) {
    const facts = rows[i];
    const draft = drafts[i]!;
    if (!facts) continue;
    const method = draft.selected ? methods.get(draft.method) : undefined;
    let attempt: ResponseAttempt | null = null;
    if (method && method.value !== null) {
      const penalty = responsePenalty(method.kind, prior).high;
      const tn = method.value + situational + draft.responseModifier + penalty;
      const roll = await dice.d100();
      const judged = resolveAttackTest(roll, { ordinary: tn, target: tn, called: false }, method.critical, method.characteristicModifier);
      const side: Side = { success: judged.outcome === "success", critical: judged.critical, degrees: judged.degrees, modifier: method.characteristicModifier };
      // An area exposure whose aim missed has no successful roll to beat.
      const standing = facts.exposure === "area" ? { hit: true, critical: facts.corrected.hit && facts.corrected.critical, degrees: facts.corrected.hit ? facts.corrected.degrees : 0 } : facts.corrected;
      const opposition = method.resolution === "resistance"
        ? { won: side.success, reason: side.success ? ("resisted" as const) : ("failed" as const), rolloff: [] }
        : await oppose({ success: standing.hit, hit: standing.hit, critical: standing.critical, degrees: standing.degrees, modifier: attackModifier }, side, dice.d10);
      attempt = {
        method: method.id,
        kind: method.kind,
        responseId: method.responseId,
        resolution: method.resolution,
        label: method.label,
        base: method.value,
        situational,
        modifier: draft.responseModifier,
        penalty,
        tn,
        roll,
        success: side.success,
        critical: side.critical,
        degrees: side.degrees,
        characteristicModifier: method.characteristicModifier,
        opposition,
      };
      prior.push({ kind: method.kind, won: opposition.won });
    }
    const reaches = facts.exposure !== null;
    if (!attempt && !reaches) continue;
    out.push({ test: facts.test.test, facts, attempt, ...outcomeOf(facts, attempt) });
  }
  return out;
}
