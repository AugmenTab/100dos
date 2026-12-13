import { CHARACTERISTIC_IDS, type CharacteristicId } from "../characteristic.js";
import type { ChangeTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import type { ChangeIndex } from "./collect.js";
import { type Statistic, applyChanges, changesFor, formulaFailure } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import type { DerivationLabels } from "./labels.js";
import { STARTING_LANGUAGES } from "../languages.js";
import { type StatisticFormulaTarget, type StatisticFormulas, statisticOverride } from "../statistic-formulas.js";
import { type FormulaScope, evaluateFormula } from "./formula.js";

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
// Each maximum, Initiative, Perceptive Range and both limits may have a
// per-Actor custom baseline (statistic-formulas.ts). It replaces only the
// rule's baseline: Wound upgrades, purchased and burnt Luck, the Fatigue
// penalty on Initiative, Changes, rounding and minimums still apply after
// it. Its own dependencies decide whether it resolves: a Wounds formula
// on INT doesn't need TOU.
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

// A statistic's custom baseline (statistic-formulas.ts): undefined when it
// inherits the default; null when the authored formula can't be calculated
// (diagnosed, and never replaced by the default); else the formula's value
// as one "Custom Baseline" Contribution. Evaluated in the Characteristics
// stage's scope, so it reads Characteristic and Mythic references only:
// no statistic of this or a later stage, so no recursion.
export function customBaseline(
  formulas: Partial<StatisticFormulas> | undefined,
  target: StatisticFormulaTarget,
  scope: FormulaScope,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): Statistic | null | undefined {
  const formula = statisticOverride(formulas, target);
  if (formula === null) return undefined;
  const result = evaluateFormula(formula, scope);
  if (result.ok) return { value: result.value, contributions: [{ label: labels.term("customBaseline"), value: result.value }] };
  diagnostics.push({ code: "statisticFormulaInvalid", target, detail: formulaFailure(result.errors).detail ?? formula.trim() });
  return null;
}

export function prepareResources(
  stage: CharacteristicStage,
  sources: ResourceSources,
  changes: ChangeIndex,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
  formulas?: Partial<StatisticFormulas>,
): ResourceStage {
  const { characteristics, mythic, scope } = stage;
  const term = labels.term;
  const apply = (baseline: Statistic, targets: string[], options: { minimum?: number } = {}) =>
    applyChanges(baseline, changesFor(changes, targets as ChangeTarget[]), { scope, labels: labels.changes, diagnostics, integer: true, ...options });
  const missing = (target: string, input: string): Maximum => {
    diagnostics.push({ code: "unavailableInput", target, detail: input });
    return unavailable();
  };
  const custom = (target: StatisticFormulaTarget) => customBaseline(formulas, target, scope, labels, diagnostics);
  // A statistic with a custom baseline: the formula, then the statistic's
  // independent contributions (`extra`), then its Changes. With no
  // override, `fallback` computes the default exactly as before.
  const resolve = (target: StatisticFormulaTarget, extra: Contribution[], finish: (baseline: Statistic) => Maximum, fallback: () => Maximum): Maximum => {
    const baseline = custom(target);
    if (baseline === undefined) return fallback();
    if (baseline === null) return unavailable();
    const contributions = [...baseline.contributions, ...extra];
    return finish({ value: contributions.reduce((sum, entry) => sum + entry.value, 0), contributions });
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
  const upgrades: Contribution[] = sources.wounds.upgrades !== 0 ? [{ label: term("woundUpgrades"), value: WOUNDS_PER_UPGRADE * sources.wounds.upgrades }] : [];
  const finishWounds = (baseline: Statistic) => maximum(apply(baseline, ["wounds"], { minimum: 0 }));
  const woundsMax = resolve("wounds", upgrades, finishWounds, () => {
    if (touMod === null) return missing("wounds", "tou");
    const contributions: Contribution[] = [
      { label: term("woundsBase"), value: WOUNDS_BASE },
      { label: term("twiceToughnessModifier"), value: 2 * touMod },
    ];
    if (mythicTou !== null && mythicTou !== 0) contributions.push({ label: term("twiceMythicToughness"), value: 2 * mythicTou });
    contributions.push(...upgrades);
    const value = contributions.reduce((sum, entry) => sum + entry.value, 0);
    return finishWounds({ value, contributions });
  });

  const finishFatigue = (baseline: Statistic) => maximum(apply(baseline, ["fatigue"], { minimum: 0 }));
  const fatigueMax = resolve("fatigue", [], finishFatigue, () =>
    touMod === null ? missing("fatigue", "tou") : finishFatigue({ value: 2 * touMod, contributions: [{ label: term("twiceToughnessModifier"), value: 2 * touMod }] }),
  );

  const purchased = Math.min(MAX_LUCK_PURCHASES, sources.luck.purchased);
  if (purchased !== sources.luck.purchased) diagnostics.push({ code: "luckPurchaseCap", target: "luck", detail: String(sources.luck.purchased) });
  const luckAdjustments: Contribution[] = [];
  if (purchased !== 0) luckAdjustments.push({ label: term("purchasedLuck"), value: purchased });
  if (sources.luck.burnt !== 0) luckAdjustments.push({ label: term("burntLuck"), value: -sources.luck.burnt });
  const finishLuck = (baseline: Statistic) => maximum(apply(baseline, ["luck"], { minimum: 0 }));
  const luckMax = resolve("luck", luckAdjustments, finishLuck, () => {
    const luckContributions: Contribution[] = [{ label: term("startingLuck"), value: STARTING_LUCK }, ...luckAdjustments];
    const luckBase = luckContributions.reduce((sum, entry) => sum + entry.value, 0);
    return finishLuck({ value: luckBase, contributions: luckContributions });
  });

  const agiMod = characteristics.agi.mod.value;
  // Fatigue's all-Test penalty also lowers Initiative (owner ruling),
  // whatever its baseline.
  const finishInitiative = (baseline: Statistic) => maximum(apply(baseline, ["initiative"]));
  const initiative = resolve("initiative", fatigue.contributions, finishInitiative, () => {
    if (agiMod === null) return missing("initiative", "agi");
    const contributions: Contribution[] = [{ label: term("agilityModifier"), value: agiMod }];
    const bonus = mythicInitiativeBonus(mythic.agi?.value ?? null);
    if (bonus !== 0) contributions.push({ label: term("mythicAgility"), value: bonus });
    contributions.push(...fatigue.contributions);
    const value = contributions.reduce((sum, entry) => sum + entry.value, 0);
    return finishInitiative({ value, contributions });
  });

  const per = characteristics.per.value;
  const finishPerceptive = (baseline: Statistic) => maximum(apply(baseline, ["perceptiveRange"], { minimum: 0 }));
  const perceptiveRange = resolve("perceptiveRange", [], finishPerceptive, () =>
    per === null ? missing("perceptiveRange", "per") : finishPerceptive({ value: 2 * per, contributions: [{ label: term("twicePerception"), value: 2 * per }] }),
  );

  const intMod = characteristics.int.mod.value;
  const finishEducation = (baseline: Statistic) => maximum(apply(baseline, ["educationLimit"], { minimum: 0 }));
  const educationLimit = resolve("educationLimit", [], finishEducation, () =>
    intMod === null ? missing("educationLimit", "int") : finishEducation({ value: 2 * intMod, contributions: [{ label: term("twiceIntellectModifier"), value: 2 * intMod }] }),
  );

  const finishLanguage = (baseline: Statistic) => maximum(apply(baseline, ["languageLimit"], { minimum: 0 }));
  const languageLimit = resolve("languageLimit", [], finishLanguage, () =>
    intMod === null
      ? missing("languageLimit", "int")
      : finishLanguage({ value: STARTING_LANGUAGES + intMod, contributions: [{ label: term("startingLanguage"), value: STARTING_LANGUAGES }, { label: term("intellectModifier"), value: intMod }] }),
  );

  const characteristicTests = Object.fromEntries(
    CHARACTERISTIC_IDS.map((id) => {
      const modifier = apply({ value: 0, contributions: [] }, ["allCharacteristicTests", `${id}Tests`]);
      return [id, { value: modifier.value, contributions: modifier.contributions }];
    }),
  ) as Record<CharacteristicId, TestModifier>;

  return { woundsMax, fatigueMax, luckMax, initiative, perceptiveRange, educationLimit, languageLimit, tests: { fatigue, characteristics: characteristicTests } };
}
