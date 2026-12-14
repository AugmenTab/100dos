import {
  type EquippedFeltWeight,
  type Weight,
  deriveEquippedFeltWeight,
  deriveWeightValue,
  migrateWeightSource,
  weightField,
} from "./weight.js";
import { type Price, derivePrice, migratePriceSource, priceField } from "./price.js";

// The physical properties every inventory object shares. `equipped` serves
// a physical Item the way `active` serves an abstract one: it is what
// granted child Traits and Abilities follow. Quantity is deliberately not
// here — Weapons and Magazines are individually mutable objects with no
// quantity; stackable types add their own.
//
// `containerId` names the Container, among this Item's siblings in the
// same document collection (an Actor's Items, the world's Items, one
// compendium), that immediately holds it, or null at the collection's
// root. It is the only record of containment: a Container stores no list
// of its contents (see containment.ts). `carryingUnits` is the authored
// space one equivalent object occupies, independent of its Weight; a
// stack occupies it once per object (see carrying-units.ts).
//
// `faction` and `civilian` are part of the authored definition (see
// availability.ts): an open Faction identity ("" for none) and whether
// the object is readily available on the civilian market.
export type PhysicalItemData = {
  carried: boolean;
  equipped: boolean;
  weight: Weight;
  price: Price;
  containerId: string | null;
  carryingUnits: number;
  faction: string;
  civilian: boolean;
};

export function physicalItemFields(options: { assembled?: boolean } = {}) {
  const { BooleanField, NumberField, StringField } = foundry.data.fields;
  return {
    carried: new BooleanField({ required: true, initial: true }),
    equipped: new BooleanField({ required: true, initial: false }),
    weight: weightField(options),
    price: priceField(options),
    containerId: new StringField({ required: true, blank: false, nullable: true, initial: null }),
    carryingUnits: new NumberField({ required: true, nullable: false, initial: 0, min: 0 }),
    faction: new StringField({ required: true, blank: true, initial: "" }),
    civilian: new BooleanField({ required: true, initial: false }),
  };
}

export function quantityField() {
  const { NumberField } = foundry.data.fields;
  return new NumberField({ required: true, initial: 1, integer: true, min: 0 });
}

export const BASE_WEIGHT_LABEL = "DOS100.weight.base";
export const ACTUAL_WEIGHT_LABEL = "DOS100.weight.actual";
export const BASE_PRICE_LABEL = "DOS100.price.base";

// Derives the non-authored parts of an Item's Weight and Price in place, for
// prepareDerivedData. `quantity` is 1 for types without one. A type whose
// felt weight is derived from its actual weight (one listed in
// DERIVED_FELT_WEIGHT_TYPES) passes its EquippedFeltWeight; otherwise felt
// weight is authored like actual weight.
export function derivePhysical(
  system: { weight: Weight; price: Price; equipped?: boolean },
  quantity: number,
  localize: (key: string) => string = (key) => key,
  equippedFelt?: EquippedFeltWeight,
): void {
  const baseLabel = localize(BASE_WEIGHT_LABEL);
  Object.assign(system.weight.actual, deriveWeightValue(system.weight.actual.base, quantity, baseLabel));
  Object.assign(
    system.weight.felt,
    equippedFelt
      ? deriveEquippedFeltWeight(system.weight.actual, quantity, system.equipped === true, equippedFelt, localize(ACTUAL_WEIGHT_LABEL))
      : deriveWeightValue(system.weight.felt.base, quantity, baseLabel),
  );
  Object.assign(system.price, derivePrice(system.price.base, quantity, localize(BASE_PRICE_LABEL)));
}

export function gameLocalize(key: string): string {
  return typeof game !== "undefined" && game.i18n ? game.i18n.localize(key) : key;
}

export function gameFormat(key: string, data: Record<string, string>): string {
  return typeof game !== "undefined" && game.i18n ? game.i18n.format(key, data) : key;
}

// Brings a physical Item's source up to date: weight gains `base`; price
// loses its Phase 02 derived `value`.
export function migratePhysicalSource(source: Record<string, unknown>): Record<string, unknown> {
  migrateWeightSource(source["weight"]);
  migratePriceSource(source["price"]);
  return source;
}

// Item types that are physical inventory objects. Every one of them can be
// held in a Container, including another Container.
export const PHYSICAL_ITEM_TYPES = new Set(["weapon", "ammunition", "magazine", "armor", "gear", "container"]);

// The field an Item's granted children follow: `equipped` for physical
// Items, `active` for everything else that has activation.
export function activationPath(type: string): "system.equipped" | "system.active" {
  return PHYSICAL_ITEM_TYPES.has(type) ? "system.equipped" : "system.active";
}

export function activationState(type: string, system: { active?: boolean; equipped?: boolean }): boolean | undefined {
  return PHYSICAL_ITEM_TYPES.has(type) ? system.equipped : system.active;
}
