import { type ConsequenceOutcome, type EmbeddedConsequence, type EmbeddedState, ingestConsequences } from "../embedded-objects.js";
import { type DamageEvent, type DefenderState, type EventCost, type SequenceResult, resolveSequence } from "./damage-engine.js";
import type { ConfirmedEvent } from "./deliveries.js";
import { type ResolutionSnapshot, hitConsequence } from "./resolution.js";
import { type DefenderView, type ResponseOutcome, type RespondedRow, type RowDraft, type RowLocation, rowFacts } from "./responses.js";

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
// row in firing order, never merged.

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
  round: { name: string | null; standard: boolean; position: number | null } | null;
};

export type DamageDraft = { key: string; selected: boolean; location: string | null };

const labelled = (rows: Omit<DamageRow, "label">[]): DamageRow[] => {
  const perTest = new Map<number, number>();
  for (const row of rows) perTest.set(row.test, (perTest.get(row.test) ?? 0) + 1);
  return rows.map((row) => ({ ...row, label: perTest.get(row.test)! > 1 ? `${row.test}.${row.part ?? row.hit}` : String(row.test) }));
};

function rowsOf(snapshot: ResolutionSnapshot, test: number, events: readonly DamageEvent[], location: RowLocation, status: DamageStatus, checked: boolean): Omit<DamageRow, "label">[] {
  const resolved = snapshot.tests.find((t) => t.test === test);
  return events.map((event) => {
    const hit = resolved?.hits.find((h) => h.hit === event.hit);
    return {
      key: event.key,
      test,
      hit: event.hit,
      part: event.part,
      status,
      checked,
      event,
      location: event.location === "leastArmored" ? { key: null, label: null, source: "blast" } : location,
      fixed: event.location === "leastArmored",
      round: hit ? { name: hit.round.name, standard: hit.round.standard, position: hit.round.position } : null,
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
    const status: DamageStatus = facts.exposure === "area" && !facts.corrected.hit ? "area" : facts.corrected.hit ? "hit" : "miss";
    out.push(...rowsOf(snapshot, test.test, facts.events, facts.location, status, facts.own));
  }
  return labelled(out);
}

// From a response card: its rows as the response left them.
export function responseDamageRows(snapshot: ResolutionSnapshot, rows: readonly RespondedRow[]): DamageRow[] {
  return labelled(rows.flatMap((r) => rowsOf(snapshot, r.test, r.facts.events, r.facts.location, r.outcome, r.lands)));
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

// Each applied hit's embedded-object consequence, once per hit: an area
// hit's parts are one contribution, intercepted only if every part was,
// with the Wounds all its parts took.
export function damageConsequences(snapshot: ResolutionSnapshot, plan: DamagePlan, recipient: string, messageId: string | null): EmbeddedConsequence[] {
  const byHit = new Map<string, { test: number; hit: number; intercepted: boolean; wounds: number }>();
  for (const { row, cost } of applied(plan)) {
    const key = `${row.test}.${row.hit}`;
    const prior = byHit.get(key);
    byHit.set(key, { test: row.test, hit: row.hit, intercepted: (prior?.intercepted ?? true) && cost.intercepted, wounds: (prior?.wounds ?? 0) + cost.woundsLost });
  }
  return [...byHit.values()].flatMap((h) => {
    const consequence = hitConsequence(snapshot, { test: h.test, hit: h.hit, recipient, status: "confirmed", hitConfirmed: true, shieldIntercepted: h.intercepted, woundDamage: h.wounds, messageId });
    return consequence ? [consequence] : [];
  });
}

export type EmbeddedPreview = { key: string; test: number; hit: number; outcome: ConsequenceOutcome; supercombines: { dice: number; weapon: string }[] };

// What lodging would do, from the recipient's current records, without
// consuming anything: per hit its outcome and any Supercombine it would
// trigger (rolled only when applied, so its damage is contingent).
export function previewEmbedded(state: EmbeddedState, consequences: readonly EmbeddedConsequence[]): EmbeddedPreview[] {
  const change = ingestConsequences(state, consequences);
  return change.outcomes.flatMap((outcome) => {
    const consequence = consequences.find((c) => `${c.provenance.executionId}/${c.provenance.testIndex}/${c.provenance.hitIndex}` === outcome.key);
    if (!consequence || outcome.outcome === "none") return [];
    return [{
      key: outcome.key,
      test: consequence.provenance.testIndex,
      hit: consequence.provenance.hitIndex,
      outcome,
      supercombines: outcome.events.map((id) => ({ dice: change.events[id]!.dice, weapon: change.events[id]!.weapon })),
    }];
  });
}

// Whether what was reviewed still holds: the same costs per hit and pools
// (sameResult), and the same embedded outcomes, Supercombines included.
export function sameEmbedded(a: readonly EmbeddedPreview[], b: readonly EmbeddedPreview[]): boolean {
  const shape = (p: readonly EmbeddedPreview[]) => JSON.stringify(p.map((x) => [x.key, x.outcome.outcome, x.outcome.reason, x.outcome.kind, x.supercombines.map((s) => s.dice)]));
  return shape(a) === shape(b);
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
