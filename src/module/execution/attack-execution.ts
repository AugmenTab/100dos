import { type AnatomyLocation, type HitResolution, locationKeyOf, resolveHitLocation } from "../body-location.js";
import type { Contribution } from "../contribution.js";
import type { DamageDie, DamageType } from "../items/damage.js";
import {
  type AttackTestResult,
  type CriticalBands,
  type DamageResult,
  DIE_FACES,
  damageResult,
  pickOutcome,
  resolveAttackTest,
  withHoming,
} from "./attack-resolution.js";
import type { DamageBand, RowMath } from "./attack-math.js";

// ── Executing a planned Attack sequence (Phase 19.5) ────────────────────
//
// Resolves the planned Tests in their original order (never the card's
// grouping), each from the dice supplied in turn: the Test, Homing's one
// reroll, every fired round's Outcome and damage, and a Strength check
// for a Drop after each completed Test. A failed Drop stops at once: the
// remaining Tests are skipped, roll nothing and spend nothing. The dice
// are supplied by the caller (native Rolls in Foundry, fixed values in
// tests), so this stays pure.

export type RoundDamage = {
  count: number;
  die: DamageDie;
  base: number;
  pierce: number;
  specialDamage: number;
  types: DamageType[];
};

// A weighted Outcome's own changes, resolved to numbers: only what it
// authors. It applies to the fired child's effective damage (its round,
// the roller's override), so a type-only Outcome keeps everything else.
export type OutcomeOp = { type: "add" | "scale" | "set"; value: number };
export type OutcomePatch = { count?: OutcomeOp; die?: DamageDie; base?: OutcomeOp; pierce?: OutcomeOp; specialDamage?: OutcomeOp; types?: DamageType[] };
export type RoundOutcome = { id: string; label: string; probability: number; patch: OutcomePatch };

// What the roller overrode for this use: an Outcome never undoes it.
// `dice` is the whole formula; the others one figure each.
export type UseLock = { dice: boolean; pierce: boolean; count?: boolean; die?: boolean; base?: boolean; specialDamage?: boolean; types?: boolean };

const operate = (value: number, op: OutcomeOp | undefined) => (!op ? value : op.type === "set" ? op.value : op.type === "add" ? value + op.value : value * op.value);

export function applyOutcome(damage: RoundDamage, patch: OutcomePatch, locked: UseLock = { dice: false, pierce: false }): RoundDamage {
  return {
    count: locked.dice || locked.count ? damage.count : Math.max(0, Math.floor(operate(damage.count, patch.count))),
    die: locked.dice || locked.die ? damage.die : (patch.die ?? damage.die),
    base: locked.dice || locked.base ? damage.base : Math.floor(operate(damage.base, patch.base)),
    pierce: locked.pierce ? damage.pierce : Math.max(0, Math.floor(operate(damage.pierce, patch.pierce))),
    specialDamage: locked.specialDamage ? damage.specialDamage : Math.floor(operate(damage.specialDamage, patch.specialDamage)),
    types: patch.types?.length && !locked.types ? [...patch.types] : damage.types,
  };
}

// One round (or, for an attack that fires none, the attack itself) as it
// will be fired: its own figures after Magazine and round overrides.
export type PlannedRound = {
  // 1-based firing position, or null when nothing is fired.
  position: number | null;
  name: string | null;
  // Standard ammunition: shown in the header rather than inline.
  standard: boolean;
  damage: RoundDamage | null;
  homing: boolean;
  diceMinimum: number | null;
  outcomes: RoundOutcome[];
  locked?: UseLock;
  // Kinetic (19.7): its extra 1D10 against a recipient without Energy
  // Shields is rolled with the damage and kept apart, counted only then.
  kinetic?: boolean;
};

export type ExecutionTarget = { id: string | null; name: string; img: string | null };

export type PlannedAttack = {
  index: number;
  group: number;
  target: ExecutionTarget | null;
  distance: number | null;
  manualDistance: boolean;
  calledLocation: string | null;
  // The target's anatomy, to read an ordinary hit's reversed digits
  // against; null without a target or anatomy.
  anatomy?: Readonly<Record<string, AnatomyLocation>> | null;
  math: RowMath;
  rounds: PlannedRound[];
};

export type DropCheck = { target: number; penalty: number; mitigation: number };

export type ExecutionOptions = {
  critical: CriticalBands;
  characteristicModifier: number | null;
  // Roll damage on a miss (the Action's failure policy).
  rollOnMiss: boolean;
  earlyHalves: number;
  drop: DropCheck | null;
  // A weighted Outcome replaces Pierce with 0 for a blunt impact.
};

export type Dice = {
  d100(purpose: "test" | "homing" | "outcome" | "drop"): Promise<number>;
  damage(count: number, faces: number): Promise<number[]>;
};

export type ExecutedHit = {
  round: { position: number | null; name: string | null; standard: boolean };
  outcome: { id: string; label: string; roll: number } | null;
  die: DamageDie;
  types: DamageType[];
  damage: DamageResult | null;
  // Helpless melee keeps both damage rolls and uses the better.
  alternate: DamageResult | null;
  specialDamage: number;
  // Kinetic's conditional die, when the round has Kinetic and damage was
  // rolled; never part of `damage`.
  kinetic?: number | null;
};

export type DropResult = { roll: number; target: number; passed: boolean; degrees: number; penalty: number; mitigation: number };

export type ExecutedAttack = {
  index: number;
  group: number;
  target: ExecutionTarget | null;
  distance: number | null;
  manualDistance: boolean;
  calledLocation: string | null;
  // An ordinary hit's location, read from its reversed digits against the
  // target's own anatomy: the location's stable key and label, or why it
  // is chosen by hand. Null for a miss, Called Shot or attacker's choice.
  hitLocation?: HitResolution | null;
  // A successful Called Shot's location, by its stable key on the
  // target's anatomy (null when the anatomy doesn't name it once).
  calledKey?: string | null;
  contributions: Contribution[];
  ordinary: number;
  tn: number;
  result: AttackTestResult;
  // The first roll when Homing replaced it.
  homing: AttackTestResult | null;
  hits: ExecutedHit[];
  drop: DropResult | null;
  band: DamageBand;
};

export type AttackExecution = {
  rows: ExecutedAttack[];
  // Planned Tests left unperformed after a failed Drop.
  skipped: number;
  dropped: { afterTest: number } | null;
  // Rounds actually fired.
  roundsFired: number;
};

async function rollDamage(damage: RoundDamage, options: ExecutionOptions, critical: boolean, band: DamageBand, round: PlannedRound, dice: Dice): Promise<DamageResult> {
  const values = damage.count > 0 ? await dice.damage(damage.count, DIE_FACES[damage.die]) : [];
  return damageResult({
    dice: values,
    die: damage.die,
    base: damage.base,
    pierce: damage.pierce,
    specialDamage: damage.specialDamage,
    diceMinimum: round.diceMinimum,
    critical,
    earlyHalves: options.earlyHalves,
    band,
    pierceOverride: null,
  });
}

export async function executeAttacks(planned: readonly PlannedAttack[], options: ExecutionOptions, dice: Dice): Promise<AttackExecution> {
  const rows: ExecutedAttack[] = [];
  let roundsFired = 0;
  let dropped: AttackExecution["dropped"] = null;
  for (const plan of planned) {
    const { math } = plan;
    const targets = { ordinary: math.ordinary, target: math.target, called: math.calledPenalty !== 0 };
    const homes = plan.rounds.some((round) => round.homing);
    const first = resolveAttackTest(await dice.d100("test"), targets, options.critical, options.characteristicModifier, math.automatic);
    let reroll: AttackTestResult | null = null;
    if (homes && !first.hit) reroll = resolveAttackTest(await dice.d100("homing"), targets, options.critical, options.characteristicModifier);
    const { result, replaced } = withHoming(first, reroll ? () => reroll! : null);
    roundsFired += plan.rounds.filter((round) => round.position !== null).length;

    const hits: ExecutedHit[] = [];
    for (const round of plan.rounds) {
      const meta = { position: round.position, name: round.name, standard: round.standard };
      if (!round.damage) {
        hits.push({ round: meta, outcome: null, die: "d10", types: [], damage: null, alternate: null, specialDamage: 0 });
        continue;
      }
      // The child's effective damage (its round, then the roller's
      // override), changed only by what a weighted Outcome authors.
      let damage = round.damage;
      let outcome: ExecutedHit["outcome"] = null;
      if (result.hit && round.outcomes.length > 0) {
        const roll = await dice.d100("outcome");
        const picked = pickOutcome(round.outcomes, roll);
        if (picked) {
          outcome = { id: picked.id, label: picked.label, roll };
          damage = applyOutcome(damage, picked.patch, round.locked);
        }
      }
      // Spread's range dice change the count, never below none.
      if (math.diceDelta) damage = { ...damage, count: Math.max(0, damage.count + math.diceDelta) };
      const rolls = result.hit || options.rollOnMiss;
      const primary = rolls ? await rollDamage(damage, options, result.hit && result.critical, math.damage, round, dice) : null;
      // Helpless melee: the better of two damage rolls, both kept.
      const second = rolls && math.automatic ? await rollDamage(damage, options, false, math.damage, round, dice) : null;
      const better = second && primary && second.total > primary.total;
      const kinetic = primary && round.kinetic ? ((await dice.damage(1, 10))[0] ?? null) : null;
      hits.push({
        round: meta,
        outcome,
        die: damage.die,
        types: damage.types,
        damage: better ? second : primary,
        alternate: better ? primary : second,
        specialDamage: damage.specialDamage,
        ...(round.kinetic ? { kinetic } : {}),
      });
    }

    let drop: DropResult | null = null;
    if (options.drop) {
      const roll = await dice.d100("drop");
      const { target, penalty, mitigation } = options.drop;
      const passed = roll === 1 || (roll !== 100 && roll <= target);
      drop = { roll, target, passed, degrees: Math.floor(Math.abs(target - roll) / 10), penalty, mitigation };
    }
    rows.push({
      index: plan.index,
      group: plan.group,
      target: plan.target,
      distance: plan.distance,
      manualDistance: plan.manualDistance,
      calledLocation: plan.calledLocation,
      hitLocation: result.hit && result.location?.kind === "reversed" ? resolveHitLocation(plan.anatomy ?? null, result.location.digits) : null,
      calledKey: result.hit && result.location?.kind === "called" && plan.calledLocation ? locationKeyOf(plan.anatomy ?? null, plan.calledLocation) : null,
      contributions: math.contributions,
      ordinary: math.ordinary,
      tn: math.target,
      result,
      homing: replaced,
      hits,
      drop,
      band: math.damage,
    });
    if (drop && !drop.passed) {
      dropped = { afterTest: plan.index + 1 };
      break;
    }
  }
  return { rows, skipped: planned.length - rows.length, dropped, roundsFired };
}

// The Called Shot choice of each Test: one per target per Half Action
// group. Returning to a target in the same half reuses its choice; a
// global default fills targets without their own; a location the target
// lacks falls back to Random (null) with a warning.
export function calledShots(
  rows: readonly { group: number; target: string | null }[],
  perTarget: ReadonlyMap<string, string | null>,
  global: string | null,
  available: (target: string | null) => readonly string[],
): { location: string | null; unavailable: boolean }[] {
  return rows.map((row) => {
    const key = `${row.group}:${row.target ?? ""}`;
    const own = perTarget.has(key) ? perTarget.get(key)! : undefined;
    const wanted = own !== undefined ? own : global;
    if (wanted === null) return { location: null, unavailable: false };
    const ok = available(row.target).includes(wanted);
    return { location: ok ? wanted : null, unavailable: !ok };
  });
}
