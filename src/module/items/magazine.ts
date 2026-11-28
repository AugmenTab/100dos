import { type BaseItemData, baseItemFields } from "./abstract-item.js";
import { attackOverridesField } from "./ammunition.js";
import { type Caliber } from "./caliber.js";
import { type AttackOverrides, type NumericOverride, numericOverrideErrors } from "./overrides.js";
import { type PhysicalItemData, derivePhysical, gameLocalize, migratePhysicalSource, physicalItemFields } from "./physical-item.js";
import { type AmmunitionStorage, contentsTotals, emptyStorage, storageErrors, storageJointErrors } from "./storage.js";
import type { AssembledPrice } from "./price.js";
import type { AssembledWeight } from "./weight.js";

import type { MagazineFamilyId } from "./magazine-family.js";

export { normalizeFamily, type MagazineFamilyId } from "./magazine-family.js";

export type MagazineData = BaseItemData & Omit<PhysicalItemData, "weight" | "price"> & {
  weight: AssembledWeight;
  price: AssembledPrice;
  nickname: string;
  family: MagazineFamilyId;
  caliber: Caliber;
  capacity: number;
  storage: AmmunitionStorage;
  reloadTimeOverride: NumericOverride | null;
  attackOverrides: AttackOverrides;
};

export function storageField(): foundry.data.fields.ObjectField {
  const { ObjectField } = foundry.data.fields;
  return new ObjectField({
    required: true,
    initial: () => emptyStorage("magazine"),
    validate: (value: unknown) => {
      const errors = storageErrors(value);
      if (errors.length > 0) throw new Error(errors.join("; "));
    },
  });
}

export function nullableNumericOverrideField(path: string): foundry.data.fields.ObjectField {
  const { ObjectField } = foundry.data.fields;
  return new ObjectField({
    required: true,
    nullable: true,
    initial: null,
    validate: (value: unknown) => {
      if (value === null) return;
      const errors = numericOverrideErrors(value, path);
      if (errors.length > 0) throw new Error(errors.join("; "));
    },
  });
}

// Joint validation for a Magazine's source: capacity and Caliber against
// what it stores.
export function magazineJointErrors(system: Pick<MagazineData, "storage" | "capacity" | "caliber">): string[] {
  if (!system.storage || storageErrors(system.storage).length > 0) return [];
  return storageJointErrors(system.storage, system.capacity, system.caliber);
}

export class MagazineDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const { NumberField, StringField } = foundry.data.fields;
    return {
      ...baseItemFields(),
      ...physicalItemFields({ assembled: true }),
      nickname: new StringField({ required: true, initial: "" }),
      family: new StringField({ required: true, initial: "" }),
      caliber: new StringField({ required: true, initial: "" }),
      capacity: new NumberField({ required: true, initial: 1, integer: true, min: 1 }),
      storage: storageField(),
      reloadTimeOverride: nullableNumericOverrideField("reloadTimeOverride"),
      attackOverrides: attackOverridesField(),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    return super.migrateData(migratePhysicalSource(source));
  }

  override prepareDerivedData(): void {
    const system = this as unknown as MagazineData;
    derivePhysical(system, 1, gameLocalize);
    // Informational: the Magazine with its contents. Its contents are
    // owned through it and appear nowhere else, so this is still each
    // object counted once.
    const contents = contentsTotals(system.storage);
    system.weight.assembled = system.weight.actual.each + contents.weight;
    system.price.assembled = system.price.value + contents.price;
  }
}
