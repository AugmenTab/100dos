import type { DeliveryLine } from "../chat/action-card-view.js";
import type { ConsequenceOutcome, EmbeddedConsequence, EmbeddedState, SupercombineResult } from "../embedded-objects.js";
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
import { type ConfirmedEvent, confirmedDeliveries } from "./deliveries.js";
import { type ResolutionSnapshot, pendingSources } from "./resolution.js";
import { serially } from "./run-action.js";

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
// update read back, an ingestion's result), and an operation that throws
// fails its own step the same way. The first that fails stops everything
// after it, which depends on it: what was committed and what is outstanding
// are both reported, and nothing committed is ever replayed. A detonation
// that doesn't resolve (no location, no usable DR) is never counted as
// applied. Effects that end manual or failed are reported, never hidden.
// The Special Damage a detonation actually caused (which the reviewed form
// couldn't know) is kept on its event for the card, a failed run's
// included: except a hidden Blast recipient's, which is never written to
// the recipient (its owners read that Actor) and only reported.
//
// Runs are one at a time in this client (damageLane): a Blast enters
// another Actor's lane while holding the recipient's, so two runs must
// never hold opposite lanes.

export type ShieldWrite = "applied" | "unchanged" | "conflict" | "invalid" | "failed";

export type Trigger = { test: number; hit: number };

export type SpecialAt = { location: string | null; severity: number };

// `partial`: its shields were written, its Wounds weren't. `hidden`: its
// token is hidden from players, so nothing about it may be stored where
// they can read it.
export type BlastOutcome = { name: string; tokenUuid: string | null; hidden: boolean; state: "applied" | "partial" | "manual" | "failed"; special: SpecialAt | null };

export type DamagePorts = {
  // The recipient as stored now; null when gone or no longer a character.
  read(): { state: DefenderState; embedded: EmbeddedState } | null;
  shields(edits: DamageWrites["shields"]): Promise<ShieldWrite>;
  // Wounds and Temporary Wounds, each expected at `from`: true only when
  // read back at `to`, false only when nothing was written.
  wounds(writes: Pick<DamageWrites, "wounds" | "temp">): Promise<boolean>;
  lodge(consequences: EmbeddedConsequence[]): Promise<{ ok: true; outcomes: ConsequenceOutcome[] } | { ok: false }>;
  // Rolls a triggered Supercombine's X D10 and keeps them on its event,
  // once: the dice kept (a retry's are the first), or null.
  detonate(eventId: string): Promise<{ dice: number[]; trigger: Trigger } | null>;
  // Whoever else the detonation's Blast (1 m) catches, each resolved where
  // this user may, otherwise left for the GM. Null when who it catches
  // can't be measured, which is never the same as nobody.
  blast(eventId: string, dice: readonly number[]): Promise<BlastOutcome[] | null>;
  // Keeps the Special Damage a Supercombine caused on its event, once.
  record(eventId: string, results: SupercombineResult[]): Promise<boolean>;
  deliver(events: ConfirmedEvent[]): Promise<DeliveryLine[]>;
};

export type RunInput = {
  snapshot: ResolutionSnapshot;
  rows: DamageRow[];
  drafts: DamageDraft[];
  recipient: string;
  name: string;
  anatomySource: string | null;
  messageId: string | null;
  reviewed: { result: SequenceResult; embedded: EmbeddedPreview[] };
};

// A step that wrote, as it wrote: a detonation's shields and Wounds are
// their own steps, so a failure between them still reports the first.
export type Step =
  | { kind: "shields"; stage: number; detonation?: Trigger }
  | { kind: "wounds"; stage: number; detonation?: Trigger }
  | { kind: "lodged"; stage: number }
  | { kind: "supercombine"; eventId: string; test: number; hit: number; total: number }
  | { kind: "blast"; eventId: string; outcomes: BlastOutcome[] }
  | { kind: "effects" };

// Special Damage a Supercombine caused: on the recipient (`key` the row it
// fell on, null for the detonation itself) or a Blast recipient; with the
// dice that caused it. `hidden`: a hidden Blast recipient's, never recorded.
export type ContingentSpecial = SupercombineResult & { eventId: string; trigger: Trigger; dice: number[]; hidden: boolean; recorded: boolean };

export type RunReport = {
  outcome: "applied" | "stale" | "nothing" | "location" | "gone" | "partial" | "failed";
  committed: Step[];
  // What the failure left undone: the step that failed, a triggered Blast
  // never resolved ("blast"), the later rows, then Effects still owed.
  // Blast recipients left over are in `blast`. An applied run leaves only
  // a Blast that couldn't be measured.
  outstanding: string[];
  // Whether any write may have landed: a run that threw partway may have
  // written without saying so, and is never offered again. A first Wounds
  // write refused outright isn't one.
  attempted: boolean;
  // Effects (and Blast recipients) that need the GM.
  attention: DeliveryLine[];
  blast: BlastOutcome[];
  // Every cost written on the recipient, in the order written (each
  // stage's rows, each detonation).
  costs: EventCost[];
  special: ContingentSpecial[];
};

const report = (outcome: RunReport["outcome"], parts: Partial<Omit<RunReport, "outcome">> = {}): RunReport => ({ outcome, committed: [], outstanding: [], attempted: false, attention: [], blast: [], costs: [], special: [], ...parts });

// A detonation on one character, from its state as it now stands: the
// writes, or nothing when it doesn't resolve there (no location, no usable
// DR), which is left for the GM. A fully absorbed one resolves to no
// writes and is still applied.
export type Detonation = { ok: true; writes: DamageWrites; cost: EventCost } | { ok: false; cost: EventCost | null };

export function resolveDetonation(state: DefenderState, trigger: Trigger, n: number, dice: readonly number[]): Detonation {
  const resolved = resolveSequence(state, [supercombineEvent(trigger, n, [...dice])]);
  const cost = resolved.costs[0] ?? null;
  if (!cost || cost.problem !== null) return { ok: false, cost };
  return { ok: true, writes: damageWrites(resolved), cost };
}

const specialAt = (cost: EventCost): SpecialAt | null => (cost.special ? { location: cost.location?.label ?? null, severity: cost.special.severity } : null);

export async function runDamage(input: RunInput, ports: DamagePorts): Promise<RunReport> {
  const committed: Step[] = [];
  const blast: BlastOutcome[] = [];
  const costs: EventCost[] = [];
  const special: ContingentSpecial[] = [];
  let attempted = false;
  // The step under way, for a failure that throws.
  let active = { step: "read", stage: 0 };
  let later: string[][] = [];
  // The confirmed events the selection would deliver Effects for.
  let owed: ConfirmedEvent[] = [];
  let kept = false;
  // A triggered Supercombine whose Blast hasn't been resolved yet.
  let blastDue = false;
  // One whose coverage couldn't be measured: left for the GM, stopping
  // nothing.
  let unmeasured = false;
  // What each Supercombine caused, kept once on its event for the card. A
  // record that fails is reported with the run, never stopping it.
  const keep = async () => {
    if (kept) return;
    kept = true;
    for (const eventId of new Set(special.map((s) => s.eventId))) {
      const mine = special.filter((s) => s.eventId === eventId && !s.hidden);
      if (!mine.length) continue;
      try {
        const ok = await ports.record(eventId, mine.map(({ name, tokenUuid, key, location, severity }) => ({ name, tokenUuid, key, location, severity })));
        for (const s of mine) s.recorded = ok;
      } catch (error) {
        console.error("100DOS | Supercombine results not recorded", error);
      }
    }
  };
  // What is left once something fails: that step, every later stage, and
  // any Effect the selection would still have delivered.
  const fail = async (failed: string, stage: number) => {
    await keep();
    const sources = pendingSources(input.snapshot);
    const effects = failed !== "effects" && owed.some((e) => confirmedDeliveries(sources, e).length > 0);
    return report(committed.length ? "partial" : "failed", { committed, outstanding: [failed, ...((blastDue || unmeasured) && failed !== "blast" ? ["blast"] : []), ...later.slice(stage + 1).flat(), ...(effects ? ["effects"] : [])], attempted, blast, costs, special });
  };
  const write = <T>(step: string, stage: number, fn: () => Promise<T>): Promise<T> => {
    active = { step, stage };
    attempted = true;
    return fn();
  };

  try {
    const live = ports.read();
    if (!live) return report("gone");
    const plan = planDamage(live.state, input.rows, input.drafts);
    if (plan.selected.length === 0) return report("nothing");
    if (plan.problems.length) return report("location");
    const consequences = damageConsequences(input.snapshot, plan, input.recipient, input.anatomySource, input.messageId);
    const preview = consequences.length ? previewEmbedded(live.embedded, consequences) : [];
    if (!sameResult(input.reviewed.result, plan.result) || !sameEmbedded(input.reviewed.embedded, preview)) return report("stale");

    const stages = damageStages(plan.selected, preview);
    later = stages.map((s) => s.map((r) => `#${r.label}`));
    owed = damageEvents(plan, input.recipient);
    const applied: { plan: DamagePlan }[] = [];
    // The detonation the rows of this stage follow, if any.
    let after: { eventId: string; trigger: Trigger; dice: number[] } | null = null;

    for (const [index, rows] of stages.entries()) {
      active = { step: "read", stage: index };
      const current = index === 0 ? live : ports.read();
      if (!current) return fail("read", index);
      const drafts = input.drafts.filter((d) => rows.some((r) => r.key === d.key));
      const stagePlan = planDamage(current.state, rows, drafts);
      if (stagePlan.problems.length) return fail("location", index);
      const writes = damageWrites(stagePlan.result);
      if (writes.shields.length) {
        const result = await write("shields", index, () => ports.shields(writes.shields));
        if (result === "conflict" && committed.length === 0) return report("stale");
        if (result !== "applied" && result !== "unchanged") return fail("shields", index);
        committed.push({ kind: "shields", stage: index });
      }
      if (writes.wounds || writes.temp) {
        if (!(await write("wounds", index, () => ports.wounds(writes)))) {
          // Refused with nothing before it: nothing was written at all.
          if (committed.length === 0) attempted = false;
          return fail("wounds", index);
        }
        committed.push({ kind: "wounds", stage: index });
      }
      costs.push(...stagePlan.result.costs);
      applied.push({ plan: stagePlan });
      owed.push(...damageEvents(stagePlan, input.recipient));
      // Special Damage on a row only the detonation before it made possible.
      if (after) for (const cost of stagePlan.result.costs) {
        const at = specialAt(cost);
        if (at) special.push({ ...after, name: input.name, tokenUuid: input.recipient, key: cost.key, ...at, hidden: false, recorded: false });
      }
      const stageConsequences = damageConsequences(input.snapshot, stagePlan, input.recipient, input.anatomySource, input.messageId);
      let triggered: string[] = [];
      if (stageConsequences.length) {
        const lodged = await write("lodged", index, () => ports.lodge(stageConsequences.map((c) => c.consequence)));
        if (!lodged.ok) return fail("lodged", index);
        triggered = lodged.outcomes.flatMap((o) => o.events);
        committed.push({ kind: "lodged", stage: index });
      }
      for (const [n, eventId] of triggered.entries()) {
        blastDue = true;
        const roll = await write("supercombine", index, () => ports.detonate(eventId));
        if (!roll) return fail("supercombine", index);
        committed.push({ kind: "supercombine", eventId, test: roll.trigger.test, hit: roll.trigger.hit, total: roll.dice.reduce((a, b) => a + b, 0) });
        const cause = { eventId, trigger: roll.trigger, dice: [...roll.dice] };
        after = cause;
        active = { step: "detonation", stage: index };
        const now = ports.read();
        if (!now) return fail("read", index);
        const detonation = resolveDetonation(now.state, roll.trigger, n, roll.dice);
        if (!detonation.ok) return fail("detonation", index);
        if (detonation.writes.shields.length) {
          const result = await write("detonation", index, () => ports.shields(detonation.writes.shields));
          if (result !== "applied" && result !== "unchanged") return fail("detonation", index);
          committed.push({ kind: "shields", stage: index, detonation: roll.trigger });
        }
        if (detonation.writes.wounds || detonation.writes.temp) {
          if (!(await write("detonation", index, () => ports.wounds(detonation.writes)))) return fail("detonation", index);
          committed.push({ kind: "wounds", stage: index, detonation: roll.trigger });
        }
        costs.push(detonation.cost);
        const own = specialAt(detonation.cost);
        if (own) special.push({ ...cause, name: input.name, tokenUuid: input.recipient, key: null, ...own, hidden: false, recorded: false });
        const caught = await write("blast", index, () => ports.blast(eventId, roll.dice));
        blastDue = false;
        if (!caught) {
          unmeasured = true;
          continue;
        }
        blast.push(...caught);
        // Only who it was written to counts as done.
        const written = caught.filter((b) => b.state === "applied" || b.state === "partial");
        if (written.length) committed.push({ kind: "blast", eventId, outcomes: written });
        for (const b of written) if (b.special) special.push({ ...cause, name: b.name, tokenUuid: b.tokenUuid, key: null, ...b.special, hidden: b.hidden, recorded: false });
      }
    }

    await keep();

    const events = applied.flatMap((a) => damageEvents(a.plan, input.recipient));
    const lines = events.length ? await write("effects", stages.length - 1, () => ports.deliver(events)) : [];
    if (lines.some((l) => l.state === "applied")) committed.push({ kind: "effects" });
    const attention = lines.filter((l) => l.state === "manual" || l.state === "failed");
    return report("applied", { committed, outstanding: unmeasured ? ["blast"] : [], attempted, attention, blast, costs, special });
  } catch (error) {
    console.error("100DOS | Apply Damage stopped", error);
    return fail(active.step, active.stage);
  }
}

// Damage runs one at a time in this client, each then in its recipient's
// write lane: a Blast acquires a bystander's lane inside, so two runs
// holding opposite lanes could otherwise wait on each other forever.
export const DAMAGE_LANE = "dos100.applyDamage";

export function damageLane<T>(actorUuid: string, fn: () => Promise<T>): Promise<T> {
  return serially(DAMAGE_LANE, () => serially(actorUuid, fn));
}

// Who else a detonation's Blast (1 m) catches around the recipient (the
// candidate marked `self`, never caught), by token centre in metres. Null
// without the recipient among them: there's nothing to measure from.
export const SUPERCOMBINE_BLAST: Area = { kind: "radii", blast: 1, kill: null, sector: null };

export function supercombineCaught<C extends Candidate>(all: readonly C[]): C[] | null {
  const centre = all.find((c) => c.self)?.center;
  if (!centre) return null;
  const caught = new Set(coverage(SUPERCOMBINE_BLAST, { origin: centre, direction: 0 }, all, { includeSelf: false }).map((c) => c.id));
  return all.filter((c) => caught.has(c.id));
}
