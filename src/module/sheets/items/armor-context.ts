import { ARMOR_RATING_DAMAGE_TYPES, isUniformArmorRating, universalArmorRating } from "../../armor-rating.js";
import { type BodyLocationType, type LocationPlacement } from "../../body-location.js";
import type { ArmorData } from "../../items/armor.js";
import {
  ARMOR_EQUIP_TIME_UNITS,
  ARMOR_POWER_TYPES,
  ARMOR_WEIGHT_CLASSES,
  type ArmorEquipTime,
  type ArmorEquipTimeUnit,
  type ArmorPowerType,
  type ArmorWeightClass,
} from "../../items/armor-properties.js";
import { type ArmorProtection, orderedArmorProtections, totalPermutationHardpoints } from "../../items/armor-protection.js";

type Option<T> = { value: T; labelKey: string; selected: boolean };

// The authored Armor-specific fields the Details and Protection tabs read.
export type ArmorSystem = Pick<ArmorData, "powerType" | "weightClass" | "protection" | "weaponHardpoints" | "don" | "doff">;

export type ArmorEquipTimeContext = {
  id: "don" | "doff";
  labelKey: string;
  value: number;
  unitOptions: Option<ArmorEquipTimeUnit>[];
};

export type ArmorProtectionRow = {
  key: string;
  label: string;
  typeKey: string;
  placementKey: string;
  order: number;
  piercing: number;
  slashing: number;
  bludgeoning: number;
  universal: number;
  permutationHardpoints: number;
};

export type ArmorContext = {
  powerTypeOptions: Option<ArmorPowerType>[];
  // The first option is "Unspecified" (null), selected when unset.
  weightClassOptions: Option<ArmorWeightClass | "">[];
  equipTimes: ArmorEquipTimeContext[];
  protection: {
    rows: ArmorProtectionRow[];
    totalPermutationHardpoints: number;
    empty: boolean;
  };
  // Set on an Armor Item that was a legacy stack still to be resolved.
  legacyQuantity: { quantity: number; canSplit: boolean } | null;
};

function options<T extends string>(labels: Record<T, string>, selected: T | null): Option<T>[] {
  return (Object.keys(labels) as T[]).map((value) => ({ value, labelKey: labels[value], selected: value === selected }));
}

function equipTime(id: "don" | "doff", time: ArmorEquipTime): ArmorEquipTimeContext {
  return {
    id,
    labelKey: `DOS100.armor.equipTime.${id}`,
    value: time.value,
    unitOptions: options(ARMOR_EQUIP_TIME_UNITS, time.unit),
  };
}

function placementKey(placement: LocationPlacement): string {
  return `DOS100.foundation.bodyLocations.placements.${placement}`;
}

function typeKey(type: BodyLocationType): string {
  return `DOS100.damageResistance.categories.${type}`;
}

// Render context for the Armor Details and Protection tabs. Every label is
// a localization key. Pure, so the browser tier renders what the sheet does.
export function armorContext(system: ArmorSystem, legacyQuantity: number | null = null): ArmorContext {
  const rows = orderedArmorProtections(system.protection).map((protection) => ({
    key: protection.key,
    label: protection.location.label,
    typeKey: typeKey(protection.location.type),
    placementKey: placementKey(protection.location.placement),
    order: protection.location.order,
    piercing: protection.rating.piercing,
    slashing: protection.rating.slashing,
    bludgeoning: protection.rating.bludgeoning,
    universal: protection.universal,
    permutationHardpoints: protection.permutationHardpoints,
  }));
  return {
    powerTypeOptions: options(ARMOR_POWER_TYPES, system.powerType),
    weightClassOptions: [
      { value: "", labelKey: "DOS100.armor.weightClass.unspecified", selected: system.weightClass === null },
      ...options(ARMOR_WEIGHT_CLASSES, system.weightClass),
    ],
    equipTimes: [equipTime("don", system.don), equipTime("doff", system.doff)],
    protection: {
      rows,
      totalPermutationHardpoints: totalPermutationHardpoints(system.protection),
      empty: rows.length === 0,
    },
    legacyQuantity: legacyQuantity === null ? null : { quantity: legacyQuantity, canSplit: legacyQuantity > 1 },
  };
}

// The protective-region dialog's render context. Pure apart from the anatomical fields'
// localization, which is passed in, so the browser tier renders what the
// dialog does.
export function armorProtectionDialogContext(
  sheetId: string,
  current: ArmorProtection,
  locationFields: (location: ArmorProtection["location"]) => Record<string, unknown>,
): Record<string, unknown> {
  return {
    sheetId,
    ...locationFields(current.location),
    linked: isUniformArmorRating(current.rating),
    linkHint: false,
    ratings: ARMOR_RATING_DAMAGE_TYPES.map((id) => ({ id, labelKey: `DOS100.armor.rating.${id}`, value: current.rating[id] })),
    universal: universalArmorRating(current.rating),
    permutationHardpoints: current.permutationHardpoints,
  };
}
