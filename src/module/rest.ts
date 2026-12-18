// ── Rest (Phase 18-R.2) ─────────────────────────────────────────────────
//
// For alpha, one Rest is one day's recovery. The Dashboard's Rest dialog
// offers one healing choice (Natural or Assisted, never both) and two
// independent restorations, each checked by default:
//
//   Natural Healing   current Wounds + the Actor's daily Natural Healing
//   Assisted Healing  current Wounds + the Actor's daily Assisted Healing
//                     (both from derivation/medical.ts, after Changes)
//   Action Charges    every use pool whose period is a day or shorter
//                     (items/action.ts shouldRecharge("day"): day, hour,
//                     minute and encounter), shared Item pools included;
//                     "charges", "single" and "unlimited" stay untouched
//   Energy Shields    every currently applied source (primary and
//                     Overshields) with a positive Recharge Rate returns
//                     to its maximum; zero and negative Rates stay as
//                     they are
//
// Healing never raises Wounds above the maximum, and never lowers Wounds
// already above it. Nothing here writes: the sheet applies the plan once,
// on confirmation, and a cancelled dialog changes nothing.

export type RestHealing = "natural" | "assisted";

export const REST_HEALING: readonly RestHealing[] = ["natural", "assisted"];

export type RestChoice = {
  healing: RestHealing;
  restoreActions: boolean;
  rechargeShields: boolean;
};

export const DEFAULT_REST_CHOICE: RestChoice = { healing: "natural", restoreActions: true, rechargeShields: true };

export type RestHealingAmounts = Record<RestHealing, number | null>;

// The Wounds after healing `amount` (null: unavailable, so unchanged).
// Healing stops at the maximum, and an Actor already at or over it keeps
// its current value; with no maximum (no Toughness) nothing is healed.
export function healedWounds(current: number, max: number | null, amount: number | null): number {
  if (amount === null || max === null || amount <= 0) return current;
  if (current >= max) return current;
  return Math.min(max, current + amount);
}

// The shield sources a Rest recharges: applied ones with a positive Rate.
export function rechargeableShieldIds(sources: readonly { itemId: string; rechargeRate: { value: number } }[]): string[] {
  return sources.filter((source) => source.rechargeRate.value > 0).map((source) => source.itemId);
}

// A dialog's submitted fields as a choice, or null when the healing choice
// is missing or names an unavailable option.
export function parseRestChoice(
  fields: { healing: string | null; restoreActions: boolean; rechargeShields: boolean },
  amounts: RestHealingAmounts,
): RestChoice | null {
  const healing = REST_HEALING.find((option) => option === fields.healing);
  if (healing === undefined || amounts[healing] === null) return null;
  return { healing, restoreActions: fields.restoreActions, rechargeShields: fields.rechargeShields };
}
