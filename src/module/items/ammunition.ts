import { type BaseItemData, baseItemFields } from "./abstract-item.js";
import { type Caliber } from "./caliber.js";
import { type AttackOverrides, attackOverridesErrors } from "./overrides.js";
import { identitiesField } from "../identity.js";
import { type PhysicalItemData, derivePhysical, gameLocalize, migratePhysicalSource, physicalItemFields, quantityField } from "./physical-item.js";

// The authored definition of an Ammunition, separate from inventory state
// (quantity, carried, equipped). It is what Magazine snapshots preserve,
// what equivalent stacks are matched on, and what future ammunition
// modifications will layer onto rather than overwrite.
export type AmmunitionDefinition = {
  caliber: Caliber;
  abbreviation: string;
  attackOverrides: AttackOverrides;
  // What a round fired from it is made of and its Attack Properties
  // (attack-identity.ts): sets, compared as such.
  materials: string[];
  attackProperties: string[];
};

export type AmmunitionData = BaseItemData & PhysicalItemData & AmmunitionDefinition & {
  quantity: number;
};

export function attackOverridesField(): foundry.data.fields.ObjectField {
  const { ObjectField } = foundry.data.fields;
  return new ObjectField({
    required: true,
    initial: {},
    validate: (value: unknown) => {
      const errors = attackOverridesErrors(value, "attackOverrides");
      if (errors.length > 0) throw new Error(errors.join("; "));
    },
  });
}

export class AmmunitionDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const { StringField } = foundry.data.fields;
    return {
      ...baseItemFields(),
      ...physicalItemFields(),
      quantity: quantityField(),
      caliber: new StringField({ required: true, initial: "" }),
      abbreviation: new StringField({ required: true, initial: "" }),
      attackOverrides: attackOverridesField(),
      materials: identitiesField(),
      attackProperties: identitiesField(),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    return super.migrateData(migratePhysicalSource(source));
  }

  override prepareDerivedData(): void {
    const system = this as unknown as AmmunitionData;
    derivePhysical(system, system.quantity, gameLocalize);
  }
}
