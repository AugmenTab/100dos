import { type ActionItemData, actionItemFields, migrateActionItemSource } from "./abstract-item.js";
import { type Breakpoints, breakpointsField } from "./breakpoints.js";
import { type PhysicalItemData, derivePhysical, gameLocalize, migratePhysicalSource, physicalItemFields } from "./physical-item.js";
import type { AssembledPrice } from "./price.js";
import { contentsTotals, type AmmunitionStorage } from "./storage.js";
import type { WeaponRange } from "./action.js";
import { DEFAULT_WEAPON_CLASSIFICATION, type WeaponClassification, weaponClassificationErrors } from "./weapon-classification.js";
import { type WeaponAmmunition, installedMagazineId, weaponAmmunitionErrors } from "./weapon-ammunition.js";
import type { AssembledWeight } from "./weight.js";
import { type WeaponRails, type WieldingType } from "./wielding.js";

export type { WeaponRange };

// The authored base reload time, in Half Actions, as a formula.
export type ReloadTime = {
  base: string;
};

// The physical object and the properties its Actions share. Its attacks
// are its Actions.
export type WeaponData = ActionItemData & Omit<PhysicalItemData, "weight" | "price"> & {
  weight: AssembledWeight;
  price: AssembledPrice;
  nickname: string;
  classification: WeaponClassification;
  wielding: WieldingType;
  breakpoints: Breakpoints;
  vehicleWeaponPoints: number | null;
  rails: WeaponRails | null;
  range: WeaponRange;
  ammunition: WeaponAmmunition;
  reloadTime: ReloadTime | null;
};

function railsField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  const slots = () => new NumberField({ required: true, initial: 0, integer: true, min: 0 });
  return new SchemaField(
    { upper: slots(), lower: slots(), left: slots(), right: slots() },
    { required: true, nullable: true, initial: null },
  );
}

export class WeaponDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const { NumberField, ObjectField, SchemaField, StringField } = foundry.data.fields;
    return {
      ...actionItemFields({ weaponRange: true }),
      ...physicalItemFields({ assembled: true }),
      nickname: new StringField({ required: true, initial: "" }),
      classification: new ObjectField({
        required: true,
        initial: () => ({ ...DEFAULT_WEAPON_CLASSIFICATION }),
        validate: (value: unknown) => {
          const errors = weaponClassificationErrors(value, "classification");
          if (errors.length > 0) throw new Error(errors.join("; "));
        },
      }),
      wielding: new StringField({ required: true, initial: "oneHanded", choices: ["dualWield", "oneHanded", "twoHanded", "heavy"] }),
      breakpoints: breakpointsField(),
      vehicleWeaponPoints: new NumberField({ required: true, nullable: true, initial: null, integer: true, min: 0 }),
      rails: railsField(),
      range: new SchemaField({
        optimal: new SchemaField(
          {
            min: new StringField({ required: true, initial: "" }),
            max: new StringField({ required: true, initial: "" }),
          },
          { required: true, nullable: true, initial: null },
        ),
        reach: new StringField({ required: true, nullable: true, initial: null }),
      }),
      ammunition: new ObjectField({
        required: true,
        initial: () => ({ type: "none" }),
        validate: (value: unknown) => {
          const errors = weaponAmmunitionErrors(value);
          if (errors.length > 0) throw new Error(errors.join("; "));
        },
      }),
      reloadTime: new SchemaField(
        { base: new StringField({ required: true, initial: "" }) },
        { required: true, nullable: true, initial: null },
      ),
    };
  }

  static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
    return super.migrateData(migratePhysicalSource(migrateActionItemSource(source)));
  }

  override prepareDerivedData(): void {
    const system = this as unknown as WeaponData;
    derivePhysical(system, 1, gameLocalize);
    // Informational assembled figures: the Weapon with its installed
    // Magazine and that Magazine's contents. Read from the Magazine's own
    // authored data so preparation order doesn't matter. Every object is
    // still counted once, by its own Item, for inventory.
    system.weight.assembled = system.weight.actual.each;
    system.price.assembled = system.price.value;
    const magazineId = installedMagazineId(system.ammunition);
    const magazine = magazineId ? this.parent?.parent?.items.get(magazineId) : undefined;
    if (magazine?.type === "magazine") {
      const data = magazine.system as { weight: { actual: { base: number } }; price: { base: number }; storage: AmmunitionStorage };
      const contents = contentsTotals(data.storage);
      system.weight.assembled += data.weight.actual.base + contents.weight;
      system.price.assembled += data.price.base + contents.price;
    }
  }
}
