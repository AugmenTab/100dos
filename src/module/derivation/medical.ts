import type { ChangeTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import type { ChangeIndex } from "./collect.js";
import { type Statistic, applyChanges, changesFor } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import type { DerivationLabels } from "./labels.js";
import type { Maximum, ResourceStage } from "./resources.js";

// ── Medical statistics (Mythic CU1 pp.40–45) ────────────────────────────
//
// Each value is its own Change target, applied once through the ordinary
// pipeline (derivation/changes.ts):
//
//   Death threshold     effective maximum Wounds as a positive magnitude,
//                       then `deathThreshold` Changes, then negated: a +5
//                       Change takes 54 from −54 to −59
//   Unconsciousness     ½ effective maximum Fatigue, then
//                       `unconsciousThreshold`; reached at Fatigue ≥ it
//                       (11 first triggers at 6, compared directly)
//   Coma                effective maximum Fatigue, then `comaThreshold`;
//                       reached strictly above it
//   Natural healing     1 Wound per day, then `naturalHealing`
//   Assisted healing    TOU mod Wounds per day under Extended Medical
//                       care (replacing natural healing), then
//                       `assistedHealing`
//   Bleedout rate       5 Wounds per Turn, then `bleedoutRate`
//   Breath capacity     2 × TOU mod Turns, then `breathCapacity`
//   Looming Death bonus TOU mod + Mythic TOU Rounds, then
//                       `loomingDeathBonus`
//   Unconscious time    10 − TOU mod − Mythic TOU minutes, then
//                       `unconsciousDuration`, at least 1 (time for Wounds
//                       taken is added at the table, not here)
//   Fatigue recovery    1 level per hour of ordinary rest, then
//                       `fatigueRecovery`
//   Full recovery       8 consecutive hours of ordinary rest, then
//                       `fullFatigueRecovery`
//
// An absent Mythic TOU adds nothing; a value built on an unavailable input
// (no TOU, so no maxima) is unavailable (null), never 0. Nothing here is a
// condition: the warnings below only compare current values, and no state,
// status or resource is ever written. Temporary Wounds are ignored for the
// comparisons (they absorb damage first, once damage resolution exists).

export const MEDICAL_STATISTICS = [
  "deathThreshold",
  "unconsciousThreshold",
  "comaThreshold",
  "naturalHealing",
  "assistedHealing",
  "bleedoutRate",
  "breathCapacity",
  "loomingDeathBonus",
  "unconsciousDuration",
  "fatigueRecovery",
  "fullFatigueRecovery",
] as const;

export type MedicalStatisticId = (typeof MEDICAL_STATISTICS)[number];

export const MEDICAL_STAGE_TARGETS: readonly string[] = MEDICAL_STATISTICS;

export const NATURAL_HEALING_PER_DAY = 1;
export const BLEEDOUT_RATE_PER_TURN = 5;
export const UNCONSCIOUS_BASE_MINUTES = 10;
export const UNCONSCIOUS_MINIMUM_MINUTES = 1;
export const FATIGUE_RECOVERY_PER_HOUR = 1;
export const FULL_FATIGUE_RECOVERY_HOURS = 8;

// The most severe warning for each resource, or null.
export type WoundsWarning = "death" | "unconscious" | null;
export type FatigueWarning = "coma" | "unconscious" | null;

export type MedicalStage = {
  statistics: Record<MedicalStatisticId, Maximum>;
  warnings: { wounds: WoundsWarning; fatigue: FatigueWarning };
};

export type MedicalCurrent = { wounds: number; fatigue: number };

const unavailable = (): Maximum => ({ value: null, contributions: [] });

// Whether current Wounds have reached the death threshold, or (a separate
// rule) are at or below zero; the more severe applies. An unavailable
// threshold only drops its own warning.
export function woundsWarning(wounds: number, deathThreshold: number | null): WoundsWarning {
  if (deathThreshold !== null && wounds <= deathThreshold) return "death";
  if (wounds <= 0) return "unconscious";
  return null;
}

export function fatigueWarning(fatigue: number, unconscious: number | null, coma: number | null): FatigueWarning {
  if (coma !== null && fatigue > coma) return "coma";
  if (unconscious !== null && fatigue >= unconscious) return "unconscious";
  return null;
}

// The first whole Fatigue level an "at or above" threshold triggers at:
// 5.5 first triggers at 6.
export function firstTriggeringLevel(threshold: number): number {
  return Math.ceil(threshold);
}

export function prepareMedical(
  stage: CharacteristicStage,
  resources: Pick<ResourceStage, "woundsMax" | "fatigueMax">,
  current: MedicalCurrent,
  changes: ChangeIndex,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): MedicalStage {
  const term = labels.term;
  const apply = (target: MedicalStatisticId, baseline: Statistic, options: { integer?: boolean; minimum?: number } = {}): Maximum => {
    const result = applyChanges(baseline, changesFor(changes, [target as ChangeTarget]), { scope: stage.scope, labels: labels.changes, diagnostics, integer: true, minimum: 0, ...options });
    return { value: result.value, contributions: result.contributions };
  };
  const fixed = (target: MedicalStatisticId, key: string, value: number): Maximum => apply(target, { value, contributions: [{ label: term(key), value }] });
  const touMod = stage.characteristics.tou.mod.value;
  const mythicTou = stage.mythic.tou?.value ?? null;
  const mythicTerms = (sign: 1 | -1): Contribution[] => (mythicTou !== null && mythicTou !== 0 ? [{ label: term("mythicToughness"), value: sign * mythicTou }] : []);
  const sum = (contributions: Contribution[]) => contributions.reduce((total, entry) => total + entry.value, 0);
  const fromToughness = (target: MedicalStatisticId, contributions: Contribution[] | null, options: { minimum?: number } = {}): Maximum =>
    contributions === null ? unavailable() : apply(target, { value: sum(contributions), contributions }, options);

  // The magnitude takes the Changes; the threshold is its negation, and so
  // is each line of its breakdown, which therefore still sums to it.
  const woundsMax = resources.woundsMax.value;
  const magnitude = woundsMax === null ? null : apply("deathThreshold", { value: woundsMax, contributions: [{ label: term("maximumWounds"), value: woundsMax }] }, { integer: false });
  const deathThreshold: Maximum = magnitude && magnitude.value !== null
    ? { value: magnitude.value === 0 ? 0 : -magnitude.value, contributions: magnitude.contributions.map((entry) => ({ ...entry, value: entry.value === 0 ? 0 : -entry.value })) }
    : unavailable();

  const fatigueMax = resources.fatigueMax.value;
  const unconsciousThreshold = fatigueMax === null
    ? unavailable()
    : apply("unconsciousThreshold", { value: fatigueMax / 2, contributions: [{ label: term("halfMaximumFatigue"), value: fatigueMax / 2 }] }, { integer: false });
  const comaThreshold = fatigueMax === null
    ? unavailable()
    : apply("comaThreshold", { value: fatigueMax, contributions: [{ label: term("maximumFatigue"), value: fatigueMax }] }, { integer: false });

  const statistics: Record<MedicalStatisticId, Maximum> = {
    deathThreshold,
    unconsciousThreshold,
    comaThreshold,
    naturalHealing: fixed("naturalHealing", "naturalHealing", NATURAL_HEALING_PER_DAY),
    assistedHealing: fromToughness("assistedHealing", touMod === null ? null : [{ label: term("toughnessModifier"), value: touMod }]),
    bleedoutRate: fixed("bleedoutRate", "bleedoutRate", BLEEDOUT_RATE_PER_TURN),
    breathCapacity: fromToughness("breathCapacity", touMod === null ? null : [{ label: term("twiceToughnessModifier"), value: 2 * touMod }]),
    loomingDeathBonus: fromToughness("loomingDeathBonus", touMod === null ? null : [{ label: term("toughnessModifier"), value: touMod }, ...mythicTerms(1)]),
    unconsciousDuration: fromToughness(
      "unconsciousDuration",
      touMod === null ? null : [{ label: term("unconsciousBase"), value: UNCONSCIOUS_BASE_MINUTES }, { label: term("toughnessModifier"), value: -touMod }, ...mythicTerms(-1)],
      { minimum: UNCONSCIOUS_MINIMUM_MINUTES },
    ),
    fatigueRecovery: fixed("fatigueRecovery", "ordinaryRest", FATIGUE_RECOVERY_PER_HOUR),
    fullFatigueRecovery: fixed("fullFatigueRecovery", "ordinaryRest", FULL_FATIGUE_RECOVERY_HOURS),
  };

  return {
    statistics,
    warnings: {
      wounds: woundsWarning(current.wounds, deathThreshold.value),
      fatigue: fatigueWarning(current.fatigue, unconsciousThreshold.value, comaThreshold.value),
    },
  };
}
