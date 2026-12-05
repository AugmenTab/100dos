import { type ActionItemData, actionItemFields, migrateActionItemSource } from "./abstract-item.js";
import { type Breakpoints, breakpointsField } from "./breakpoints.js";
import {
  type ContainerCapacity,
  type ContainerWeightBehavior,
  DEFAULT_WEIGHT_BEHAVIOR,
  weightBehaviorErrors,
} from "./container-properties.js";
import { type PhysicalItemData, derivePhysical, gameLocalize, migratePhysicalSource, physicalItemFields } from "./physical-item.js";

export * from "./container-properties.js";

// An individually identifiable physical object that holds other physical
// Items of its own collection. It has no quantity: two identical backpacks
// are two Containers, each with its own contents. Its authored Weight,
// Price and Carrying Units describe the empty Container; what it holds is
// resolved from its siblings (see containment.ts), never stored here.
export type ContainerData = ActionItemData & PhysicalItemData & {
  nickname: string;
  breakpoints: Breakpoints;
  capacity: ContainerCapacity;
  weightBehavior: ContainerWeightBehavior;
};

function capacityField(): foundry.data.fields.SchemaField {
  const { NumberField, SchemaField } = foundry.data.fields;
  const limit = () => new NumberField({ required: true, nullable: true, initial: null, min: 0 });
  return new SchemaField({ weight: limit(), carryingUnits: limit() });
}

export function weightBehaviorField(): foundry.data.fields.ObjectField {
  const { ObjectField } = foundry.data.fields;
  return new ObjectField({
    required: true,
    initial: () => ({ ...DEFAULT_WEIGHT_BEHAVIOR }),
    validate: (value: unknown) => {
      const errors = weightBehaviorErrors(value);
      if (errors.length > 0) throw new Error(errors.join("; "));
    },
  });
}

export class ContainerDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const { StringField } = foundry.data.fields;
    return {
      ...actionItemFields(),
      ...physicalItemFields(),
      nickname: new StringField({ required: true, initial: "" }),
      breakpoints: breakpointsField(),
      capacity: capacityField(),
      weightBehavior: weightBehaviorField(),
    };
  }

  static override migrateData(source: Record<string, unknown>, options?: { partial?: boolean }): Record<string, unknown> {
    return super.migrateData(migratePhysicalSource(migrateActionItemSource(source)), options);
  }

  // Only the Container's own, intrinsic Weight and Price: what it holds is
  // a collection-level calculation (see containment.ts), so it never
  // depends on the order Foundry prepares sibling Items in.
  override prepareDerivedData(): void {
    derivePhysical(this as unknown as ContainerData, 1, gameLocalize);
  }
}
