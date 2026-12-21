import type { DamageDie } from "../items/damage.js";

// ── Resolving one Attack Test and its damage (Phase 19.5) ───────────────
//
// Numbers in, numbers out: a d100 against the planned targets, then each
// hit's damage from its dice. The native Rolls are made elsewhere and
// passed in, so every rule here is tested with fixed values.
//
// Inclusive critical bands come first: a roll at or under the success
// ceiling succeeds critically (at least the Characteristic modifier in
// Degrees), at or over the failure floor fails critically and never falls
// back. A Called Shot that misses keeps an ordinary hit at its normal
// location only when the same roll has at least 2 Degrees of Success
// against the ordinary target. An ordinary hit's location is the roll's
// digits reversed (leading zeros kept), read against the target's actual
// anatomy; a critical hit lets the attacker choose.

export type CriticalBands = { success: number; failure: number };

export const DEFAULT_CRITICAL: CriticalBands = { success: 1, failure: 100 };

export type AttackLocation =
  | { kind: "called" }
  | { kind: "choose" }
  // The reversed digits as read ("84", "01").
  | { kind: "reversed"; digits: string }
  | null;

export type AttackTestResult = {
  roll: number;
  // The target the result was judged against (ordinary on a fallback).
  target: number;
  outcome: "success" | "failure";
  critical: boolean;
  degrees: number;
  margin: number;
  // A missed Called Shot kept as an ordinary hit.
  fallback: boolean;
  hit: boolean;
  location: AttackLocation;
  // Helpless melee: no roll decides it.
  automatic: boolean;
};

// A d100 with its digits reversed, as two digits: 48 → "84", 7 → "70",
// 10 → "01".
export function reversedDigits(roll: number): string {
  const text = String(roll % 100).padStart(2, "0");
  return `${text[1]}${text[0]}`;
}

export function resolveAttackTest(
  roll: number,
  targets: { ordinary: number; target: number; called: boolean },
  bands: CriticalBands,
  characteristicModifier: number | null,
  automatic = false,
): AttackTestResult {
  const { ordinary, target, called } = targets;
  const result = (patch: Omit<AttackTestResult, "roll" | "automatic">): AttackTestResult => ({ roll, automatic, ...patch });
  if (automatic)
    return result({ target, outcome: "success", critical: false, degrees: Math.max(0, Math.floor((target - roll) / 10)), margin: target - roll, fallback: false, hit: true, location: called ? { kind: "called" } : { kind: "reversed", digits: reversedDigits(roll) } });
  const margin = target - roll;
  if (roll <= bands.success) {
    const degrees = Math.max(Math.floor(Math.max(0, margin) / 10), Math.max(0, characteristicModifier ?? 0));
    return result({ target, outcome: "success", critical: true, degrees, margin, fallback: false, hit: true, location: { kind: "choose" } });
  }
  if (roll >= bands.failure)
    return result({ target, outcome: "failure", critical: true, degrees: Math.floor(Math.max(0, -margin) / 10), margin, fallback: false, hit: false, location: null });
  if (roll <= target)
    return result({ target, outcome: "success", critical: false, degrees: Math.floor(margin / 10), margin, fallback: false, hit: true, location: called ? { kind: "called" } : { kind: "reversed", digits: reversedDigits(roll) } });
  if (called && ordinary - roll >= 20) {
    const ordinaryMargin = ordinary - roll;
    return result({ target: ordinary, outcome: "success", critical: false, degrees: Math.floor(ordinaryMargin / 10), margin: ordinaryMargin, fallback: true, hit: true, location: { kind: "reversed", digits: reversedDigits(roll) } });
  }
  return result({ target, outcome: "failure", critical: false, degrees: Math.floor(-margin / 10), margin, fallback: false, hit: false, location: null });
}

// Homing: a miss rerolls once; the replacement decides, the first roll is
// kept for the card.
export function withHoming(first: AttackTestResult, reroll: (() => AttackTestResult) | null): { result: AttackTestResult; replaced: AttackTestResult | null } {
  if (first.hit || !reroll) return { result: first, replaced: null };
  return { result: reroll(), replaced: first };
}

// ── Damage ──────────────────────────────────────────────────────────────

export const DIE_FACES: Record<DamageDie, number> = { d5: 5, d10: 10 };

export type DamageInput = {
  // Raw die values as rolled.
  dice: readonly number[];
  die: DamageDie;
  base: number;
  pierce: number;
  specialDamage: number;
  // Dice Minimum: each die counts at least this value (never a natural
  // maximum).
  diceMinimum: number | null;
  critical: boolean;
  // Each Drawback half released early halves Base Damage and Pierce.
  earlyHalves: number;
  band: "full" | "halfPierce" | "noPierce" | "none";
  // A blunt-impact Outcome sets Pierce to 0 (and its own type).
  pierceOverride: number | null;
};

export type DamageResult = {
  dice: number[];
  // Die values after Dice Minimum and a critical maximum.
  effective: number[];
  base: number;
  pierce: number;
  total: number;
  // Dice showing a natural maximum: potential Special Damage.
  naturalMaxima: number;
  // Beyond three times the optimal maximum: no damage at all.
  none: boolean;
};

export function damageResult(input: DamageInput): DamageResult {
  const faces = DIE_FACES[input.die];
  const effective = input.dice.map((value) => (input.critical ? faces : Math.max(value, input.diceMinimum ?? 0)));
  const scale = 0.5 ** Math.max(0, input.earlyHalves);
  const base = Math.floor(input.base * scale);
  let pierce = Math.floor(input.pierce * scale);
  if (input.band === "halfPierce") pierce = Math.floor(pierce / 2);
  if (input.band === "noPierce") pierce = 0;
  if (input.pierceOverride !== null) pierce = input.pierceOverride;
  const naturalMaxima = input.dice.filter((value) => value === faces).length;
  const none = input.band === "none";
  const total = none ? 0 : effective.reduce((sum, value) => sum + value, base);
  return { dice: [...input.dice], effective, base, pierce: none ? 0 : pierce, total, naturalMaxima, none };
}

// One weighted Outcome from a d100: the first whose cumulative
// probability reaches the roll, else the ordinary one (null).
export function pickOutcome<T extends { probability: number }>(outcomes: readonly T[], roll: number): T | null {
  let ceiling = 0;
  for (const outcome of outcomes) {
    ceiling += outcome.probability;
    if (roll <= ceiling) return outcome;
  }
  return null;
}
