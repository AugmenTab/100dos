import { type ConsequenceOutcome, type EmbeddedConsequence, type EmbeddedState, appliedEmbedded, consequenceKey, ingestConsequences } from "../embedded-objects.js";
import { type DamageEvent, type DefenderState, type EventCost, type SequenceResult, resolveSequence } from "./damage-engine.js";
import type { ConfirmedEvent } from "./deliveries.js";
import { type ResolutionSnapshot, appliedConsequence } from "./resolution.js";
import { type DefenderView, type ResponseOutcome, type RespondedRow, type RowDraft, type RowFacts, type RowLocation, eventLands, rowFacts } from "./responses.js";

// ── Apply Damage (Phase 19.8), pure ─────────────────────────────────────
//
// One recipient's damage rows from either card, and what an explicit
// ordered selection of them costs from that recipient's current defenses:
// the form's figures, its consequences and the final revalidation all come
// from `planDamage`. No dice, chat or writes.
//
// From the Attack card no defense is assumed: the recipient's executed
// damage rows, its actual hits and area exposures checked. From a response
// card the rows are that response's corrected facts: attempted defenses
// (even successful), misses and unopposed hits, only what still lands
// checked. Either way each damage-bearing child (hit, area part) is its own
// row in the Test's original child order, never merged, and another
// recipient's child is never one of them.

export type DamageStatus = ResponseOutcome | "area";

export type DamageRow = {
  // The event key: "test.hit" or "test.hit.part".
  key: string;
  test: number;
  hit: number;
  part: number | null;
  // Shown as "#3", or "#3.2" when one Test carries several rows.
  label: string;
  status: DamageStatus;
  checked: boolean;
  event: DamageEvent;
  location: RowLocation;
  // Blast and Kill strike the least armored location: not correctable.
  fixed: boolean;
  round: { name: string | null; abbreviation?: string; standard: boolean; position: number | null } | null;
  // The weighted Outcome the hit became, if any.
  outcome: string | null;
};

export type DamageDraft = { key: string; selected: boolean; location: string | null };

const labelled = (rows: Omit<DamageRow, "label">[]): DamageRow[] => {
  const perTest = new Map<number, number>();
  for (const row of rows) perTest.set(row.test, (perTest.get(row.test) ?? 0) + 1);
  return rows.map((row) => ({ ...row, label: perTest.get(row.test)! > 1 ? `${row.test}.${row.part ?? row.hit}` : String(row.test) }));
};

// One row per event. An area part's status is "area" when the Test itself
// missed (its coverage stands regardless); a direct child's is the Test's.
function rowsOf(snapshot: ResolutionSnapshot, facts: RowFacts, status: (event: DamageEvent) => DamageStatus, checked: (event: DamageEvent) => boolean): Omit<DamageRow, "label">[] {
  return facts.events.map((event) => {
    const hit = facts.test.hits.find((h) => h.hit === event.hit);
    return {
      key: event.key,
      test: facts.test.test,
      hit: event.hit,
      part: event.part,
      status: status(event),
      checked: checked(event),
      event,
      location: event.location === "leastArmored" ? { key: null, label: null, source: "blast" } : facts.location,
      fixed: event.location === "leastArmored",
      round: hit ? { name: hit.round.name, ...(hit.round.abbreviation ? { abbreviation: hit.round.abbreviation } : {}), standard: hit.round.standard, position: hit.round.position } : null,
      outcome: hit?.outcome ?? null,
    };
  });
}

// From the Attack card: this recipient's executed damage rows as fired,
// no defense assumed. A miss aimed at them is listed (unchecked) so it can
// be corrected; another recipient's damage never is.
export function attackDamageRows(snapshot: ResolutionSnapshot, defender: DefenderView): DamageRow[] {
  const out: Omit<DamageRow, "label">[] = [];
  for (const test of snapshot.tests) {
    const draft: RowDraft = { test: test.test, selected: false, method: "", target: test.target, location: null, attackModifier: 0, responseModifier: 0 };
    const facts = rowFacts(snapshot, draft, defender);
    if (!facts || facts.exposure === null || facts.events.length === 0) continue;
    const hit = facts.corrected.hit;
    out.push(...rowsOf(snapshot, facts, (e) => (e.zone !== null && !hit ? "area" : hit ? "hit" : "miss"), (e) => eventLands(facts, e)));
  }
  return labelled(out);
}

// From a response card: its rows as the response left them; within a row
// that still lands, a direct child the corrected Test missed doesn't.
export function responseDamageRows(snapshot: ResolutionSnapshot, rows: readonly RespondedRow[]): DamageRow[] {
  return labelled(rows.flatMap((r) => rowsOf(snapshot, r.facts, () => r.outcome, (e) => r.lands && eventLands(r.facts, e))));
}

export const initialDamageDrafts = (rows: readonly DamageRow[]): DamageDraft[] => rows.map((r) => ({ key: r.key, selected: r.checked, location: null }));

// The event a row applies as drafted: its corrected location, if any.
export function draftedEvent(row: DamageRow, draft: DamageDraft | undefined): DamageEvent {
  if (row.fixed || !draft?.location) return row.event;
  return { ...row.event, location: draft.location };
}

export type DamagePlan = {
  result: SequenceResult;
  // Each selected row's cost, by key; absent when excluded.
  costs: Map<string, EventCost>;
  selected: DamageRow[];
  // Selected rows whose location is unresolved or carries no DR.
  problems: string[];
};

// The checked rows in firing order, each from the state the previous left.
export function planDamage(state: DefenderState, rows: readonly DamageRow[], drafts: readonly DamageDraft[]): DamagePlan {
  const byKey = new Map(drafts.map((d) => [d.key, d] as const));
  const selected = rows.filter((r) => byKey.get(r.key)?.selected);
  const result = resolveSequence(state, selected.map((r) => draftedEvent(r, byKey.get(r.key))));
  const costs = new Map(result.costs.map((c) => [c.key, c] as const));
  return { result, costs, selected, problems: result.costs.filter((c) => c.problem !== null).map((c) => c.key) };
}

// ── Consequences ─────────────────────────────────────────────────────────

const applied = (plan: DamagePlan) => plan.selected.flatMap((row) => {
  const cost = plan.costs.get(row.key);
  return cost && cost.problem === null ? [{ row, cost }] : [];
});

// The confirmed hit and damage events the selection establishes: every
// applied row is a hit; one that took Wounds is damage. An excluded or
// unresolved row is neither.
export function damageEvents(plan: DamagePlan, target: string): ConfirmedEvent[] {
  return applied(plan).flatMap(({ row, cost }) => {
    const round = row.round?.position ?? null;
    const hit: ConfirmedEvent = { kind: "hit", test: row.test, hit: row.hit, target, round };
    return cost.woundsLost > 0 ? [hit, { kind: "damage", test: row.test, hit: row.hit, target, round }] : [hit];
  });
}

export type RowConsequence = { row: string; consequence: EmbeddedConsequence };

// Each applied row's embedded-object consequence, on the recipient it
// reached: its own child and area part, the location it actually struck
// on the recipient's current anatomy (a corrected one included), its own
// interception and the Wounds it alone took. Never summed across parts.
export function damageConsequences(snapshot: ResolutionSnapshot, plan: DamagePlan, recipient: string, anatomySource: string | null, messageId: string | null): RowConsequence[] {
  return applied(plan).flatMap(({ row, cost }) => {
    const location = cost.location && anatomySource ? { sourceItemId: anatomySource, locationId: cost.location.key, label: cost.location.label } : null;
    const consequence = appliedConsequence(snapshot, { test: row.test, hit: row.hit, part: row.part, recipient, location, shieldIntercepted: cost.intercepted, woundDamage: cost.woundsLost, messageId });
    return consequence ? [{ row: row.key, consequence }] : [];
  });
}

export type EmbeddedPreview = { row: string; key: string; test: number; hit: number; outcome: ConsequenceOutcome; supercombines: { dice: number; weapon: string }[] };

// What lodging would do, from the recipient's current records, without
// consuming anything: per row its outcome and any Supercombine it would
// trigger (rolled only when applied, so its damage is contingent).
export function previewEmbedded(state: EmbeddedState, consequences: readonly RowConsequence[]): EmbeddedPreview[] {
  const change = ingestConsequences(state, consequences.map((c) => c.consequence));
  return change.outcomes.flatMap((outcome) => {
    const found = consequences.find((c) => consequenceKey(c.consequence.provenance) === outcome.key);
    if (!found || outcome.outcome === "none") return [];
    return [{
      row: found.row,
      key: outcome.key,
      test: found.consequence.provenance.testIndex,
      hit: found.consequence.provenance.hitIndex,
      outcome,
      supercombines: outcome.events.map((id) => ({ dice: change.events[id]!.dice, weapon: change.events[id]!.weapon })),
    }];
  });
}

// Whether what was reviewed still holds: the same costs per hit and pools
// (sameResult), and the same embedded outcomes, Supercombines included.
export function sameEmbedded(a: readonly EmbeddedPreview[], b: readonly EmbeddedPreview[]): boolean {
  const shape = (p: readonly EmbeddedPreview[]) => JSON.stringify(p.map((x) => [x.row, x.key, x.outcome.outcome, x.outcome.reason, x.outcome.kind, x.supercombines.map((s) => s.dice)]));
  return shape(a) === shape(b);
}

// ── Supercombine: where the sequence pauses ─────────────────────────────

// The selected rows split at each row whose lodging triggers a
// Supercombine: that row ends a stage, its detonation is rolled and
// resolved, and the next stage starts from the state it actually left.
export function damageStages(selected: readonly DamageRow[], preview: readonly EmbeddedPreview[]): DamageRow[][] {
  const triggers = new Set(preview.filter((p) => p.supercombines.length > 0).map((p) => p.row));
  const stages: DamageRow[][] = [[]];
  for (const row of selected) {
    stages[stages.length - 1]!.push(row);
    if (triggers.has(row.key)) stages.push([]);
  }
  return stages.filter((s) => s.length > 0);
}

// The embedded state a stage's lodging would leave, for previewing the
// next stage from it (pure).
export function afterLodging(state: EmbeddedState, consequences: readonly RowConsequence[]): EmbeddedState {
  return appliedEmbedded(state, ingestConsequences(state, consequences.map((c) => c.consequence)));
}

// A Supercombine's detonation as a damage event: its X D10 as rolled,
// ignoring Armor, Blast 1 m (the least armored location), no Pierce.
export function supercombineEvent(trigger: { test: number; hit: number }, index: number, dice: readonly number[]): DamageEvent {
  return {
    key: `${trigger.test}.${trigger.hit}.x${index + 1}`,
    test: trigger.test,
    hit: trigger.hit,
    part: null,
    damage: dice.reduce((a, b) => a + b, 0),
    dice: [...dice],
    faces: 10,
    pierce: 0,
    types: ["universal"],
    rules: { blast: 1 },
    bonus: 0,
    kinetic: null,
    location: "leastArmored",
    zone: "blast",
    ignoresArmor: true,
  };
}

// The writes a result needs: each shield source whose Integrity changed
// (from, to), and Wounds and Temporary Wounds when they changed.
export type DamageWrites = {
  shields: { itemId: string; from: number; to: number }[];
  wounds: { from: number; to: number } | null;
  temp: { from: number; to: number } | null;
};

export function damageWrites(result: SequenceResult): DamageWrites {
  const shields = result.start.shields.flatMap((s, i) => {
    const after = result.end.shields[i]!;
    return after.integrity !== s.integrity ? [{ itemId: s.id, from: s.integrity, to: after.integrity }] : [];
  });
  return {
    shields,
    wounds: result.end.wounds !== result.start.wounds ? { from: result.start.wounds, to: result.end.wounds } : null,
    temp: result.end.temp !== result.start.temp ? { from: result.start.temp, to: result.end.temp } : null,
  };
}

// ── For the GM to adjudicate (not applied) ──────────────────────────────

export type Adjudication = { kind: "hardlight"; dice: number } | { kind: "naturalArmor"; natural: number } | { kind: "hardHead"; toughness: number };

// Rules with data on the event or the recipient that this calculation
// doesn't apply, only where they affect this hit: Hardlight on a die that
// rolled its maximum (its extra D10 wasn't rolled), and a Headshot that
// struck the Head of a recipient with Natural Armor there (halved by a
// Headshot) or with Hard-Head (keeps half the TOU Mod).
export function adjudications(event: DamageEvent, cost: EventCost | null, state: DefenderState): Adjudication[] {
  const out: Adjudication[] = [];
  const maxima = event.dice.filter((d) => d === event.faces).length;
  if (event.rules["hardlight"] !== undefined && maxima > 0) out.push({ kind: "hardlight", dice: maxima });
  if (cost?.headshot && cost.location) {
    const at = state.locations.find((l) => l.key === cost.location!.key);
    if (at?.natural) out.push({ kind: "naturalArmor", natural: at.natural });
    if (state.hardHead && at) out.push({ kind: "hardHead", toughness: at.toughness });
  }
  return out;
}
