import type { NumericOverride } from "../items/overrides.js";
import type { ReloadTime } from "../items/reload-time.js";
import type { FormulaScope } from "./formula.js";
import type { DerivationLabels } from "./labels.js";
import { type Resolved, applyNumericOverride, floorResolved, minimumResolved, resolveFormula, unresolved } from "./numeric-override.js";

// ── Reload ──────────────────────────────────────────────────────────────
//
// The ordinary, unassisted reload statistic of one Weapon with one
// Magazine (Mythic 7.0 CU1 p.12), informational only: nothing is spent.
//
// Reload Time, in Half Actions:
//   effective base = the Weapon's Base Reload Time formula, then the
//                    Magazine's reloadTimeOverride (add, scale or set)
//   reduction      = floor(AGI mod ÷ 2) + floor(WFR mod ÷ 2), counted
//                    separately
//   Reload Time    = max(1, floor(effective base − reduction))
//
// Single Loading is a rate, not a duration: one round per two points of
// the combined modifiers, at most four, per Half Action:
//   min(4, max(0, floor((AGI mod + WFR mod) ÷ 2)))
//
// A missing or failing formula, or an unavailable modifier, leaves the
// value unresolved with its problem; it never becomes zero. The Magazine
// is a parameter, so a future swap can price a different compatible one.
// Unknown-faction penalties, familiarity and assisted reloading are
// execution's concern.

export const SINGLE_LOADING_MAXIMUM = 4;
export const MINIMUM_RELOAD_TIME = 1;

export type PreparedReload =
  | { type: "none" }
  | ({ type: "time" } & Resolved)
  | ({ type: "singleLoading" } & Resolved);

export type ReloadMagazine = { name: string; reloadTimeOverride: NumericOverride | null };

// A Characteristic modifier, or why there isn't one.
function modifier(scope: FormulaScope, id: "agi" | "wfr", label: string): Resolved {
  const value = scope.get(`${id}.mod`);
  if (value === undefined || value === null) return unresolved([{ source: label, formula: `@${id}.mod`, error: { kind: "unavailableReference", reference: `@${id}.mod` } }]);
  return { value, contributions: [], problems: [] };
}

export function prepareReload(
  reloadTime: ReloadTime | null,
  weaponName: string,
  magazine: ReloadMagazine | null,
  scope: FormulaScope,
  labels: DerivationLabels,
): PreparedReload {
  if (!reloadTime) return { type: "none" };
  const agi = modifier(scope, "agi", labels.term("agilityModifier"));
  const wfr = modifier(scope, "wfr", labels.term("warfareRangeModifier"));
  const missing = [...agi.problems, ...wfr.problems];

  if (reloadTime.type === "singleLoading") {
    if (agi.value === null || wfr.value === null) return { type: "singleLoading", ...unresolved(missing) };
    const raw = Math.floor((agi.value + wfr.value) / 2);
    let rate: Resolved = { value: raw, contributions: raw === 0 ? [] : [{ label: labels.term("halfLoadingModifiers"), value: raw }], problems: [] };
    rate = minimumResolved(rate, 0, labels);
    if (rate.value! > SINGLE_LOADING_MAXIMUM) {
      rate = { ...rate, value: SINGLE_LOADING_MAXIMUM, contributions: [...rate.contributions, { label: labels.term("singleLoadingMaximum"), value: SINGLE_LOADING_MAXIMUM - rate.value! }] };
    }
    return { type: "singleLoading", ...rate };
  }

  // The Weapon's base, then the Magazine's override.
  let time = reloadTime.base.trim() === ""
    ? unresolved([{ source: weaponName, formula: "", error: { kind: "empty" } }])
    : resolveFormula(reloadTime.base, scope, labels.base(weaponName));
  if (magazine) time = applyNumericOverride(time, magazine.reloadTimeOverride, magazine.name, scope, labels);
  if (time.value === null || agi.value === null || wfr.value === null) return { type: "time", ...unresolved([...time.problems, ...missing]) };

  const agiReduction = Math.floor(agi.value / 2);
  const wfrReduction = Math.floor(wfr.value / 2);
  let total: Resolved = {
    value: time.value - agiReduction - wfrReduction,
    contributions: [
      ...time.contributions,
      ...(agiReduction === 0 ? [] : [{ label: labels.term("halfAgilityModifierReload"), value: -agiReduction }]),
      ...(wfrReduction === 0 ? [] : [{ label: labels.term("halfWarfareRangeModifierReload"), value: -wfrReduction }]),
    ],
    problems: [],
  };
  total = floorResolved(total, labels);
  total = minimumResolved(total, MINIMUM_RELOAD_TIME, labels);
  return { type: "time", ...total };
}
