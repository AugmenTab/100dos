import { type ActionItemData, actionItemFields, activeField, migrateActionItemSource } from "./abstract-item.js";

const { NumberField, StringField } = foundry.data.fields;

export type AbilityData = ActionItemData & {
  active: boolean;
  showInCombatTab: boolean;
  xpCost: number;
  prerequisites: string;
  summary: string;
};

export class AbilityDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const { BooleanField } = foundry.data.fields;
    return {
      ...actionItemFields(),
      active: activeField(true),
      showInCombatTab: new BooleanField({ required: true, initial: false }),
      xpCost: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
      prerequisites: new StringField({ required: true, initial: "" }),
      summary: new StringField({ required: true, initial: "" }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    return super.migrateData(migrateActionItemSource(source));
  }
}
