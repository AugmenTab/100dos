import { type ActionItemData, actionItemFields, migrateActionItemSource } from "./abstract-item.js";
import type { QuantityActionsPoolUses } from "./action.js";
import { type Breakpoints, breakpointsField } from "./breakpoints.js";
import { type GearStacking, gearQuantity, gearStackingErrors } from "./gear-stacking.js";
import { type PhysicalItemData, derivePhysical, gameLocalize, migratePhysicalSource, physicalItemFields } from "./physical-item.js";

export * from "./gear-stacking.js";

// General-purpose physical possessions: the shared Action-bearing and
// physical structures, an identity (an individual object or a homogeneous
// stack; see GearStacking), and Breakpoints. For a stack, Breakpoints are
// the condition of each equivalent member, never a sum. Only Gear's shared
// uses pool may be Single, consuming its own quantity.
export type GearData = ActionItemData<QuantityActionsPoolUses> & PhysicalItemData & {
  stacking: GearStacking;
  breakpoints: Breakpoints;
};

// The identity field Gear and Weapons share: an individual object unless
// authored otherwise, as every Item stored before it had the field is.
export function stackingField(): foundry.data.fields.ObjectField {
  return new foundry.data.fields.ObjectField({
    required: true,
    initial: (): GearStacking => ({ type: "individual" }),
    validate: (value: unknown) => {
      const errors = gearStackingErrors(value);
      if (errors.length > 0) throw new Error(errors.join("; "));
    },
  });
}

export class GearDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    return {
      ...actionItemFields({ quantityUses: true }),
      ...physicalItemFields(),
      stacking: stackingField(),
      breakpoints: breakpointsField(),
    };
  }

  // Only the shared Action and physical source updates every Action-bearing
  // physical type applies. Pre-alpha Gear is not migrated: the placeholder's
  // top-level `quantity` is not in the schema, so it is dropped.
  static override migrateData(source: Record<string, unknown>, options?: { partial?: boolean }): Record<string, unknown> {
    return super.migrateData(migratePhysicalSource(migrateActionItemSource(source)), options);
  }

  // Weight and Price are authored per unit; an individual object counts as
  // one, an exhausted stack as none.
  override prepareDerivedData(): void {
    const system = this as unknown as GearData;
    derivePhysical(system, gearQuantity(system.stacking), gameLocalize);
  }
}
