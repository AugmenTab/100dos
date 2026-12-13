import { CHARACTERISTIC_IDS, type CharacteristicId } from "../characteristic.js";
import type { ChangeTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import type { ChangeIndex } from "./collect.js";
import { type Statistic, applyChanges, changesFor } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import type { DerivationLabels } from "./labels.js";
import { STARTING_LANGUAGES } from "../languages.js";

// ── Resources and secondary statistics (Mythic CU1) ─────────────────────
//
//   Wounds max   40 + 2 × (TOU mod + Mythic TOU) + 10 per purchased
//                upgrade (pp.50–51), then `wounds` Changes
//   Fatigue max  2 × TOU mod (p.40), then `fatigue` Changes
//   Fatigue penalty  −5 per current level, to every ordinary Test; it is
//                a Test modifier, never folded into a Characteristic
//   Luck max     6 + purchases (at most 7, so 13) − burnt (pp.39, 50–51),
//                then `luck` Changes
//   Initiative   AGI mod + half of a positive Mythic AGI (minimum 1) +
//                the Fatigue penalty (an Initiative Test is a Test), then
//                `initiative` Changes; the modifier only, never a roll
//   Perceptive Range  2 × PER metres (pp.8, 26), then `perceptiveRange`
//   Education limit   2 × INT mod (p.105), then `educationLimit`
//   Language limit    1 starting Language + INT mod (p.9), then
//                     `languageLimit`
//
// Current Wounds, Fatigue and Luck are authored and never touched here: a
// maximum that falls doesn't lower them, and nothing heals, spends,
// refills or burns. A maximum whose inputs are unavailable is null, never
// a plausible-looking number.

export const STARTING_LUCK = 6;
export const MAX_LUCK_PURCHASES = 7;
export const WOUNDS_BASE = 40;
export const WOUNDS_PER_UPGRADE = 10;
export const FATIGUE_PENALTY_PER_LEVEL = -5;

export type ResourceSources = {
  wounds: { upgrades: number };
  fatigue: { value: number };
  luck: { purchased: number; burnt: number };
};

export type Maximum = { value: number | null; contributions: Contribution[] };

// A modifier every ordinary Test of some kind receives, with its
// explanation. Kept apart from the statistic a Test is made against, so a
// Test built on another (a Skill on a Characteristic) can apply each once.
export type TestModifier = { value: number; contributions: Contribution[] };

export type ResourceStage = {
  woundsMax: Maximum;
  fatigueMax: Maximum;
  luckMax: Maximum;
  initiative: Maximum;
  perceptiveRange: Maximum;
  educationLimit: Maximum;
  // 1 starting Language + INT mod (Mythic CU1 p.9), then `languageLimit`.
  languageLimit: Maximum;
  tests: {
    // −5 per Fatigue level: applies once to any ordinary Test.
    fatigue: TestModifier;
    // Characteristic-Test Changes (allCharacteristicTests and <id>Tests),
    // without Fatigue.
    characteristics: Record<CharacteristicId, TestModifier>;
  };
};

// The prepared shape of `system.language`: the acquired count and the
// limit. Over the limit is informative for the GM; nothing is removed.
export type LanguageCapacity = { value: number; max: number | null; contributions: Contribution[] };

export const RESOURCE_STAGE_TARGETS: readonly string[] = [
  "languageLimit",
  "wounds",
  "fatigue",
  "luck",
  "initiative",
  "perceptiveRange",
  "educationLimit",
  "allCharacteristicTests",
  ...CHARACTERISTIC_IDS.map((id) => `${id}Tests`),
];

const unavailable = (): Maximum => ({ value: null, contributions: [] });

function maximum(statistic: Statistic): Maximum {
  return { value: statistic.value, contributions: statistic.contributions };
}

// The positive Mythic AGI Initiative bonus: half, rounded down, at least 1
// when there is any Mythic AGI; nothing for zero or absence (p.22).
export function mythicInitiativeBonus(mythicAgi: number | null): number {
  if (mythicAgi === null || mythicAgi <= 0) return 0;
  return Math.max(1, Math.floor(mythicAgi / 2));
}

export function prepareResources(
  stage: CharacteristicStage,
  sources: ResourceSources,
  changes: ChangeIndex,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): ResourceStage {
  const { characteristics, mythic, scope } = stage;
  const term = labels.term;
  const apply = (baseline: Statistic, targets: string[], options: { minimum?: number } = {}) =>
    applyChanges(baseline, changesFor(changes, targets as ChangeTarget[]), { scope, labels: labels.changes, diagnostics, integer: true, ...options });
  const missing = (target: string, input: string): Maximum => {
    diagnostics.push({ code: "unavailableInput", target, detail: input });
    return unavailable();
  };

  // Fatigue penalty first: it depends only on authored current Fatigue.
  const levels = Math.max(0, sources.fatigue.value);
  const fatigue: TestModifier = {
    // No levels is 0, not −5 × 0 = −0 (which displays as "-0").
    value: levels === 0 ? 0 : FATIGUE_PENALTY_PER_LEVEL * levels,
    contributions: levels === 0 ? [] : [{ label: term("fatigue"), value: FATIGUE_PENALTY_PER_LEVEL * levels }],
  };

  const touMod = characteristics.tou.mod.value;
  const mythicTou = mythic.tou?.value ?? null;
  let woundsMax: Maximum;
  if (touMod === null) {
    woundsMax = missing("wounds", "tou");
  } else {
    const contributions: Contribution[] = [
      { label: term("woundsBase"), value: WOUNDS_BASE },
      { label: term("twiceToughnessModifier"), value: 2 * touMod },
    ];
    if (mythicTou !== null && mythicTou !== 0) contributions.push({ label: term("twiceMythicToughness"), value: 2 * mythicTou });
    if (sources.wounds.upgrades !== 0) contributions.push({ label: term("woundUpgrades"), value: WOUNDS_PER_UPGRADE * sources.wounds.upgrades });
    const value = contributions.reduce((sum, entry) => sum + entry.value, 0);
    woundsMax = maximum(apply({ value, contributions }, ["wounds"], { minimum: 0 }));
  }

  const fatigueMax = touMod === null
    ? missing("fatigue", "tou")
    : maximum(apply({ value: 2 * touMod, contributions: [{ label: term("twiceToughnessModifier"), value: 2 * touMod }] }, ["fatigue"], { minimum: 0 }));

  const purchased = Math.min(MAX_LUCK_PURCHASES, sources.luck.purchased);
  if (purchased !== sources.luck.purchased) diagnostics.push({ code: "luckPurchaseCap", target: "luck", detail: String(sources.luck.purchased) });
  const luckContributions: Contribution[] = [{ label: term("startingLuck"), value: STARTING_LUCK }];
  if (purchased !== 0) luckContributions.push({ label: term("purchasedLuck"), value: purchased });
  if (sources.luck.burnt !== 0) luckContributions.push({ label: term("burntLuck"), value: -sources.luck.burnt });
  const luckBase = luckContributions.reduce((sum, entry) => sum + entry.value, 0);
  const luckMax = maximum(apply({ value: luckBase, contributions: luckContributions }, ["luck"], { minimum: 0 }));

  const agiMod = characteristics.agi.mod.value;
  let initiative: Maximum;
  if (agiMod === null) {
    initiative = missing("initiative", "agi");
  } else {
    const contributions: Contribution[] = [{ label: term("agilityModifier"), value: agiMod }];
    const bonus = mythicInitiativeBonus(mythic.agi?.value ?? null);
    if (bonus !== 0) contributions.push({ label: term("mythicAgility"), value: bonus });
    // Fatigue's all-Test penalty also lowers Initiative (owner ruling).
    contributions.push(...fatigue.contributions);
    const value = contributions.reduce((sum, entry) => sum + entry.value, 0);
    initiative = maximum(apply({ value, contributions }, ["initiative"]));
  }

  const per = characteristics.per.value;
  const perceptiveRange = per === null
    ? missing("perceptiveRange", "per")
    : maximum(apply({ value: 2 * per, contributions: [{ label: term("twicePerception"), value: 2 * per }] }, ["perceptiveRange"], { minimum: 0 }));

  const intMod = characteristics.int.mod.value;
  const educationLimit = intMod === null
    ? missing("educationLimit", "int")
    : maximum(apply({ value: 2 * intMod, contributions: [{ label: term("twiceIntellectModifier"), value: 2 * intMod }] }, ["educationLimit"], { minimum: 0 }));

  const languageLimit = intMod === null
    ? missing("languageLimit", "int")
    : maximum(apply({ value: STARTING_LANGUAGES + intMod, contributions: [{ label: term("startingLanguage"), value: STARTING_LANGUAGES }, { label: term("intellectModifier"), value: intMod }] }, ["languageLimit"], { minimum: 0 }));

  const characteristicTests = Object.fromEntries(
    CHARACTERISTIC_IDS.map((id) => {
      const modifier = apply({ value: 0, contributions: [] }, ["allCharacteristicTests", `${id}Tests`]);
      return [id, { value: modifier.value, contributions: modifier.contributions }];
    }),
  ) as Record<CharacteristicId, TestModifier>;

  return { woundsMax, fatigueMax, luckMax, initiative, perceptiveRange, educationLimit, languageLimit, tests: { fatigue, characteristics: characteristicTests } };
}
