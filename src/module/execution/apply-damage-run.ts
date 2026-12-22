import type { DeliveryLine } from "../chat/action-card-view.js";
import type { ConsequenceOutcome, EmbeddedConsequence, EmbeddedState } from "../embedded-objects.js";
import {
  type DamageDraft,
  type DamagePlan,
  type DamageRow,
  type DamageWrites,
  type EmbeddedPreview,
  damageConsequences,
  damageEvents,
  damageStages,
  damageWrites,
  planDamage,
  previewEmbedded,
  sameEmbedded,
  supercombineEvent,
} from "./apply-damage.js";
import { type Area, type Candidate, coverage } from "./area.js";
import { type DefenderState, type EventCost, type SequenceResult, resolveSequence, sameResult } from "./damage-engine.js";
import type { ConfirmedEvent } from "./deliveries.js";
import type { ResolutionSnapshot } from "./resolution.js";

// ── Applying damage, step by step (Phase 19.8) ─────────────────────────
//
// The one click, as an ordered run against ports the dialog supplies (the
// executors, Rolls and chat in Foundry; fixed values in tests). Inside the
// recipient's lane: re-read, recompute the reviewed selection, and refuse
// with nothing written if it differs. Then per stage (the rows up to and
// including one whose lodging triggers a Supercombine): shields, then
// Wounds, then lodged objects; each triggered Supercombine is rolled once,
// kept, and resolved on the recipient from the state as it now stands and
// on whoever else its Blast (1 m) catches; the next stage is recomputed
// from the state actually left. Confirmed Effects are delivered last, for
// what was actually applied.
//
// Every write's own result is checked (an executor's outcome, a Wounds
// update read back, an ingestion's result). The first that fails stops
// everything after it, which depends on it: what was committed and what is
// outstanding are both reported, and nothing committed is ever replayed.
// Effects that end manual or failed are reported, never hidden.

export type ShieldWrite = "applied" | "unchanged" | "conflict" | "invalid" | "failed";

export type BlastOutcome = { name: string; state: "applied" | "manual" | "failed" };

export type DamagePorts = {
  // The recipient as stored now; null when gone or no longer a character.
  read(): { state: DefenderState; embedded: EmbeddedState } | null;
  shields(edits: DamageWrites["shields"]): Promise<ShieldWrite>;
  // Wounds and Temporary Wounds, each expected at `from`: true only when
  // read back at `to`.
  wounds(writes: Pick<DamageWrites, "wounds" | "temp">): Promise<boolean>;
  lodge(consequences: EmbeddedConsequence[]): Promise<{ ok: true; outcomes: ConsequenceOutcome[] } | { ok: false }>;
  // Rolls a triggered Supercombine's X D10 and keeps them on its event,
  // once: the dice kept (a retry's are the first), or null.
  detonate(eventId: string): Promise<{ dice: number[]; trigger: { test: number; hit: number } } | null>;
  // Whoever else the detonation's Blast (1 m) catches, each resolved where
  // this user may, otherwise left for the GM.
  blast(eventId: string, dice: readonly number[]): Promise<BlastOutcome[]>;
  deliver(events: ConfirmedEvent[]): Promise<DeliveryLine[]>;
};

export type RunInput = {
  snapshot: ResolutionSnapshot;
  rows: DamageRow[];
  drafts: DamageDraft[];
  recipient: string;
  anatomySource: string | null;
  messageId: string | null;
  reviewed: { result: SequenceResult; embedded: EmbeddedPreview[] };
};

export type Step =
  | { kind: "shields"; stage: number }
  | { kind: "wounds"; stage: number }
  | { kind: "lodged"; stage: number }
  | { kind: "supercombine"; eventId: string; test: number; hit: number; total: number }
  | { kind: "blast"; eventId: string; outcomes: BlastOutcome[] }
  | { kind: "effects" };

export type RunReport = {
  outcome: "applied" | "stale" | "nothing" | "location" | "gone" | "partial" | "failed";
  committed: Step[];
  // What the failure left undone: the step that failed, then the rest.
  outstanding: string[];
  // Effects (and Blast recipients) that need the GM.
  attention: DeliveryLine[];
  blast: BlastOutcome[];
  // Every cost written on the recipient, in the order written (each
  // stage's rows, each detonation).
  costs: EventCost[];
};

const report = (outcome: RunReport["outcome"], committed: Step[] = [], outstanding: string[] = [], attention: DeliveryLine[] = [], blast: BlastOutcome[] = [], costs: EventCost[] = []): RunReport => ({ outcome, committed, outstanding, attention, blast, costs });

export async function runDamage(input: RunInput, ports: DamagePorts): Promise<RunReport> {
  const live = ports.read();
  if (!live) return report("gone");
  const plan = planDamage(live.state, input.rows, input.drafts);
  if (plan.selected.length === 0) return report("nothing");
  if (plan.problems.length) return report("location");
  const consequences = damageConsequences(input.snapshot, plan, input.recipient, input.anatomySource, input.messageId);
  const preview = consequences.length ? previewEmbedded(live.embedded, consequences) : [];
  if (!sameResult(input.reviewed.result, plan.result) || !sameEmbedded(input.reviewed.embedded, preview)) return report("stale");

  const committed: Step[] = [];
  const stages = damageStages(plan.selected, preview);
  const applied: { plan: DamagePlan }[] = [];
  const blast: BlastOutcome[] = [];
  const costs: EventCost[] = [];
  // What is left once something fails: that step, then every later stage.
  const left = (failed: string, stage: number) => [failed, ...stages.slice(stage + 1).flatMap((s) => s.map((r) => `#${r.label}`))];
  const fail = (failed: string, stage: number) => report(committed.length ? "partial" : "failed", committed, left(failed, stage), [], blast, costs);

  for (const [index, rows] of stages.entries()) {
    const current = index === 0 ? live : ports.read();
    if (!current) return fail("read", index);
    const drafts = input.drafts.filter((d) => rows.some((r) => r.key === d.key));
    const stagePlan = planDamage(current.state, rows, drafts);
    if (stagePlan.problems.length) return fail("location", index);
    const writes = damageWrites(stagePlan.result);
    if (writes.shields.length) {
      const result = await ports.shields(writes.shields);
      if (result === "conflict" && committed.length === 0) return report("stale");
      if (result !== "applied" && result !== "unchanged") return fail("shields", index);
      committed.push({ kind: "shields", stage: index });
    }
    if (writes.wounds || writes.temp) {
      if (!(await ports.wounds(writes))) return fail("wounds", index);
      committed.push({ kind: "wounds", stage: index });
    }
    costs.push(...stagePlan.result.costs);
    applied.push({ plan: stagePlan });
    const stageConsequences = damageConsequences(input.snapshot, stagePlan, input.recipient, input.anatomySource, input.messageId);
    let triggered: string[] = [];
    if (stageConsequences.length) {
      const lodged = await ports.lodge(stageConsequences.map((c) => c.consequence));
      if (!lodged.ok) return fail("lodged", index);
      triggered = lodged.outcomes.flatMap((o) => o.events);
      committed.push({ kind: "lodged", stage: index });
    }
    for (const [n, eventId] of triggered.entries()) {
      const roll = await ports.detonate(eventId);
      if (!roll) return fail("supercombine", index);
      const now = ports.read();
      if (!now) return fail("supercombine", index);
      const resolved = resolveSequence(now.state, [supercombineEvent(roll.trigger, n, roll.dice)]);
      const detonation = damageWrites(resolved);
      if (detonation.shields.length) {
        const result = await ports.shields(detonation.shields);
        if (result !== "applied" && result !== "unchanged") return fail("supercombine", index);
      }
      if ((detonation.wounds || detonation.temp) && !(await ports.wounds(detonation))) return fail("supercombine", index);
      costs.push(...resolved.costs);
      committed.push({ kind: "supercombine", eventId, test: roll.trigger.test, hit: roll.trigger.hit, total: roll.dice.reduce((a, b) => a + b, 0) });
      const caught = await ports.blast(eventId, roll.dice);
      if (caught.length) {
        blast.push(...caught);
        committed.push({ kind: "blast", eventId, outcomes: caught });
      }
    }
  }

  const events = applied.flatMap((a) => damageEvents(a.plan, input.recipient));
  const lines = events.length ? await ports.deliver(events) : [];
  if (lines.some((l) => l.state === "applied")) committed.push({ kind: "effects" });
  const attention = lines.filter((l) => l.state === "manual" || l.state === "failed");
  return report("applied", committed, [], attention, blast, costs);
}

// Who else a detonation's Blast (1 m) catches around the recipient (the
// candidate marked `self`, never caught), by token centre in metres.
export const SUPERCOMBINE_BLAST: Area = { kind: "radii", blast: 1, kill: null, sector: null };

export function supercombineCaught<C extends Candidate>(all: readonly C[]): C[] {
  const centre = all.find((c) => c.self)?.center;
  if (!centre) return [];
  const caught = new Set(coverage(SUPERCOMBINE_BLAST, { origin: centre, direction: 0 }, all, { includeSelf: false }).map((c) => c.id));
  return all.filter((c) => caught.has(c.id));
}
