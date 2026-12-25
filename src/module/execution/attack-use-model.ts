import type { AnatomyLocation } from "../body-location.js";
import type { EmbeddingRules } from "../embedded-objects.js";
import type { Contribution } from "../contribution.js";
import type { FiringTypeId } from "../items/action.js";
import type { AttackOverrides } from "../items/overrides.js";
import type { PlannedAttack, PlannedRound, RoundDamage, RoundOutcome, UseLock } from "./attack-execution.js";
import { type AttackFamily, type RangeBands, type RowMath, type RowText, type TargetState, NO_TARGET_STATE, rowMath, switchCounts } from "./attack-math.js";
import { NO_LOCK, calledShots } from "./attack-execution.js";
import { type ActionLength, type FiringCapacity, type FiringPlan, affordTests, firingPlan } from "./firing-plan.js";
import { type MeleeCost, type MeleePlan, meleePlan } from "./melee-plan.js";

// ── The Attack dialog's model (Phase 19.5) ──────────────────────────────
//
// Everything the Use dialog previews and the submission re-plans from
// live data: the plan (firing mode or melee capacity), each Test's
// target, distance, round(s), Called Shot and target number. A preview
// never writes; choices survive a change of count (rows keep their
// target and modifier by position). A vanished target is never silently
// redirected: its rows keep its id and are reported. Pure.

export type UseTarget = {
  id: string;
  name: string;
  img: string | null;
  // Measured on the Scene, in metres; null when unknown.
  measured: number | null;
  state: TargetState;
  // The target's own body locations, by label; null when it has none
  // known (generic locations are offered).
  locations: string[] | null;
  // Its anatomy by stable key, with any hit ranges, to read an ordinary
  // hit's reversed digits against (absent: chosen by hand).
  anatomy?: Readonly<Record<string, AnatomyLocation>> | null;
  // The Item that anatomy comes from (a Race or Soldier Type), and the
  // target's token and Actor UUIDs, kept on the card's snapshot.
  anatomySource?: string | null;
  tokenUuid?: string | null;
  actorUuid?: string | null;
  // What the target's own inbound Attack Changes add to this Attack.
  inbound?: Contribution[];
};

// `key`: the round's loaded definition (its own deliveries), or null.
// `radii`: the round's effective Blast and Kill (metres, null when absent
// or unresolved), after Magazine and round overrides (19.6).
// `embedding`: what a hit of the round leaves lodged (19.3).
export type UseRound = Omit<PlannedRound, "outcomes"> & {
  toHit: number;
  key: string | null;
  // The Ammunition's authored Abbreviation, when it has one.
  abbreviation?: string;
  radii?: { blast: number | null; kill: number | null };
  embedding?: EmbeddingRules;
  // The round's effective Special Rules as fired (19.7), for the card.
  rules?: { id: string; value: number | null }[];
};

export type FiringOption = { id: string; type: FiringTypeId; label: string; parameter: number | null };

export type AttackUseInput = {
  family: AttackFamily;
  // The selected Test's prepared target (null: unresolved).
  base: { value: number | null; contributions: Contribution[] };
  // Wielding, training and other named adjustments that apply to every Test.
  adjustments: Contribution[];
  // The Conditionals chosen for this use (test-resolution/conditionals.ts):
  // once on every Test, whatever it fires.
  conditionals?: Contribution[];
  firing: FiringOption[];
  // Rounds the weapon can fire now; null when it fires none.
  roundsAvailable: number | null;
  // The next rounds in firing order (as many as the largest plan needs),
  // or the attack itself when it fires none.
  rounds: UseRound[];
  attackRound: UseRound;
  outcomes: RoundOutcome[];
  capacity: FiringCapacity["pools"];
  bands: RangeBands;
  perceptiveRange: number | null;
  longBarrel: boolean;
  shortRangePenalty: boolean;
  spread?: boolean;
  limitToMax?: boolean;
  melee: { perHalf: number; cost: MeleeCost; slow: boolean } | null;
  drawback: { strengthModifier: number; mythicStrength: number };
  targets: UseTarget[];
  // Generic locations for a row with no token.
  genericLocations: string[];
};

export type UseRowState = { target: string | null; distance: string; modifier: number };

export type AttackUseState = {
  modeId: string | null;
  length: ActionLength;
  custom: number;
  situational: number;
  braced: boolean;
  rows: UseRowState[];
  calledGlobal: string | null;
  // "<group>:<target id or ''>" → location label, or null for Random.
  calls: Map<string, string | null>;
  drawn: number | null;
  // Per-use damage overrides; blank keeps the authored values.
  damageOverride: string;
  pierceOverride: string;
  // The damage type chosen for this use (null: the first allowed), and its
  // own Attack Overrides. Never written to the Action.
  damageType: string | null;
  overrides: AttackOverrides;
};

export type UseRowView = {
  index: number;
  group: number;
  target: string | null;
  missingTarget: boolean;
  distance: number | null;
  distanceText: string;
  manual: boolean;
  modifier: number;
  rounds: UseRound[];
  called: string | null;
  calledUnavailable: boolean;
  math: RowMath | null;
};

// The lengths of Action a use can take, in the order they are offered.
export const LENGTHS: readonly ActionLength[] = ["half", "full", "custom"];

export type AttackUseModel = {
  // The lengths this Attack can be made at, and the one it is planned at:
  // the chosen one, or Full when nothing less will do. The choice itself is
  // kept, for a firing mode that allows it.
  lengths: readonly ActionLength[];
  length: ActionLength;
  plan: FiringPlan | null;
  melee: MeleePlan | null;
  mode: FiringOption | null;
  rows: UseRowView[];
  roundsFired: number;
  // Tests the selection asked for, and the pool (or rounds) that cut the
  // plan short, whatever the family.
  requested: number;
  limitedBy: FiringPlan["limitedBy"];
  problems: ("unresolved" | "noCapacity" | "invalidRate" | "requiresFull" | "invalidDistance" | "blocked" | "missingTarget" | "invalidCount" | "invalidCost")[];
  ready: boolean;
};

const parseDistance = (text: string): number | null | "invalid" => {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : "invalid";
};

// The initial rows: every Test at the first targeted token, or none.
export function defaultRow(targets: readonly UseTarget[]): UseRowState {
  return { target: targets[0]?.id ?? null, distance: "", modifier: 0 };
}

// Rows for a new count, keeping every existing row's choices.
export function resizeRows(rows: readonly UseRowState[], count: number, targets: readonly UseTarget[]): UseRowState[] {
  const fallback = rows[rows.length - 1] ?? defaultRow(targets);
  return Array.from({ length: count }, (_, i) => rows[i] ?? { ...fallback, modifier: 0 });
}

// Assigns a contiguous range of Tests (or all) to one target.
export function assignRange(rows: readonly UseRowState[], from: number, through: number, target: string | null): UseRowState[] {
  const [lo, hi] = from <= through ? [from, through] : [through, from];
  return rows.map((row, i) => (i >= lo && i <= hi ? { ...row, target, distance: row.target === target ? row.distance : "" } : row));
}

export function attackUseModel(input: AttackUseInput, state: AttackUseState, text: RowText): AttackUseModel {
  const problems: AttackUseModel["problems"] = [];
  const mode = input.firing.find((m) => m.id === state.modeId) ?? input.firing[0] ?? null;
  let tests: { index: number; group: number; rounds: number }[];
  let plan: FiringPlan | null = null;
  let melee: MeleePlan | null = null;
  let firingBonus = 0;
  let lengths = LENGTHS;
  let length = state.length;
  // A Half Action the plan refuses for want of a Full one leaves only Full.
  const fullOnly = (atHalf: { refusal: string | null }) => {
    if (atHalf.refusal !== "requiresFull") return;
    lengths = ["full"];
    length = "full";
  };
  const fires = input.roundsAvailable !== null;
  let requested = 0;
  let limitedBy: AttackUseModel["limitedBy"] = null;
  // Melee and a throw fire nothing, but their charges still cap the Tests
  // exactly as a firing plan's do.
  const capped = (wanted: { index: number; group: number; rounds: number }[]) => {
    requested = wanted.length;
    const allowed = affordTests(wanted.length, input.capacity);
    if (allowed.units < wanted.length) limitedBy = allowed.limitedBy;
    return wanted.slice(0, allowed.units);
  };
  if (input.family === "melee" && input.melee) {
    const { perHalf, cost, slow } = input.melee;
    const planAt = (at: ActionLength) => meleePlan({ perHalf, length: at, custom: state.custom, cost, slow });
    fullOnly(planAt("half"));
    melee = planAt(length);
    if (melee.refusal) problems.push(melee.refusal);
    tests = capped(melee.tests.map((t) => ({ index: t.index, group: t.group, rounds: 0 })));
    if (tests.length === 0 && melee.tests.length > 0) problems.push("noCapacity");
  } else if (input.family === "ranged" && mode) {
    const planAt = (at: ActionLength) =>
      firingPlan(
        { type: mode.type, parameter: mode.parameter, length: at, custom: state.custom, strengthModifier: input.drawback.strengthModifier, mythicStrength: input.drawback.mythicStrength, drawn: state.drawn },
        { rounds: input.roundsAvailable, pools: input.capacity },
      );
    fullOnly(planAt("half"));
    plan = planAt(length);
    if (plan.refusal) problems.push(plan.refusal);
    firingBonus = plan.bonus;
    requested = plan.requested;
    limitedBy = plan.limitedBy;
    tests = plan.tests.map((t) => ({ index: t.index, group: t.group, rounds: fires ? t.rounds : 0 }));
  } else {
    // A thrown Attack, or a ranged one with no firing mode: one Test.
    tests = capped([{ index: 0, group: 0, rounds: fires ? 1 : 0 }]);
    if (fires && tests.length > 0 && (input.roundsAvailable ?? 0) < 1) {
      tests = [];
      limitedBy = "rounds";
    }
    if (tests.length === 0) problems.push("noCapacity");
  }
  if (input.base.value === null) problems.push("unresolved");

  const rowsState = resizeRows(state.rows, tests.length, input.targets);
  const known = new Map(input.targets.map((t) => [t.id, t]));
  const switches = switchCounts(rowsState.map((r) => r.target));
  const calls = calledShots(
    tests.map((t, i) => ({ group: t.group, target: rowsState[i]!.target })),
    state.calls,
    state.calledGlobal,
    (target) => (target && known.get(target)?.locations) || input.genericLocations,
  );

  let cursor = 0;
  const rows: UseRowView[] = tests.map((test, i) => {
    const row = rowsState[i]!;
    const target = row.target ? known.get(row.target) : undefined;
    const missingTarget = row.target !== null && !target;
    if (missingTarget) problems.push("missingTarget");
    const typed = parseDistance(row.distance);
    if (typed === "invalid") problems.push("invalidDistance");
    const measured = target?.measured ?? null;
    const distance = typed === "invalid" ? null : (typed ?? measured);
    const manual = typed !== null && typed !== "invalid" && typed !== measured;
    const rounds = fires ? input.rounds.slice(cursor, cursor + test.rounds) : [input.attackRound];
    cursor += test.rounds;
    const called = calls[i]!;
    const math = input.base.value === null
      ? null
      : rowMath(
          {
            family: input.family,
            prepared: [...input.base.contributions, ...input.adjustments, ...(target?.inbound ?? []), ...(input.conditionals ?? [])],
            firingBonus,
            situational: state.situational,
            attackModifier: row.modifier,
            switches: switches[i]!,
            distance,
            bands: input.bands,
            perceptiveRange: input.perceptiveRange,
            unbracedLongBarrel: input.longBarrel && !state.braced,
            shortRangePenalty: input.shortRangePenalty,
            state: target?.state ?? NO_TARGET_STATE,
            rounds: rounds.map((r) => r.toHit),
            called: called.location !== null,
            spread: !!input.spread,
            limitToMax: !!input.limitToMax,
          },
          text,
        );
    if (math?.blocked) problems.push("blocked");
    return {
      index: i,
      group: test.group,
      target: row.target,
      missingTarget,
      distance,
      distanceText: row.distance !== "" ? row.distance : measured === null ? "" : String(measured),
      manual,
      modifier: row.modifier,
      rounds,
      called: called.location,
      calledUnavailable: called.unavailable,
      math,
    };
  });
  if (tests.length === 0 && problems.length === 0) problems.push("noCapacity");
  const unique = [...new Set(problems)];
  return { lengths, length, plan, melee, mode, rows, roundsFired: cursor, requested, limitedBy, problems: unique, ready: unique.length === 0 && rows.length > 0 };
}

// Applies per-use overrides to a round's damage: a dice formula "NdM±K"
// (M a damage die's faces) or a flat amount, and a Pierce value. A blank
// override keeps the authored value; an invalid one is null (refused).
// When the damage allows several types, one is chosen per use (`type`, or
// the first allowed): the hit deals that one. A round that doesn't allow
// the chosen type keeps its own.
export function overriddenDamage(damage: RoundDamage | null, formula: string, pierce: string, type: string | null = null): RoundDamage | null | "invalid" {
  if (!damage) return damage;
  let next = damage;
  if (damage.types.length > 1) {
    const chosen = damage.types.find((t) => t === type) ?? damage.types[0]!;
    next = { ...next, types: [chosen] };
  }
  const f = formula.trim().toLowerCase().replace(/\s+/g, "");
  if (f !== "") {
    const dice = /^(\d{1,2})d(5|10)([+-]\d+)?$/.exec(f);
    if (dice) next = { ...next, count: Number(dice[1]), die: dice[2] === "5" ? "d5" : "d10", base: Number(dice[3] ?? 0) };
    else if (/^\d+$/.test(f)) next = { ...next, count: 0, base: Number(f) };
    else return "invalid";
  }
  const p = pierce.trim();
  if (p !== "") {
    if (!/^\d+$/.test(p)) return "invalid";
    next = { ...next, pierce: Number(p) };
  }
  return next;
}

// What this use set, for an Outcome to keep: each typed override its own
// field (a die is always set outright; Add and Scale set nothing), and a
// damage formula the whole of the dice and base. Damage types aren't locked:
// an Outcome's own replace them.
export function useLock(overrides: AttackOverrides, formula: string, pierce: string): UseLock {
  const whole = formula.trim() !== "";
  return {
    count: whole || overrides.dice?.count?.type === "set",
    die: whole || overrides.dice?.die !== undefined,
    base: whole || overrides.baseDamage?.type === "set",
    pierce: pierce.trim() !== "" || overrides.pierce?.type === "set",
    specialDamage: overrides.specialDamage?.type === "set",
  };
}

// The planned Attacks the execution resolves, from a ready model.
// `locked` names what the roller's override set, which an Outcome keeps.
export function plannedAttacks(model: AttackUseModel, input: AttackUseInput, override: (damage: RoundDamage | null) => RoundDamage | null, locked: UseLock = NO_LOCK): PlannedAttack[] {
  const byId = new Map(input.targets.map((t) => [t.id, t]));
  return model.rows.map((row) => {
    const target = row.target ? byId.get(row.target) : undefined;
    return {
      index: row.index,
      group: row.group,
      target: target ? { id: target.id, name: target.name, img: target.img } : null,
      distance: row.distance,
      manualDistance: row.manual,
      calledLocation: row.called,
      anatomy: target?.anatomy ?? null,
      math: row.math!,
      rounds: row.rounds.map((round) => ({ ...round, damage: override(round.damage), outcomes: input.outcomes, locked })),
    };
  });
}
