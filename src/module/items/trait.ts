import { type ActionItemData, actionItemFields, activeField, migrateActionItemSource } from "./abstract-item.js";

export type TraitData = ActionItemData & {
  active: boolean;
  showInCombatTab: boolean;
};

export class TraitDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const { BooleanField } = foundry.data.fields;
    return {
      ...actionItemFields(),
      active: activeField(true),
      showInCombatTab: new BooleanField({ required: true, initial: false }),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    return super.migrateData(migrateActionItemSource(source));
  }
}
