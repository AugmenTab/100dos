// ── Statistic formula overrides ─────────────────────────────────────────
//
// Per-Actor replacements for the baseline of selected derived statistics.
// A formula replaces only the foundational calculation: the statistic's
// own independent contributions (purchased upgrades, burnt Luck, the
// Fatigue penalty), its Computed Changes, rounding, minimums and mechanical
// restrictions still apply after it (derivation/resources.ts, load.ts).
// This differs from a `set` Change, which replaces everything before it.
//
// An empty or whitespace-only formula inherits the system's calculation.
// An explicit formula that can't be evaluated leaves the statistic
// unavailable, diagnosed; it never falls back to the default.

export const STATISTIC_FORMULA_TARGETS = [
  "wounds",
  "fatigue",
  "luck",
  "initiative",
  "perceptiveRange",
  "carryWeight",
  "educationLimit",
  "languageLimit",
] as const;

export type StatisticFormulaTarget = (typeof STATISTIC_FORMULA_TARGETS)[number];

export type StatisticFormulas = Record<StatisticFormulaTarget, string>;

export const blankStatisticFormulas = (): StatisticFormulas =>
  Object.fromEntries(STATISTIC_FORMULA_TARGETS.map((target) => [target, ""])) as StatisticFormulas;

// The authored override for a statistic, or null when it inherits the
// default (blank, whitespace-only, or absent from older data).
export function statisticOverride(formulas: Partial<StatisticFormulas> | undefined, target: StatisticFormulaTarget): string | null {
  const formula = formulas?.[target];
  return typeof formula === "string" && formula.trim() !== "" ? formula : null;
}

export function statisticFormulasField(): foundry.data.fields.SchemaField {
  const { SchemaField, StringField } = foundry.data.fields;
  return new SchemaField(Object.fromEntries(STATISTIC_FORMULA_TARGETS.map((target) => [target, new StringField({ required: true, initial: "" })])));
}
