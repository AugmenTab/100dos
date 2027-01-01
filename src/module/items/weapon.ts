import { type ActionItemData, actionItemFields, migrateActionItemSource } from "./abstract-item.js";
import { type Breakpoints, breakpointsField } from "./breakpoints.js";
import { type PhysicalItemData, derivePhysical, gameLocalize, migratePhysicalSource, physicalItemFields } from "./physical-item.js";
import { stackingField } from "./gear.js";
import { type GearStacking, gearQuantity } from "./gear-stacking.js";
import type { AssembledPrice } from "./price.js";
import { weaponAssembled } from "./assembled.js";
import type { MagazineData } from "./magazine.js";
import type { WeaponRange } from "./action.js";
import { DEFAULT_WEAPON_CLASSIFICATION, type WeaponClassification, weaponClassificationErrors } from "./weapon-classification.js";
import { type WeaponAmmunition, installedMagazineId, weaponAmmunitionErrors } from "./weapon-ammunition.js";
import type { AssembledWeight } from "./weight.js";
import { type ReloadTime, migrateReloadTime, reloadTimeErrors } from "./reload-time.js";
import { type WeaponRails, type WieldingType } from "./wielding.js";
import { identitiesField } from "../identity.js";

export type { WeaponRange };

export type { ReloadTime } from "./reload-time.js";

// The physical object and the properties its Actions share. Its attacks
// are its Actions.
export type WeaponData = ActionItemData & Omit<PhysicalItemData, "weight" | "price"> & {
  weight: AssembledWeight;
  price: AssembledPrice;
  nickname: string;
  // One Weapon, or a stack of interchangeable ones (thrown knives,
  // grenades), as Gear; only a Weapon that takes no ammunition can stack.
  stacking: GearStacking;
  classification: WeaponClassification;
  wielding: WieldingType;
  breakpoints: Breakpoints;
  vehicleWeaponPoints: number | null;
  rails: WeaponRails | null;
  range: WeaponRange;
  ammunition: WeaponAmmunition;
  reloadTime: ReloadTime | null;
  // Attack-relevant substances and properties (attack-identity.ts): what
  // the Weapon's melee and thrown attacks are made of, not every part of
  // the object.
  materials: string[];
  attackProperties: string[];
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
      stacking: stackingField(),
      materials: identitiesField(),
      attackProperties: identitiesField(),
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
        // Not `required`: Foundry turns a required blank-allowed string's
        // null initial into "", which reads as "has Reach" on every new
        // Weapon. Absent or null both mean no Reach.
        reach: new StringField({ required: false, nullable: true, initial: null }),
      }),
      ammunition: new ObjectField({
        required: true,
        initial: () => ({ type: "none" }),
        validate: (value: unknown) => {
          const errors = weaponAmmunitionErrors(value);
          if (errors.length > 0) throw new Error(errors.join("; "));
        },
      }),
      reloadTime: new ObjectField({
        required: true,
        nullable: true,
        initial: null,
        validate: (value: unknown) => {
          const errors = reloadTimeErrors(value);
          if (errors.length > 0) throw new Error(errors.join("; "));
        },
      }),
    };
  }

  static override migrateData(source: Record<string, unknown>, options?: { partial?: boolean }): Record<string, unknown> {
    // Only whole stored data can be in the old shape: an update diff's
    // `{ base }` is a partial write, which validation must judge as is.
    if (!options?.partial && "reloadTime" in source) source["reloadTime"] = migrateReloadTime(source["reloadTime"]);
    return super.migrateData(migratePhysicalSource(migrateActionItemSource(source)), options);
  }

  override prepareDerivedData(): void {
    const system = this as unknown as WeaponData;
    derivePhysical(system, gearQuantity(system.stacking), gameLocalize);
    // Informational assembled figures: one Weapon with its installed
    // Magazine and that Magazine's contents. Read from the Magazine's own
    // authored data so preparation order doesn't matter. Every object is
    // still counted once, by its own Item, for inventory.
    const magazineId = installedMagazineId(system.ammunition);
    const magazine = magazineId ? this.parent?.parent?.items.get(magazineId) : undefined;
    const assembled = weaponAssembled(system, magazine?.type === "magazine" ? (magazine.system as MagazineData) : null);
    system.weight.assembled = assembled.weight;
    system.price.assembled = assembled.price;
  }
}
