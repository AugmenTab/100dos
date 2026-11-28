import { breakpointCondition, BREAKPOINT_CONDITIONS, type Breakpoints } from "../../items/breakpoints.js";
import {
  WEAPON_CATEGORIES,
  type WeaponClassification,
  weaponCategoryLabel,
  weaponTypeLabel,
  weaponTypesFor,
} from "../../items/weapon-classification.js";
import { type WeaponAmmunition, WEAPON_AMMUNITION_TYPES } from "../../items/weapon-ammunition.js";
import { STORAGE_TYPES } from "../../items/storage.js";
import { RAIL_LOCATIONS, WIELDING_TYPES, type WeaponRails, type WieldingType, suggestedRails } from "../../items/wielding.js";
import type { WeaponRange, ReloadTime } from "../../items/weapon.js";

type Option = { value: string; labelKey: string; selected: boolean };

// The Weapon fields the Details partial reads.
export type WeaponSystem = {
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

// What the sheet knows about the Weapon's ammunition beyond its own data:
// the installed or locked Magazine, when owned.
export type WeaponAmmunitionStatus = {
  owned: boolean;
  magazine: { id: string; name: string; count: number; capacity: number } | null;
};

export type WeaponContext = {
  categoryOptions: Option[];
  typeOptions: Option[];
  wieldingOptions: Option[];
  breakpoints: { value: number; max: number; conditionKey: string };
  rails: { enabled: boolean; locations: { id: string; labelKey: string; value: number }[]; canSuggest: boolean };
  range: { hasOptimal: boolean; min: string; max: string; hasReach: boolean; reach: string };
  reloadTime: { enabled: boolean; base: string };
  ammunition: {
    type: WeaponAmmunition["type"];
    typeOptions: Option[];
    internal: { name: string; caliber: string; capacity: number; storageOptions: Option[] } | null;
    detachable: { caliber: string; families: string } | null;
    status: WeaponAmmunitionStatus;
    canOpenWorkbench: boolean;
  };
};

function options<K extends string>(labels: Record<K, string>, selected: string): Option[] {
  return (Object.keys(labels) as K[]).map((value) => ({ value, labelKey: labels[value], selected: value === selected }));
}

// Render context for the Weapon Details fields. Every label is a
// localization key. Pure, so the browser tier renders the same context.
export function weaponContext(system: WeaponSystem, status: WeaponAmmunitionStatus): WeaponContext {
  const { classification, ammunition } = system;
  return {
    categoryOptions: WEAPON_CATEGORIES.map((value) => ({ value, labelKey: weaponCategoryLabel(value), selected: value === classification.category })),
    typeOptions: weaponTypesFor(classification.category).map((value) => ({ value, labelKey: weaponTypeLabel(value), selected: value === classification.type })),
    wieldingOptions: options(WIELDING_TYPES, system.wielding),
    breakpoints: {
      value: system.breakpoints.value,
      max: system.breakpoints.max,
      conditionKey: BREAKPOINT_CONDITIONS[breakpointCondition(system.breakpoints)],
    },
    rails: {
      enabled: system.rails !== null,
      locations: RAIL_LOCATIONS.map((id) => ({ id, labelKey: `DOS100.weapon.rails.${id}`, value: system.rails?.[id] ?? 0 })),
      canSuggest: suggestedRails(classification, system.wielding) !== null,
    },
    range: {
      hasOptimal: system.range.optimal !== null,
      min: system.range.optimal?.min ?? "",
      max: system.range.optimal?.max ?? "",
      hasReach: system.range.reach !== null,
      reach: system.range.reach ?? "",
    },
    reloadTime: { enabled: system.reloadTime !== null, base: system.reloadTime?.base ?? "" },
    ammunition: {
      type: ammunition.type,
      typeOptions: options(WEAPON_AMMUNITION_TYPES, ammunition.type),
      internal: ammunition.type === "internal"
        ? {
            name: ammunition.magazine.name,
            caliber: ammunition.magazine.caliber,
            capacity: ammunition.magazine.capacity,
            storageOptions: options(STORAGE_TYPES, ammunition.magazine.storageType),
          }
        : null,
      detachable: ammunition.type === "detachable" ? { caliber: ammunition.caliber, families: ammunition.families.join(", ") } : null,
      status,
      canOpenWorkbench: status.owned && ammunition.type !== "none",
    },
  };
}
