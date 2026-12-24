import { DAMAGE_DICE, DAMAGE_TYPE_TAGS, type DamageDie, type DamageType, isDamageDie, isDamageType } from "./damage.js";
import { type ActionSpecialRules, SPECIAL_RULES, type SpecialRuleId, type SpecialRuleOverride, authoredSpecialRuleText, specialRulesErrors } from "./special-rules.js";
import { type EffectDelivery, deliveriesErrors } from "./action-authoring.js";

// Typed Overrides: contributions to a property that some other source
// (Ammunition, a Magazine, a probabilistic Action outcome, later an Item
// modification) makes to an Attack, rather than a second complete Attack
// definition. Which operations are valid depends on the property, so each
// property has its own override type. An absent override inherits.
//
// Every operand is a formula string; nothing here evaluates one.

export type NumericOverrideType = "add" | "scale" | "set";

// A mandatory numeric property: no Remove — setting it to zero already
// expresses the absence of its contribution.
export type NumericOverride = { type: NumericOverrideType; value: string };

// An optional property, which can be set or removed outright.
export type OptionalOverride<T> = { type: "set"; value: T } | { type: "remove" };

export type DamageDiceOverrides = {
  count?: NumericOverride;
  die?: DamageDie;
};

export type OptimalRangeOverrides = {
  min?: NumericOverride;
  max?: NumericOverride;
};

export type DamageOverrides = {
  dice?: DamageDiceOverrides;
  baseDamage?: NumericOverride;
  pierce?: NumericOverride;
  specialDamage?: NumericOverride;
  damageTypes?: DamageType[];
  specialRules?: ActionSpecialRules;
};

export type AttackOverrides = DamageOverrides & {
  toHit?: NumericOverride;
  range?: OptimalRangeOverrides;
  // Effects delivered by each round fired with these overrides (a Tracer's
  // Traced), on that round's own hit or trigger: never by loading, and
  // never by an adjacent round of another definition (Phase 19.4).
  effects?: EffectDelivery[];
};

// Which targets a consumer may override: probabilistic outcomes resolve
// after the Attack Test, so they only reach damage properties.
export type OverrideScope = "damage" | "attack";

export const NUMERIC_OVERRIDE_TYPES: Record<NumericOverrideType, string> = {
  add: "DOS100.overrides.operation.add",
  scale: "DOS100.overrides.operation.scale",
  set: "DOS100.overrides.operation.set",
};

export type NumericTargetId = "dice.count" | "baseDamage" | "pierce" | "specialDamage" | "toHit" | "range.min" | "range.max";

export type NumericTarget = { id: NumericTargetId; label: string; scope: OverrideScope };

// Numeric targets in editor order. Damage-scoped targets are available to
// every consumer; attack-scoped ones only to Attack Overrides.
export const NUMERIC_OVERRIDE_TARGETS: NumericTarget[] = [
  { id: "dice.count", label: "DOS100.overrides.target.diceCount", scope: "damage" },
  { id: "baseDamage", label: "DOS100.overrides.target.baseDamage", scope: "damage" },
  { id: "pierce", label: "DOS100.overrides.target.pierce", scope: "damage" },
  { id: "specialDamage", label: "DOS100.overrides.target.specialDamage", scope: "damage" },
  { id: "toHit", label: "DOS100.overrides.target.toHit", scope: "attack" },
  { id: "range.min", label: "DOS100.overrides.target.rangeMin", scope: "attack" },
  { id: "range.max", label: "DOS100.overrides.target.rangeMax", scope: "attack" },
];

export function numericTargets(scope: OverrideScope): NumericTarget[] {
  return NUMERIC_OVERRIDE_TARGETS.filter((target) => scope === "attack" || target.scope === "damage");
}

function getNumeric(overrides: AttackOverrides, id: NumericTargetId): NumericOverride | undefined {
  switch (id) {
    case "dice.count":
      return overrides.dice?.count;
    case "range.min":
      return overrides.range?.min;
    case "range.max":
      return overrides.range?.max;
    default:
      return overrides[id];
  }
}

// ── Validation ───────────────────────────────────────────────────────────

export function isNumericOverrideType(value: unknown): value is NumericOverrideType {
  return value === "add" || value === "scale" || value === "set";
}

export function numericOverrideErrors(value: unknown, path: string): string[] {
  if (value === undefined) return [];
  if (value === null || typeof value !== "object") return [`${path} must be an object`];
  const { type, value: operand, ...rest } = value as Record<string, unknown>;
  const errors: string[] = [];
  if (!isNumericOverrideType(type)) errors.push(`${path}.type must be add, scale or set`);
  if (typeof operand !== "string" || operand.trim() === "") errors.push(`${path}.value must be a formula`);
  if (Object.keys(rest).length > 0) errors.push(`${path} has unexpected fields: ${Object.keys(rest).join(", ")}`);
  return errors;
}

function objectErrors(value: unknown, path: string, allowed: readonly string[]): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  return extra.length > 0 ? [`${path} has unexpected fields: ${extra.join(", ")}`] : [];
}

export function damageOverridesErrors(value: unknown, path: string, scope: OverrideScope = "damage"): string[] {
  if (value === undefined || value === null) return [];
  const allowed = ["dice", "baseDamage", "pierce", "specialDamage", "damageTypes", "specialRules", ...(scope === "attack" ? ["toHit", "range", "effects"] : [])];
  const shape = objectErrors(value, path, allowed);
  if (shape.length > 0) return shape;
  const overrides = value as Record<string, unknown>;
  const errors: string[] = [];
  if (overrides["dice"] !== undefined) {
    const dice = overrides["dice"];
    errors.push(...objectErrors(dice, `${path}.dice`, ["count", "die"]));
    if (dice !== null && typeof dice === "object") {
      const { count, die } = dice as Record<string, unknown>;
      errors.push(...numericOverrideErrors(count, `${path}.dice.count`));
      if (die !== undefined && !isDamageDie(die)) errors.push(`${path}.dice.die must be a damage die`);
    }
  }
  for (const key of ["baseDamage", "pierce", "specialDamage", "toHit"] as const) {
    errors.push(...numericOverrideErrors(overrides[key], `${path}.${key}`));
  }
  const types = overrides["damageTypes"];
  if (types !== undefined && (!Array.isArray(types) || types.length === 0 || !types.every(isDamageType))) {
    errors.push(`${path}.damageTypes must be a nonempty list of damage types`);
  }
  if (overrides["range"] !== undefined) {
    const range = overrides["range"];
    errors.push(...objectErrors(range, `${path}.range`, ["min", "max"]));
    if (range !== null && typeof range === "object") {
      errors.push(...numericOverrideErrors((range as Record<string, unknown>)["min"], `${path}.range.min`));
      errors.push(...numericOverrideErrors((range as Record<string, unknown>)["max"], `${path}.range.max`));
    }
  }
  errors.push(...specialRulesErrors(overrides["specialRules"], `${path}.specialRules`));
  errors.push(...deliveriesErrors(overrides["effects"], `${path}.effects`));
  return errors;
}

export function attackOverridesErrors(value: unknown, path: string): string[] {
  return damageOverridesErrors(value, path, "attack");
}

// ── Editing ──────────────────────────────────────────────────────────────

export type OverrideOperation = "inherit" | NumericOverrideType;

export type NumericOverrideRow = {
  id: NumericTargetId;
  label: string;
  operation: OverrideOperation;
  value: string;
};

// The editor rows for the numeric targets a scope allows.
export function numericOverrideRows(overrides: AttackOverrides, scope: OverrideScope): NumericOverrideRow[] {
  return numericTargets(scope).map(({ id, label }) => {
    const current = getNumeric(overrides, id);
    return { id, label, operation: current?.type ?? "inherit", value: current?.value ?? "" };
  });
}

export type OverrideEditorInput = {
  numeric: Partial<Record<NumericTargetId, { operation: OverrideOperation; value: string }>>;
  // null or undefined inherits the die / the damage types.
  die?: DamageDie | null;
  damageTypes?: DamageType[] | null;
  specialRules?: ActionSpecialRules;
  // Attack scope only.
  effects?: EffectDelivery[];
};

// Builds the override structure an editor's inputs describe, keeping only
// the targets the scope allows. A numeric row with an operation but no
// operand is dropped rather than persisted half-formed.
export function overridesFromEditor(input: OverrideEditorInput, scope: OverrideScope): AttackOverrides {
  const result: AttackOverrides = {};
  for (const { id } of numericTargets(scope)) {
    const row = input.numeric[id];
    if (!row || row.operation === "inherit") continue;
    const operand = row.value.trim();
    if (operand === "") continue;
    const override: NumericOverride = { type: row.operation, value: operand };
    switch (id) {
      case "dice.count":
        result.dice = { ...result.dice, count: override };
        break;
      case "range.min":
        result.range = { ...result.range, min: override };
        break;
      case "range.max":
        result.range = { ...result.range, max: override };
        break;
      default:
        result[id] = override;
    }
  }
  if (input.die) result.dice = { ...result.dice, die: input.die };
  if (input.damageTypes && input.damageTypes.length > 0) result.damageTypes = [...input.damageTypes];
  if (input.specialRules && Object.keys(input.specialRules).length > 0) result.specialRules = { ...input.specialRules };
  if (scope === "attack" && input.effects && input.effects.length > 0) result.effects = input.effects.map((effect) => ({ ...effect }));
  return result;
}

export function isEmptyOverrides(overrides: AttackOverrides | null | undefined): boolean {
  return overrides === null || overrides === undefined || Object.keys(overrides).length === 0;
}

// ── Presentation ─────────────────────────────────────────────────────────

function numericSummary(label: string, override: NumericOverride): string {
  switch (override.type) {
    case "add":
      return `${label} +${override.value}`;
    case "scale":
      return `${label} ×${override.value}`;
    case "set":
      return `${label} = ${override.value}`;
  }
}

// A localized pattern's {tokens} filled, for callers that pass only a
// localize function.
const fill = (pattern: string, data: Record<string, string>): string => pattern.replace(/\{(\w+)\}/g, (token, key: string) => data[key] ?? token);

// One active override: a stable key (withoutOverride takes it back) and
// its short, readable line.
export type OverrideEntry = { key: string; text: string };

// Every override set, in editor order. Labels are localized through the
// given function.
export function overrideEntries(overrides: AttackOverrides | null | undefined, localize: (key: string) => string): OverrideEntry[] {
  if (!overrides) return [];
  const lines: OverrideEntry[] = [];
  for (const { id, label } of NUMERIC_OVERRIDE_TARGETS) {
    const override = getNumeric(overrides, id);
    if (override) lines.push({ key: id, text: numericSummary(localize(label), override) });
  }
  if (overrides.dice?.die) lines.push({ key: "die", text: `${localize("DOS100.overrides.target.die")} = ${localize(DAMAGE_DICE[overrides.dice.die])}` });
  if (overrides.damageTypes?.length) {
    lines.push({ key: "damageTypes", text: `${localize("DOS100.overrides.target.damageTypes")} = ${overrides.damageTypes.map((t) => DAMAGE_TYPE_TAGS[t]).join(" ")}` });
  }
  for (const [id, override] of Object.entries(overrides.specialRules ?? {}) as [SpecialRuleId, SpecialRuleOverride][]) {
    lines.push({ key: `rule:${id}`, text: authoredSpecialRuleText((key, data) => fill(localize(key), data), localize(SPECIAL_RULES[id]?.name ?? id), override) });
  }
  for (const effect of overrides.effects ?? []) lines.push({ key: `effect:${effect.id}`, text: fill(localize("DOS100.overrides.delivers"), { name: effect.effect.name }) });
  return lines;
}

// The entries as text alone, for pills and summaries.
export function summarizeOverrides(overrides: AttackOverrides | null | undefined, localize: (key: string) => string): string[] {
  return overrideEntries(overrides, localize).map((entry) => entry.text);
}

// The overrides without the one an entry's key names.
export function withoutOverride(overrides: AttackOverrides, key: string): AttackOverrides {
  const numeric = Object.fromEntries(numericOverrideRows(overrides, "attack").filter((row) => row.id !== key).map((row) => [row.id, { operation: row.operation, value: row.value }]));
  return overridesFromEditor(
    {
      numeric,
      die: key === "die" ? null : overrides.dice?.die,
      damageTypes: key === "damageTypes" ? null : overrides.damageTypes,
      specialRules: Object.fromEntries(Object.entries(overrides.specialRules ?? {}).filter(([id]) => `rule:${id}` !== key)),
      effects: (overrides.effects ?? []).filter((effect) => `effect:${effect.id}` !== key),
    },
    "attack",
  );
}
