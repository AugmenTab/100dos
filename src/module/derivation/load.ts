import type { Contribution } from "../contribution.js";
import type { ChangeIndex } from "./collect.js";
import { applyChanges, changesFor } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import type { DerivationLabels } from "./labels.js";
import { type TestModifier, customBaseline } from "./resources.js";
import type { StatisticFormulas } from "../statistic-formulas.js";

// ── Carrying capacity and load (Mythic pp.16–17, 51, 87) ────────────────
//
// Carry Weight C = (STR + TOU + 10 × Mythic STR + 10 × Mythic TOU) / 2 kg
// (p.17), plus `carryWeight` Changes, rounded down once at the end
// (minimum 0). The baseline keeps its fraction until then, so fractional
// Changes (a Trait adding (@str.value + @tou.value) / 2, say) combine with
// it exactly. Every threshold is derived from the resolved C, so a Change
// to C moves them all.
//
// Load is the carried Felt Weight (Phase 06's physical totals):
//   ≤ C          normal
//   > C          over-encumbered: −20 to physical-movement Tests
//   ≥ 2C         heavily encumbered: −40 instead, movement halved
//   ≥ 3C         immobile
// Lift is 3C and push 5C. With C = 0, no load is normal and any load is
// immobile.
//
// STR 0 "can't Lift, Carry, or Push any objects" (p.7). By owner ruling
// that overrides the capacity formula: C is 0 (shown as a "Strength 0"
// contribution, with no `carryWeight` Changes), so every threshold is 0
// and any load is immobile. `canLiftCarryPush` states the same capability
// directly for execution and the sheet.
//
// A per-Actor custom baseline (statistic-formulas.ts) replaces the formula
// above, before `carryWeight` Changes; STR 0 still makes C 0.
//
// Swimming (p.16), the strongest band only:
//   > 0.5C  −10 swim Tests, −1 swim speed
//   > 0.75C −30, −2
//   ≥ 0.9C  −50, −3
//   > C     can't swim without flotation
// Flight (p.87), only for an Actor with a flight mode:
//   > 0.5C  loses its doubled speed (halved)
//   > 0.75C can't fly

export type LoadState = "normal" | "overEncumbered" | "heavilyEncumbered" | "immobile";
export type SwimLoadState = "normal" | "light" | "moderate" | "severe" | "cannotSwim";
export type FlightLoadState = "normal" | "reduced" | "cannotFly";

export type Threshold = { value: number; contributions: Contribution[] };

export type LoadThresholds = {
  base: { carry: Threshold; encumbered: Threshold; heavy: Threshold; lift: Threshold; push: Threshold };
  swim: { carry: Threshold; encumbered: Threshold; heavy: Threshold; maximum: Threshold };
  fly: { carry: Threshold; encumbered: Threshold } | null;
};

export type LoadStage = {
  // Null when STR or TOU is unavailable: no capacity, so no load state.
  thresholds: LoadThresholds | null;
  state: LoadState | null;
  swim: { state: SwimLoadState; speedPenalty: number } | null;
  flight: FlightLoadState | null;
  // False at STR 0 (p.7); null when STR is unavailable.
  canLiftCarryPush: boolean | null;
  // Named Test modifiers for later Skill and Action use. Physical-movement
  // Tests take `movement`; swim Tests take `swim` instead.
  tests: { movement: TestModifier; swim: TestModifier };
};

export const LOAD_STAGE_TARGETS: readonly string[] = ["carryWeight"];

const SWIM_BANDS: readonly { state: SwimLoadState; test: number; speed: number }[] = [
  { state: "light", test: -10, speed: -1 },
  { state: "moderate", test: -30, speed: -2 },
  { state: "severe", test: -50, speed: -3 },
];

function tidy(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

export function loadState(felt: number, carry: number): LoadState {
  if (felt <= carry) return "normal";
  if (carry <= 0) return "immobile";
  if (felt >= 3 * carry) return "immobile";
  if (felt >= 2 * carry) return "heavilyEncumbered";
  return "overEncumbered";
}

export function swimLoadState(felt: number, carry: number): SwimLoadState {
  if (felt > carry) return "cannotSwim";
  if (felt >= 0.9 * carry && felt > 0) return "severe";
  if (felt > 0.75 * carry) return "moderate";
  if (felt > 0.5 * carry) return "light";
  return "normal";
}

export function flightLoadState(felt: number, carry: number): FlightLoadState {
  if (felt > 0.75 * carry) return "cannotFly";
  if (felt > 0.5 * carry) return "reduced";
  return "normal";
}

const noModifier = (): TestModifier => ({ value: 0, contributions: [] });

export function prepareLoad(
  stage: CharacteristicStage,
  felt: number,
  hasFlight: boolean,
  changes: ChangeIndex,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
  formulas?: Partial<StatisticFormulas>,
): LoadStage {
  const { characteristics, mythic, scope } = stage;
  const term = labels.term;
  const str = characteristics.str.value;
  const tou = characteristics.tou.value;
  const unavailable = (): LoadStage => ({
    thresholds: null,
    state: null,
    swim: null,
    flight: null,
    canLiftCarryPush: str === null ? null : str > 0,
    tests: { movement: noModifier(), swim: noModifier() },
  });
  const withChanges = (baseline: { value: number; contributions: Contribution[] }) =>
    applyChanges(baseline, changesFor(changes, ["carryWeight"]), {
      scope,
      labels: labels.changes,
      diagnostics,
      integer: true,
      // The breakdown keeps its exact (possibly fractional) terms; the
      // rounded total is shown as the value, with no Rounding row.
      explainRounding: false,
      minimum: 0,
    });
  // STR 0 can't lift, carry or push (p.7), whatever the baseline.
  const noStrength = () => ({ value: 0, contributions: [{ label: term("noStrength"), value: 0 }] });

  // A custom baseline replaces the rule's formula and its STR and TOU
  // dependency; the STR 0 restriction still applies, and the thresholds
  // follow the resolved capacity as ever. With STR 0 the capacity is known
  // to be zero whatever the formula, so even an override that fails (still
  // diagnosed) leaves the zero-capacity load state and its restrictions.
  const custom = customBaseline(formulas, "carryWeight", scope, labels, diagnostics);
  let carry: { value: number; contributions: Contribution[] };
  if (custom !== undefined) {
    if (str === 0) carry = noStrength();
    else if (custom === null) return unavailable();
    else carry = withChanges(custom);
  } else {
    if (str === null || tou === null) {
      diagnostics.push({ code: "unavailableInput", target: "carryWeight", detail: str === null ? "str" : "tou" });
      return unavailable();
    }
    // Each Mythic value adds 10 to its Characteristic before halving.
    const contributions: Contribution[] = [
      { label: term("halfStrength"), value: str / 2 },
      { label: term("halfToughness"), value: tou / 2 },
    ];
    const mythicStr = mythic.str?.value ?? 0;
    const mythicTou = mythic.tou?.value ?? 0;
    if (mythicStr !== 0) contributions.push({ label: term("mythicStrengthCarry"), value: 5 * mythicStr });
    if (mythicTou !== 0) contributions.push({ label: term("mythicToughnessCarry"), value: 5 * mythicTou });
    // The baseline keeps its fraction: Changes add to the exact value, and
    // only the result is rounded down (in withChanges).
    const exact = tidy(contributions.reduce((sum, entry) => sum + entry.value, 0));
    carry = str === 0 ? noStrength() : withChanges({ value: exact, contributions });
  }
  const c = carry.value;
  const scaled = (factor: number, key: string): Threshold => ({ value: tidy(factor * c), contributions: [{ label: term(key), value: tidy(factor * c) }] });

  const thresholds: LoadThresholds = {
    base: {
      carry: { value: c, contributions: carry.contributions },
      encumbered: scaled(2, "twiceCarry"),
      heavy: scaled(3, "thriceCarry"),
      lift: scaled(3, "thriceCarry"),
      push: scaled(5, "fiveTimesCarry"),
    },
    swim: {
      carry: scaled(0.5, "halfCarry"),
      encumbered: scaled(0.75, "threeQuartersCarry"),
      heavy: scaled(0.9, "ninetyPercentCarry"),
      maximum: scaled(1, "carry"),
    },
    fly: hasFlight ? { carry: scaled(0.5, "halfCarry"), encumbered: scaled(0.75, "threeQuartersCarry") } : null,
  };

  const state = loadState(felt, c);
  const movementPenalty = state === "overEncumbered" ? -20 : state === "normal" ? 0 : -40;
  const swimState = swimLoadState(felt, c);
  const swimBand = SWIM_BANDS.find((band) => band.state === swimState);
  return {
    thresholds,
    state,
    swim: { state: swimState, speedPenalty: swimBand?.speed ?? 0 },
    flight: hasFlight ? flightLoadState(felt, c) : null,
    canLiftCarryPush: str === null ? null : str > 0,
    tests: {
      movement: { value: movementPenalty, contributions: movementPenalty === 0 ? [] : [{ label: term(`load.${state}`), value: movementPenalty }] },
      swim: { value: swimBand?.test ?? 0, contributions: swimBand ? [{ label: term(`swimLoad.${swimState}`), value: swimBand.test }] : [] },
    },
  };
}
