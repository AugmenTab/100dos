import { type Actions, actionsField, migrateActionsSource } from "./action.js";
import { type PhysicalItemData, derivePhysical, gameLocalize, migratePhysicalSource, physicalItemFields, quantityField } from "./physical-item.js";

// Gear's own design is a later phase; it carries only the shared physical
// structures, its existing quantity, and Actions.
export type GearData = PhysicalItemData & {
  quantity: number;
  actions: Actions;
};

export class GearDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    return {
      ...physicalItemFields(),
      quantity: quantityField(),
      actions: actionsField(),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    migrateActionsSource(source["actions"]);
    return super.migrateData(migratePhysicalSource(source));
  }

  override prepareDerivedData(): void {
    const system = this as unknown as GearData;
    derivePhysical(system, system.quantity, gameLocalize);
  }
}
