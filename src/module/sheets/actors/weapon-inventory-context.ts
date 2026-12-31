import { ammunitionAbbreviation } from "../../items/ammunition-snapshot.js";
import { type GearStacking, isExhausted } from "../../items/gear-stacking.js";
import { independentItemCopy } from "../../items/grant-relationships.js";
import { type AmmunitionStorage, emptyStorage, isDiscreteStorage, storedCount } from "../../items/storage.js";
import { type WeaponAmmunition, weaponHolding } from "../../items/weapon-ammunition.js";

type Physical = { carried: boolean; equipped: boolean; weight: { actual: { total: number }; felt: { total: number } } };

export type InventoryItem = {
  id: string;
  name: string;
  img: string;
  type: string;
  system: unknown;
};

// A row of an owned physical Item.
export type PhysicalRow = {
  id: string;
  name: string;
  img: string;
  system: Physical;
};

// A row of what may stack (Weapons, Gear): a stack's quantity (null for an
// individual object, which has none), and whether the stack is exhausted,
// so it can't be equipped.
export type StackableRow = PhysicalRow & {
  quantity: number | null;
  exhausted: boolean;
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
  system: Physical;
  // A Magazine locked (internal) in a Weapon goes wherever its Weapon
  // goes: it can't be dragged, duplicated or deleted on its own. What a
  // Magazine holds and which Weapon it's in belong to the Combat tab.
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
// duplicate's "(Copy)" always shows. What a Weapon is loaded with, and
// how it is worked on, belongs to the Combat tab.
export function weaponRows(items: InventoryItem[]): StackableRow[] {
  return stackableRows(items, "weapon");
}

// Armor likewise: its protection belongs to the Armor sheet, and its
// defensive use to the Combat tab, so the row stays compact.
export function armorRows(items: InventoryItem[]): PhysicalRow[] {
  return physicalRows(items, "armor");
}

// Gear in one table, whatever its identity or purpose (equipment,
// consumables, tools): listed by formal name, a stack's quantity
// adjustable in place. Its Actions are authored on the Item sheet.
export function gearRows(items: InventoryItem[]): StackableRow[] {
  return stackableRows(items, "gear");
}

function stackableRows(items: InventoryItem[], type: string): StackableRow[] {
  return physicalRows(items, type).map((row) => {
    const stacking = (row.system as unknown as { stacking: GearStacking }).stacking;
    return { ...row, quantity: stacking.type === "stack" ? stacking.quantity : null, exhausted: isExhausted(stacking) };
  });
}

function physicalRows(items: InventoryItem[], type: string): PhysicalRow[] {
  return items
    .filter((item) => item.type === type)
    .map((item) => ({ id: item.id, name: item.name, img: item.img, system: item.system as Physical }))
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
    .map((item) => ({
      id: item.id,
      name: item.name,
      img: item.img,
      system: item.system as Physical,
      locked: weaponHolding(weapons, item.id)?.system.ammunition.type === "internal",
    }))
    .sort(byName);
}

// Creation data for duplicating an owned Item without duplicating owned
// ammunition: a Magazine copy starts empty (its pattern kept, so it can
// be loaded the same way); a Weapon copy's Magazine link is reconciled by
// the new Weapon itself (see reconcileWeaponLink). Like Foundry's own
// Duplicate, the copy is renamed and records its source, which gives it
// an identifier of its own (see Dos100Item._preCreateOperation). It is an
// independent copy (see independentItemCopy): it takes none of the
// original's children or its parent; authored grants give it its own.
export function duplicateData(type: string, source: Record<string, unknown>, copyName: string, sourceUuid: string, systemId: string): Record<string, unknown> {
  const copy = independentItemCopy(source, systemId);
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
