// Armor's own vocabulary: power and weight classification and the
// donning/disrobing duration. Pure (no Foundry), so sheet contexts and the
// browser tier can use it; the schema is in armor.ts.

// ── Power classification ─────────────────────────────────────────────────

// Mandatory. It sets what an equipped suit weighs toward carrying: its
// felt weight is its actual weight times this factor (see
// docs/architecture.md, "Armor"). Unequipped, every suit weighs what it
// weighs, and actual weight is never reduced.
export type ArmorPowerType = "standard" | "semiPowered" | "powered";

export const ARMOR_POWER_TYPES: Record<ArmorPowerType, string> = {
  standard: "DOS100.armor.powerType.standard",
  semiPowered: "DOS100.armor.powerType.semiPowered",
  powered: "DOS100.armor.powerType.powered",
};

export const ARMOR_EQUIPPED_FELT_FACTORS: Record<ArmorPowerType, number> = {
  standard: 0.25,
  semiPowered: 0,
  powered: 0,
};

// ── Weight classification ────────────────────────────────────────────────

// Optional, authored, and independent of power classification and of the
// numerical Weight. An input to future Armor Training and penalties.
export type ArmorWeightClass = "light" | "medium" | "heavy";

export const ARMOR_WEIGHT_CLASSES: Record<ArmorWeightClass, string> = {
  light: "DOS100.armor.weightClass.light",
  medium: "DOS100.armor.weightClass.medium",
  heavy: "DOS100.armor.weightClass.heavy",
};

// ── Donning and disrobing ────────────────────────────────────────────────

// The units a Don or Doff duration may be in. Armor's own: no shared
// time-unit enumeration is filtered down to these.
export type ArmorEquipTimeUnit = "halfAction" | "round" | "second" | "minute" | "hour";

export const ARMOR_EQUIP_TIME_UNITS: Record<ArmorEquipTimeUnit, string> = {
  halfAction: "DOS100.armor.equipTime.units.halfAction",
  round: "DOS100.armor.equipTime.units.round",
  second: "DOS100.armor.equipTime.units.second",
  minute: "DOS100.armor.equipTime.units.minute",
  hour: "DOS100.armor.equipTime.units.hour",
};

export type ArmorEquipTime = {
  value: number;
  unit: ArmorEquipTimeUnit;
};

export function isArmorPowerType(value: unknown): value is ArmorPowerType {
  return typeof value === "string" && Object.hasOwn(ARMOR_POWER_TYPES, value);
}

export function isArmorWeightClass(value: unknown): value is ArmorWeightClass {
  return typeof value === "string" && Object.hasOwn(ARMOR_WEIGHT_CLASSES, value);
}

export function isArmorEquipTimeUnit(value: unknown): value is ArmorEquipTimeUnit {
  return typeof value === "string" && Object.hasOwn(ARMOR_EQUIP_TIME_UNITS, value);
}
