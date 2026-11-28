import { displayName } from "../../display-name.js";
import { ammunitionAbbreviation } from "../../items/ammunition-snapshot.js";
import { type AmmunitionStorage, STORAGE_TYPES, emptyStorage, isDiscreteStorage, storedCount } from "../../items/storage.js";
import { type WeaponAmmunition, installedMagazineId, weaponHolding } from "../../items/weapon-ammunition.js";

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
  // "12 / 32" with the Magazine's name, or a status key when there is none.
  ammunition: { count: number; capacity: number; magazine: string } | null;
  ammunitionStatusKey: string | null;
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

// Weapons with their ammunition status, by preferred display name.
export function weaponRows(items: InventoryItem[]): WeaponRow[] {
  const magazines = new Map(items.filter((i) => i.type === "magazine").map((i) => [i.id, i]));
  return items
    .filter((item) => item.type === "weapon")
    .map((item) => {
      const ammunition = (item.system as { ammunition: WeaponAmmunition }).ammunition;
      const magazineId = installedMagazineId(ammunition);
      const magazine = magazineId ? magazines.get(magazineId) : undefined;
      const data = magazine?.system as { capacity: number; storage: AmmunitionStorage } | undefined;
      return {
        id: item.id,
        name: displayName(item),
        img: item.img,
        system: item.system as Physical,
        ammunition: magazine && data ? { count: storedCount(data.storage), capacity: data.capacity, magazine: displayName(magazine) } : null,
        ammunitionStatusKey:
          ammunition.type === "none" ? "DOS100.inventory.weapons.noAmmunition" : magazine ? null : "DOS100.inventory.weapons.noMagazine",
        hasWorkbench: ammunition.type !== "none",
      };
    })
    .sort(byName);
}

export function ammunitionRows(items: InventoryItem[]): AmmunitionRow[] {
  return items
    .filter((item) => item.type === "ammunition")
    .map((item) => {
      const system = item.system as AmmunitionRow["system"] & { abbreviation: string };
      return { id: item.id, name: displayName(item), img: item.img, system, abbreviation: ammunitionAbbreviation({ name: item.name, abbreviation: system.abbreviation }) };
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
        name: displayName(item),
        img: item.img,
        system,
        count: storedCount(system.storage),
        storageLabelKey: STORAGE_TYPES[system.storage.type],
        weapon: holder ? { name: displayName(holder), internal } : null,
        locked: internal,
      };
    })
    .sort(byName);
}

// Creation data for duplicating an owned Item without duplicating owned
// ammunition: a Magazine copy starts empty (its pattern kept, so it can
// be loaded the same way); a Weapon copy's Magazine link is reconciled by
// the new Weapon itself (see reconcileWeaponLink).
export function duplicateData(type: string, source: Record<string, unknown>): Record<string, unknown> {
  const copy = JSON.parse(JSON.stringify(source)) as Record<string, unknown>;
  delete copy["_id"];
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
