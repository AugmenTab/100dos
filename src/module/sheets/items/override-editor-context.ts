import { DAMAGE_DICE, DAMAGE_TYPES, type DamageDie, type DamageType } from "../../items/damage.js";
import {
  type AttackOverrides,
  NUMERIC_OVERRIDE_TYPES,
  type OverrideScope,
  type OverrideTakes,
  TAKES_ALL,
  numericOverrideRows,
  summarizeOverrides,
} from "../../items/overrides.js";

type Option = { value: string; labelKey: string; selected: boolean };

export type OverrideEditorContext = {
  scope: OverrideScope;
  // Whether the damage die and types are offered.
  damage: boolean;
  numeric: { id: string; labelKey: string; operations: Option[]; value: string; valueEnabled: boolean }[];
  dieOptions: Option[];
  damageTypes: { value: DamageType; labelKey: string; checked: boolean }[];
  specialRulesSummary: string[];
};

// Render context for the Override editor: only the targets the scope
// allows and the Attack, when known, takes, each offering only its valid operations. Labels are keys, except
// the Special Rules summary, which is already readable text.
export function overrideEditorContext(
  overrides: AttackOverrides,
  scope: OverrideScope,
  localize: (key: string) => string,
  takes: OverrideTakes = TAKES_ALL,
): OverrideEditorContext {
  const inherit = (selected: boolean): Option => ({ value: "", labelKey: "DOS100.overrides.operation.inherit", selected });
  return {
    scope,
    damage: takes.damage,
    numeric: numericOverrideRows(overrides, scope, takes).map((row) => ({
      id: row.id,
      labelKey: row.label,
      operations: [
        inherit(row.operation === "inherit"),
        ...(Object.keys(NUMERIC_OVERRIDE_TYPES) as (keyof typeof NUMERIC_OVERRIDE_TYPES)[]).map((value) => ({
          value,
          labelKey: NUMERIC_OVERRIDE_TYPES[value],
          selected: value === row.operation,
        })),
      ],
      value: row.value,
      valueEnabled: row.operation !== "inherit",
    })),
    dieOptions: [
      inherit(overrides.dice?.die === undefined),
      ...(Object.keys(DAMAGE_DICE) as DamageDie[]).map((value) => ({ value, labelKey: DAMAGE_DICE[value], selected: value === overrides.dice?.die })),
    ],
    damageTypes: (Object.keys(DAMAGE_TYPES) as DamageType[]).map((value) => ({
      value,
      labelKey: DAMAGE_TYPES[value],
      checked: overrides.damageTypes?.includes(value) ?? false,
    })),
    specialRulesSummary: summarizeOverrides({ specialRules: overrides.specialRules }, localize),
  };
}
