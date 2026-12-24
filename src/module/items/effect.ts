import { type ActionItemData, actionItemFields, activeField, migrateActionItemSource } from "./abstract-item.js";
import { identitiesField } from "../identity.js";
import { type StatusId, isStatusId } from "../status.js";
import { DURATION_EVENTS, DURATION_KINDS, DURATION_UNITS, type EffectDuration, type EffectLocation } from "./effect-duration.js";

export * from "./effect-duration.js";

const { BooleanField, NumberField, SchemaField, StringField, ArrayField } = foundry.data.fields;

export type StackingRule = "replace" | "extend";

export type EffectMedical = {
  // Designates the Effect an injury or medical effect (the Medical tab).
  enabled: boolean;
  // An Immediate Concern: listed with the urgent controls while active.
  urgent: boolean;
  // How it is treated or ends, as written.
  treatment: string;
  location: EffectLocation;
};

export type EffectData = ActionItemData & {
  active: boolean;
  duration: EffectDuration;
  stackingRule: StackingRule;
  // Whether the Effect itself is removed from the Actor once it ends (a
  // Temporary Effect), rather than retained as inactive data. Every
  // delivered Effect is; it goes when its recorded time reaches 0
  // (effectEnded). Nothing counts down by itself in the alpha.
  deleteOnExpire: boolean;
  // The mechanical conditions this Effect is (identity.ts): "Viper Venom"
  // and "Toxic Dart" can both be Poison. Separate from its name, Status
  // presentation, provenance and duration; a Status id ("bleedingOut") is
  // a valid identity. Read by Defenses that answer conditions.
  conditions: string[];
  // The registered Statuses this Effect grants while it is effectively
  // active (status-grants.ts). Separate from `conditions`: nothing turns
  // one into the other, and nothing is inferred from names.
  statuses: StatusId[];
  medical: EffectMedical;
};

export const STACKING_RULES: Record<StackingRule, string> = {
  replace: "DOS100.effect.stackingRule.replace",
  extend: "DOS100.effect.stackingRule.extend",
};

// The registered Statuses an Effect grants, in their own order, each once.
// Anything stored that isn't a registered Status (content from a later
// build, a hand edit) is ignored rather than invalidating the Item.
export function grantedStatuses(data: { statuses?: readonly unknown[] }): StatusId[] {
  return [...new Set((data.statuses ?? []).filter(isStatusId))];
}

export function isMedicalEffect(data: { medical?: { enabled?: boolean } }): boolean {
  return data.medical?.enabled === true;
}

export class EffectDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const count = () => new NumberField({ required: true, nullable: true, initial: null, integer: true, min: 0 });
    return {
      ...actionItemFields(),
      // An Effect starts inactive, unlike other abstract Items.
      active: activeField(false),
      duration: new SchemaField({
        kind: new StringField({ required: true, initial: "counted", choices: Object.keys(DURATION_KINDS) }),
        formula: new StringField({ required: true, initial: "" }),
        value: count(),
        unit: new StringField({ required: true, initial: "round", choices: Object.keys(DURATION_UNITS) }),
        expiration: new StringField({
          required: true,
          nullable: true,
          initial: null,
          choices: ["startOfTurn", "endOfTurn"],
        }),
        event: new StringField({ required: true, nullable: true, initial: null, choices: Object.keys(DURATION_EVENTS) }),
        remaining: count(),
      }),
      stackingRule: new StringField({ required: true, initial: "replace" }),
      deleteOnExpire: new BooleanField({ required: true, initial: false }),
      conditions: identitiesField(),
      // Kept as stored; grantedStatuses reads the registered ones.
      statuses: new ArrayField(new StringField({ required: true, blank: false }), { required: true, initial: [] }),
      medical: new SchemaField({
        enabled: new BooleanField({ required: true, initial: false }),
        urgent: new BooleanField({ required: true, initial: false }),
        treatment: new StringField({ required: true, initial: "" }),
        location: new SchemaField({
          scope: new StringField({ required: true, initial: "none", choices: ["none", "wholeBody", "location"] }),
          sourceItemId: new StringField({ required: true, nullable: true, initial: null }),
          locationId: new StringField({ required: true, nullable: true, initial: null }),
        }),
      }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    return super.migrateData(migrateActionItemSource(source));
  }
}
