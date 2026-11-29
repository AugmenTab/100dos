import { derivePrice } from "./price.js";
import { type AmmunitionStorage, contentsTotals } from "./storage.js";
import { deriveWeightValue } from "./weight.js";

// Assembled figures: what an object weighs and is worth together with
// what is installed in or loaded into it. Informational only. They are
// computed from each part's authored data, so they don't depend on the
// order Foundry prepares Items in.

type MagazineParts = {
  weight: { actual: { base: number } };
  price: { base: number };
  storage: AmmunitionStorage;
};

type OwnParts = { weight: { actual: { base: number } }; price: { base: number } };

// A Magazine: its own unit value plus its contents'.
export function magazineAssembled(magazine: MagazineParts): { weight: number; price: number } {
  const contents = contentsTotals(magazine.storage);
  return {
    weight: deriveWeightValue(magazine.weight.actual.base, 1, "").each + contents.weight,
    price: derivePrice(magazine.price.base, 1, "").each + contents.price,
  };
}

// A Weapon: its own unit value plus its installed Magazine's assembled
// value, if any.
export function weaponAssembled(weapon: OwnParts, magazine: MagazineParts | null): { weight: number; price: number } {
  const own = { weight: deriveWeightValue(weapon.weight.actual.base, 1, "").each, price: derivePrice(weapon.price.base, 1, "").each };
  if (!magazine) return own;
  const installed = magazineAssembled(magazine);
  return { weight: own.weight + installed.weight, price: own.price + installed.price };
}

// The accounting contract for owned value, for the Actor derivation to
// follow: every Item counts its own `price.total` once, and loaded
// ammunition counts once, through the Magazine that holds it — it is not
// an Item of its own. Assembled figures are never summed, since they
// repeat values already counted.
export function inventoryValue(items: { type: string; system: unknown }[]): number {
  let value = 0;
  for (const { type, system } of items) {
    const price = (system as { price?: { total?: number } }).price;
    if (typeof price?.total === "number") value += price.total;
    if (type === "magazine") value += contentsTotals((system as { storage: AmmunitionStorage }).storage).price;
  }
  return value;
}
