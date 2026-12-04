import { type ActionItemData, actionItemFields, migrateActionItemSource } from "./abstract-item.js";
import { type ArmorProtections, armorProtectionsField } from "./armor-protection.js";
import {
  ARMOR_EQUIPPED_FELT_FACTORS,
  ARMOR_EQUIP_TIME_UNITS,
  ARMOR_POWER_TYPES,
  ARMOR_WEIGHT_CLASSES,
  type ArmorEquipTime,
  type ArmorPowerType,
  type ArmorWeightClass,
} from "./armor-properties.js";
import {
  type PhysicalItemData,
  derivePhysical,
  gameFormat,
  gameLocalize,
  migratePhysicalSource,
  physicalItemFields,
} from "./physical-item.js";
import type { EquippedFeltWeight } from "./weight.js";

export type { ArmorProtection, ArmorProtections } from "./armor-protection.js";
export * from "./armor-properties.js";

function equipTimeField(): foundry.data.fields.SchemaField {
  const { NumberField, SchemaField, StringField } = foundry.data.fields;
  return new SchemaField({
    value: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0 }),
    unit: new StringField({ required: true, blank: false, initial: "halfAction", choices: Object.keys(ARMOR_EQUIP_TIME_UNITS) }),
  });
}

// ── Armor ────────────────────────────────────────────────────────────────

// An individually owned physical object: no quantity. Two identical suits
// are two Items, each with its own condition and modifications to come.
export type ArmorData = ActionItemData & PhysicalItemData & {
  nickname: string;
  powerType: ArmorPowerType;
  weightClass: ArmorWeightClass | null;
  protection: ArmorProtections;
  weaponHardpoints: number;
  don: ArmorEquipTime;
  doff: ArmorEquipTime;
};

export class ArmorDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const { NumberField, StringField } = foundry.data.fields;
    return {
      ...actionItemFields(),
      ...physicalItemFields(),
      nickname: new StringField({ required: true, initial: "" }),
      powerType: new StringField({ required: true, blank: false, nullable: false, initial: "standard", choices: Object.keys(ARMOR_POWER_TYPES) }),
      weightClass: new StringField({ required: true, blank: false, nullable: true, initial: null, choices: Object.keys(ARMOR_WEIGHT_CLASSES) }),
      protection: armorProtectionsField(),
      weaponHardpoints: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0 }),
      don: equipTimeField(),
      doff: equipTimeField(),
    };
  }

  // The Phase 01/02 `quantity` and placeholder `slot` are simply not in the
  // schema, so they are dropped. A stack's count is kept first, by
  // Dos100Item.migrateData, as the legacyQuantity flag (see
  // legacy-armor.ts): it is never silently collapsed.
  static override migrateData(source: Record<string, unknown>, options?: { partial?: boolean }): Record<string, unknown> {
    return super.migrateData(migratePhysicalSource(migrateActionItemSource(source)), options);
  }

  // Felt weight is derived from actual weight and the power classification,
  // never authored: worn, a suit burdens its wearer by a fraction of what
  // it weighs.
  override prepareDerivedData(): void {
    const system = this as unknown as ArmorData;
    derivePhysical(system, 1, gameLocalize, armorEquippedFelt(system.powerType));
  }
}

export function armorEquippedFelt(powerType: ArmorPowerType): EquippedFeltWeight {
  const factor = ARMOR_EQUIPPED_FELT_FACTORS[powerType] ?? 1;
  return {
    factor,
    label: gameFormat("DOS100.armor.feltWeight.equipped", { powerType: gameLocalize(ARMOR_POWER_TYPES[powerType] ?? powerType), factor: String(factor) }),
  };
}
