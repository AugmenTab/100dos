import { ammunitionAbbreviation } from "../../items/ammunition-snapshot.js";
import { type AmmunitionStorage, STORAGE_TYPES, emptyStorage, isDiscreteStorage, storedCount } from "../../items/storage.js";
import { type WeaponAmmunition, weaponHolding } from "../../items/weapon-ammunition.js";

type Physical = { carried: boolean; equipped: boolean; weight: { actual: { total: number }; felt: { total: number } } };

export type InventoryItem = {
  id: string;
  name: string;
  img: string;
  type: string;
  system: unknown;
};

export type WeaponRow = {
  id: string;
  name: string;
  img: string;
  system: Physical;
  hasWorkbench: boolean;
};

export type AmmunitionRow = {
  id: string;
  name: string;
  img: string;
  system: Physical & { quantity: number; caliber: string };
  abbreviation: string;
};

export type MagazineRow = {
  id: string;
  name: string;
  img: string;
  system: Physical & { caliber: string; capacity: number };
  count: number;
  storageLabelKey: string;
  // Where it is: installed (detachable) or locked (internal) in a Weapon.
  weapon: { name: string; internal: boolean } | null;
  // A locked Magazine goes wherever its Weapon goes: it can't be
  // duplicated or deleted on its own.
  locked: boolean;
};

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

function weaponsOf(items: InventoryItem[]): { id: string; name: string; system: { ammunition: WeaponAmmunition; nickname?: string } }[] {
  return items
    .filter((item) => item.type === "weapon")
    .map((item) => ({ id: item.id, name: item.name, system: item.system as { ammunition: WeaponAmmunition; nickname?: string } }));
}

// Weapons by name. The inventory lists Items as what they are, so a
// nickname (used in play) never stands in for the name here, and a
// duplicate's "(Copy)" always shows. Their ammunition is shown on the
// Combat tab, not here; the Workbench opens for any that use it.
export function weaponRows(items: InventoryItem[]): WeaponRow[] {
  return items
    .filter((item) => item.type === "weapon")
    .map((item) => ({
      id: item.id,
      name: item.name,
      img: item.img,
      system: item.system as Physical,
      hasWorkbench: (item.system as { ammunition: WeaponAmmunition }).ammunition.type !== "none",
    }))
    .sort(byName);
}

export function ammunitionRows(items: InventoryItem[]): AmmunitionRow[] {
  return items
    .filter((item) => item.type === "ammunition")
    .map((item) => {
      const system = item.system as AmmunitionRow["system"] & { abbreviation: string };
      return { id: item.id, name: item.name, img: item.img, system, abbreviation: ammunitionAbbreviation(system) };
    })
    .sort(byName);
}

export function magazineRows(items: InventoryItem[]): MagazineRow[] {
  const weapons = weaponsOf(items);
  return items
    .filter((item) => item.type === "magazine")
    .map((item) => {
      const system = item.system as MagazineRow["system"] & { storage: AmmunitionStorage };
      const holder = weaponHolding(weapons, item.id);
      const internal = holder?.system.ammunition.type === "internal";
      return {
        id: item.id,
        name: item.name,
        img: item.img,
        system,
        count: storedCount(system.storage),
        storageLabelKey: STORAGE_TYPES[system.storage.type],
        weapon: holder ? { name: holder.name, internal } : null,
        locked: internal,
      };
    })
    .sort(byName);
}

// Creation data for duplicating an owned Item without duplicating owned
// ammunition: a Magazine copy starts empty (its pattern kept, so it can
// be loaded the same way); a Weapon copy's Magazine link is reconciled by
// the new Weapon itself (see reconcileWeaponLink). Like Foundry's own
// Duplicate, the copy is renamed and records its source, which gives it
// an identifier of its own (see Dos100Item._preCreateOperation).
export function duplicateData(type: string, source: Record<string, unknown>, copyName: string, sourceUuid: string): Record<string, unknown> {
  const copy = JSON.parse(JSON.stringify(source)) as Record<string, unknown>;
  delete copy["_id"];
  copy["name"] = copyName;
  copy["_stats"] = { ...(copy["_stats"] as Record<string, unknown> | undefined), duplicateSource: sourceUuid };
  if (type === "magazine") {
    const system = copy["system"] as { storage: AmmunitionStorage };
    const storage = system.storage;
    system.storage = isDiscreteStorage(storage)
      ? { ...storage, sequence: [], pattern: storage.pattern ? { ...storage.pattern, position: 0 } : null }
      : emptyStorage(storage.type);
  }
  return copy;
}

// Whether deleting an Item would discard stored ammunition: a Magazine
// with contents, or a Weapon whose locked internal Magazine has contents.
export function storedContentsAtRisk(item: InventoryItem, items: InventoryItem[]): { magazineId: string; count: number } | null {
  const magazineOf = (id: string | null) => (id ? items.find((i) => i.id === id && i.type === "magazine") : undefined);
  let magazine: InventoryItem | undefined;
  if (item.type === "magazine") magazine = item;
  else if (item.type === "weapon") {
    const ammunition = (item.system as { ammunition: WeaponAmmunition }).ammunition;
    if (ammunition.type === "internal") magazine = magazineOf(ammunition.magazineId);
  }
  if (!magazine) return null;
  const storage = (magazine.system as { storage: AmmunitionStorage }).storage;
  // A Battery's charge isn't ammunition that could be returned.
  if (storage.type === "battery") return null;
  const count = storedCount(storage);
  return count > 0 ? { magazineId: magazine.id, count } : null;
}
