import { type Actions, actionsField, migrateActionsSource } from "./action.js";
import { type PhysicalItemData, derivePhysical, gameLocalize, migratePhysicalSource, physicalItemFields, quantityField } from "./physical-item.js";

const { StringField } = foundry.data.fields;

// TODO: incomplete — only "armor" exists so far; more body slots to come.
export type BodySlot = "armor";

// Armor's own design is a later phase; it carries only the shared physical
// structures, its existing quantity, and Actions.
export type ArmorData = PhysicalItemData & {
  quantity: number;
  slot: BodySlot | null;
  actions: Actions;
};

export class ArmorDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    return {
      ...physicalItemFields(),
      quantity: quantityField(),
      slot: new StringField({ required: true, nullable: true, initial: null, choices: ["armor"] }),
      actions: actionsField(),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    migrateActionsSource(source["actions"]);
    return super.migrateData(migratePhysicalSource(source));
  }

  override prepareDerivedData(): void {
    const system = this as unknown as ArmorData;
    derivePhysical(system, system.quantity, gameLocalize);
  }
}
