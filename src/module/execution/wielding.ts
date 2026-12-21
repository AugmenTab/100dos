import type { LocationCondition } from "../body-state.js";
import type { WieldingType } from "../items/wielding.js";

// ── Wielding, bracing and Strength Drop checks (Phase 19.5) ─────────────
//
// Which arms hold the weapon, the effective wielding tag after Strength,
// and what that costs To Hit and on the Strength check for a Drop. Uses
// the Actor's current anatomy and the weapon's real (assembled) weight.
//
// T = 0.3 × STR modifier + Mythic STR (kg). An original [OH] reduces to
// [DW] strictly below T; an original [TH] to [OH] strictly below 3T. No
// chaining; [HW] never reduces.
//
//   held in one hand   To Hit   Drop penalty
//   DW                  0       no check
//   OH                −10       no check
//   TH                −20      −20
//   HW                −40      −40
//
// Dual Wielding adds −10 To Hit and −20 to an existing Drop penalty.
// Mythic STR reduces a nonzero wielding penalty by 5 per point, to a
// floor of 10 (an original DW/OH melee weapon may reach 0); it never
// creates one. Bracing halves the remaining wield and Drop penalties and
// removes Long Barrel and unbraced Heavy. Mythic STR separately offsets
// the Strength check, 10 per point up to the remaining penalty.

export type Arm = { id: string; label: string; condition: LocationCondition; splinted: boolean };

export type WieldInput = {
  wielding: WieldingType;
  // Assembled kg; null when unknown.
  weight: number | null;
  strengthModifier: number;
  mythicStrength: number;
  arms: readonly Arm[];
  // How the user holds it (1 or 2 hands).
  hands: 1 | 2;
  // The Action locks two hands.
  requiresTwo: boolean;
  dual: boolean;
  braced: boolean;
  melee: boolean;
  // Chosen arm ids, primary first; empty picks the healthiest.
  chosen: readonly string[];
};

export type WieldPart = { key: "oneHanded" | "dual" | "mythic" | "braced" | "heavy" | "broken" | "useless" | "unusedUseless"; value: number; arm?: string };

export type WieldResult = {
  original: WieldingType;
  effective: WieldingType;
  // Arms in use, primary first.
  using: Arm[];
  // Why the weapon can't be wielded this way.
  blocked: "noArms" | "needsTwo" | "dualNeedsArm" | null;
  parts: WieldPart[];
  toHit: number;
  // The Strength check after each Test: its penalty before Mythic, and
  // after; null when no check is needed.
  drop: { penalty: number; mitigated: number } | null;
};

const AVAILABLE: readonly LocationCondition[] = ["healthy", "broken", "useless"];
const PREFERENCE: Record<string, number> = { healthy: 0, broken: 1, useless: 2 };

// Available arms, healthiest first, in their own order otherwise.
export function usableArms(arms: readonly Arm[]): Arm[] {
  return arms.filter((arm) => AVAILABLE.includes(arm.condition)).sort((a, b) => PREFERENCE[a.condition]! - PREFERENCE[b.condition]!);
}

export function effectiveWielding(original: WieldingType, weight: number | null, strengthModifier: number, mythicStrength: number): WieldingType {
  if (weight === null) return original;
  const threshold = 0.3 * strengthModifier + mythicStrength;
  // Compare in tenths of a gram to avoid floating point drift.
  const w = Math.round(weight * 10000);
  if (original === "oneHanded" && w < Math.round(threshold * 10000)) return "dualWield";
  if (original === "twoHanded" && w < Math.round(3 * threshold * 10000)) return "oneHanded";
  return original;
}

const ONE_HAND_PENALTY: Record<WieldingType, number> = { dualWield: 0, oneHanded: 10, twoHanded: 20, heavy: 40 };
const DROP_PENALTY: Record<WieldingType, number> = { dualWield: 0, oneHanded: 0, twoHanded: 20, heavy: 40 };

export function wield(input: WieldInput): WieldResult {
  const original = input.wielding;
  const effective = effectiveWielding(original, input.weight, input.strengthModifier, input.mythicStrength);
  const available = usableArms(input.arms);
  const hands = input.requiresTwo ? 2 : input.hands;
  const chosen = input.chosen.map((id) => available.find((arm) => arm.id === id)).filter((arm): arm is Arm => !!arm);
  const using = [...new Set([...chosen, ...available])].slice(0, hands);
  const base = { original, effective, using, parts: [] as WieldPart[], toHit: 0, drop: null };
  if (available.length === 0) return { ...base, blocked: "noArms" };
  if (using.length < hands) return { ...base, blocked: "needsTwo" };
  if (input.dual && (hands === 2 || available.length < 2)) return { ...base, blocked: "dualNeedsArm" };

  const parts: WieldPart[] = [];
  const oneHand = hands === 1;
  const raw = oneHand ? ONE_HAND_PENALTY[effective] : 0;
  const withDual = raw + (oneHand && input.dual ? 10 : 0);
  let penalty = withDual;
  if (penalty > 0 && input.mythicStrength > 0) {
    const floor = input.melee && (original === "dualWield" || original === "oneHanded") ? 0 : 10;
    penalty = Math.max(Math.min(penalty, floor), penalty - 5 * input.mythicStrength);
  }
  if (raw > 0) parts.push({ key: "oneHanded", value: -raw });
  if (oneHand && input.dual) parts.push({ key: "dual", value: -10 });
  if (penalty !== withDual) parts.push({ key: "mythic", value: withDual - penalty });
  if (input.braced && penalty > 0) {
    const halved = Math.floor(penalty / 2);
    parts.push({ key: "braced", value: penalty - halved });
    penalty = halved;
  }
  if (effective === "heavy" && !input.braced) parts.push({ key: "heavy", value: -20 });
  for (const arm of using) {
    if (arm.condition === "broken") parts.push({ key: "broken", value: -20, arm: arm.label });
    if (arm.condition === "useless") parts.push({ key: "useless", value: -30, arm: arm.label });
  }
  if (available.some((arm) => arm.condition === "useless" && !arm.splinted && !using.includes(arm))) parts.push({ key: "unusedUseless", value: -10 });

  // Drop: one-handed TH/HW, Dual adds −20 to it; unbraced Heavy always
  // checks. Bracing halves it; Mythic offsets the check.
  let dropPenalty = oneHand ? DROP_PENALTY[effective] : 0;
  if (dropPenalty > 0 && input.dual) dropPenalty += 20;
  if (input.braced) dropPenalty = Math.floor(dropPenalty / 2);
  const checks = dropPenalty > 0 || (effective === "heavy" && !input.braced);
  const drop = checks ? { penalty: dropPenalty, mitigated: Math.max(0, dropPenalty - 10 * input.mythicStrength) } : null;
  return { ...base, blocked: null, parts, toHit: parts.reduce((sum, part) => sum + part.value, 0), drop };
}
