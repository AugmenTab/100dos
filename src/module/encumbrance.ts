import { type MovementMode } from "./movement.js";
import type { FlightLoadState, LoadState, LoadThresholds, SwimLoadState, Threshold } from "./derivation/load.js";

export type Thresholds = LoadThresholds;
export type EncumbranceThreshold = Threshold;

// Entirely prepared; nothing is stored (see derivation/physical.ts and
// derivation/load.ts).
//   carried  Actual Weight of carried possessions
//   felt     their Felt Weight, what burdens the bearer
//   total    Actual Weight of everything owned, carried or not
//   thresholds, state, swim, flight  from Carry Weight; null when STR or
//            TOU is unavailable (flight also when there's no flight mode)
export type Encumbrance = {
  carried: number;
  felt: number;
  total: number;
  thresholds: Thresholds | null;
  state: LoadState | null;
  swim: SwimLoadState | null;
  flight: FlightLoadState | null;
};

// Band labels describe the band itself, never the consequence of exceeding
// it (there is deliberately no "immobile"/"maximum load exceeded" key —
// see .local/plan.md's "Threshold Semantics" section). "encumbered" is
// shared between the swim and fly tracks; the other keys are track-specific.
export type EncumbranceBandKey =
  | "normal"
  | "overEncumbered"
  | "heavilyEncumbered"
  | "encumbered"
  | "heavy"
  | "maximumLoad";

export type EncumbranceBand = {
  labelKey: EncumbranceBandKey;
  thresholdValue: number;
  fillPercent: number;
};

// Sequential range bar: only the load falling within [min, max) fills this
// bar, not the load's total relative to a cumulative threshold. Guards
// max <= min (every threshold defaults to 0 in this wireframe) to an empty
// bar rather than dividing by zero.
function band(min: number, max: number, felt: number, labelKey: EncumbranceBandKey): EncumbranceBand {
  const range = max - min;
  const fillPercent = range > 0 ? Math.min(Math.max((felt - min) / range, 0), 1) * 100 : 0;
  return { labelKey, thresholdValue: max, fillPercent };
}

// Render data only — never persisted to Actor data (see .local/plan.md's
// "Bar Fill Calculation" and "Prepared bar percentages are render data"
// requirements). Track selection mirrors the existing
// land/climb/burrow -> base, swim -> swim, fly -> fly mapping already
// driving the Dashboard's Movement table (system.movement.effectiveMode,
// the current mode).
export function encumbranceBands(encumbrance: Pick<Encumbrance, "felt" | "thresholds">, mode: MovementMode): EncumbranceBand[] {
  const { felt, thresholds } = encumbrance;
  // No capacity to measure against: no bars, never a fake percentage.
  if (thresholds === null) return [];

  if (mode === "swim") {
    const { carry, encumbered, heavy, maximum } = thresholds.swim;
    return [
      band(0, carry.value, felt, "normal"),
      band(carry.value, encumbered.value, felt, "encumbered"),
      band(encumbered.value, heavy.value, felt, "heavy"),
      band(heavy.value, maximum.value, felt, "maximumLoad"),
    ];
  }

  if (mode === "fly") {
    if (thresholds.fly === null) return [];
    const { carry, encumbered } = thresholds.fly;
    return [band(0, carry.value, felt, "normal"), band(carry.value, encumbered.value, felt, "encumbered")];
  }

  const { carry, encumbered, heavy } = thresholds.base;
  return [
    band(0, carry.value, felt, "normal"),
    band(carry.value, encumbered.value, felt, "overEncumbered"),
    band(encumbered.value, heavy.value, felt, "heavilyEncumbered"),
  ];
}
