import {
  WEAPON_CATEGORIES,
  type WeaponClassification,
  weaponCategoryLabel,
  weaponTypeLabel,
  weaponTypesFor,
} from "../../items/weapon-classification.js";
import { type WeaponAmmunition, WEAPON_AMMUNITION_TYPES } from "../../items/weapon-ammunition.js";
import type { GearStacking } from "../../items/gear-stacking.js";
import { STORAGE_TYPES, type StorageType } from "../../items/storage.js";
import { RAIL_LOCATIONS, WIELDING_TYPES, type WeaponRails, type WieldingType, suggestedRails } from "../../items/wielding.js";
import type { WeaponRange, ReloadTime } from "../../items/weapon.js";

type Option = { value: string; labelKey: string; selected: boolean };

// The Weapon fields the Details partial reads.
export type WeaponSystem = {
  nickname: string;
  classification: WeaponClassification;
  wielding: WieldingType;
  vehicleWeaponPoints: number | null;
  rails: WeaponRails | null;
  range: WeaponRange;
  ammunition: WeaponAmmunition;
  stacking: GearStacking;
  reloadTime: ReloadTime | null;
};

// What the sheet knows about the Weapon's ammunition beyond its own data:
// the installed or locked Magazine, when owned, read from that Magazine.
export type WeaponAmmunitionStatus = {
  owned: boolean;
  magazine: { id: string; name: string; count: number; capacity: number; caliber: string; storageType: StorageType } | null;
};

export type WeaponContext = {
  categoryOptions: Option[];
  typeOptions: Option[];
  wieldingOptions: Option[];
  rails: { enabled: boolean; locations: { id: string; labelKey: string; value: number }[]; canSuggest: boolean };
  range: { hasOptimal: boolean; min: string; max: string; hasReach: boolean; reach: string };
  reloadTime: { enabled: boolean; base: string; singleLoading: boolean };
  ammunition: {
    type: WeaponAmmunition["type"];
    typeOptions: Option[];
    // Why the storage can't change now, or null.
    typeLockedKey: string | null;
    // The authorable instantiation definition: only on an unowned Weapon.
    internal: { name: string; caliber: string; capacity: number; storageOptions: Option[] } | null;
    // An owned internal Weapon whose Magazine can't be found.
    internalMissing: boolean;
    detachable: { caliber: string; families: string } | null;
    status: WeaponAmmunitionStatus;
    // The actual Magazine's storage type label.
    magazineStorageKey: string | null;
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
    reloadTime: {
      enabled: system.reloadTime !== null,
      base: system.reloadTime?.type === "time" ? system.reloadTime.base : "",
      singleLoading: system.reloadTime?.type === "singleLoading",
    },
    ammunition: {
      type: ammunition.type,
      typeOptions: options(WEAPON_AMMUNITION_TYPES, ammunition.type),
      typeLockedKey: status.magazine
        ? "DOS100.weapon.ammunition.typeLocked"
        : system.stacking.type === "stack" ? "DOS100.weapon.errors.ammunitionStack" : null,
      // Once owned, the actual Magazine is authoritative and the
      // definition it was made from is no longer presented: editing it
      // would change nothing.
      internal: ammunition.type === "internal" && !status.owned
        ? {
            name: ammunition.magazine.name,
            caliber: ammunition.magazine.caliber,
            capacity: ammunition.magazine.capacity,
            storageOptions: options(STORAGE_TYPES, ammunition.magazine.storageType),
          }
        : null,
      internalMissing: ammunition.type === "internal" && status.owned && status.magazine === null,
      detachable: ammunition.type === "detachable" ? { caliber: ammunition.caliber, families: ammunition.families.join(", ") } : null,
      status,
      magazineStorageKey: status.magazine ? STORAGE_TYPES[status.magazine.storageType] : null,
      canOpenWorkbench: status.owned && ammunition.type !== "none",
    },
  };
}
