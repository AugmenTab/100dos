import { type QuantityActionsPoolUses, SINGLE_USAGE_PERIOD, isSingleUsePool } from "./action.js";

// How Gear and Weapons represent identity: one independently identifiable
// object, or a homogeneous stack of equivalent ones. A stack is not a set
// of separately mutable objects: every member shares the Item's authored
// state (its Breakpoints, its charges), and quantity only counts them. An
// individual object has no quantity at all.
export type GearStacking =
  | { type: "individual" }
  | { type: "stack"; quantity: number };

export type GearStackingType = GearStacking["type"];

// The Item types with a `stacking`.
export const STACKABLE_ITEM_TYPES: ReadonlySet<string> = new Set(["gear", "weapon"]);

export const GEAR_STACKING_TYPES: Record<GearStackingType, { labelKey: string; icon: string }> = {
  individual: { labelKey: "DOS100.gear.stacking.individual", icon: "fa-cube" },
  stack: { labelKey: "DOS100.gear.stacking.stack", icon: "fa-cubes-stacked" },
};

// The quantity Weight and Price are derived from: an individual object is
// one of itself.
export function gearQuantity(stacking: GearStacking): number {
  switch (stacking.type) {
    case "individual":
      return 1;
    case "stack":
      return stacking.quantity;
  }
}

// A stack that represents no physical objects. It keeps everything that
// was authored on it, and can be replenished.
export function isExhausted(stacking: GearStacking): boolean {
  return stacking.type === "stack" && stacking.quantity === 0;
}

export function gearStackingErrors(value: unknown, path = "stacking"): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const { type, ...fields } = value as Record<string, unknown>;
  const keys = Object.keys(fields).join(",");
  switch (type) {
    case "individual":
      return keys === "" ? [] : [`${path} for an individual object has no quantity`];
    case "stack": {
      const quantity = fields["quantity"];
      const errors = keys === "quantity" ? [] : [`${path} for a stack must have exactly: quantity`];
      if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 0) errors.push(`${path}.quantity must be a nonnegative integer`);
      return errors;
    }
    default:
      return [`${path}.type must be "individual" or "stack"`];
  }
}

// The joint rules no single field can check: Single consumes quantity, so
// an individual object, which has none, can't use it; and a stack that
// represents no objects can't be equipped.
export function gearJointErrors(system: { stacking?: unknown; equipped?: unknown; actions?: { uses?: { per?: unknown } } }): string[] {
  const stacking = system.stacking as { type?: unknown; quantity?: unknown } | undefined;
  const errors: string[] = [];
  if (stacking?.type === "individual" && system.actions?.uses?.per === SINGLE_USAGE_PERIOD) {
    errors.push("actions.uses.per: an individual object has no quantity to consume; only a stack can use Single");
  }
  if (stacking?.type === "stack" && stacking.quantity === 0 && system.equipped === true) {
    errors.push("equipped: an exhausted stack represents no objects and can't be equipped");
  }
  return errors;
}

// Why converting to `target` is refused, as a localization key, or null.
// A conversion never creates or discards objects: becoming a stack makes
// a stack of one, and only a stack of exactly one can become an individual
// object — not a larger stack, and not an exhausted one. A stack whose
// shared pool is Single must leave Single first.
export function stackingConversionError(current: GearStacking, target: GearStackingType, uses: Pick<QuantityActionsPoolUses, "per">): string | null {
  if (current.type === target || current.type === "individual") return null;
  if (isSingleUsePool(uses as QuantityActionsPoolUses)) return "DOS100.gear.errors.individualSingleUse";
  if (current.quantity > 1) return "DOS100.gear.errors.individualMultiple";
  if (current.quantity < 1) return "DOS100.gear.errors.individualExhausted";
  return null;
}

// What a Weapon stack can't be: every Weapon that takes ammunition or
// charge has a Magazine of its own (installed, or locked in it), so two of
// them are never interchangeable. Eligibility is that alone, never the
// Weapon's name, Category or Attacks.
type AmmunitionKind = { type?: unknown };

export function weaponJointErrors(system: { stacking?: unknown; ammunition?: unknown; equipped?: unknown }): string[] {
  const errors = gearJointErrors(system);
  const stack = (system.stacking as { type?: unknown } | undefined)?.type === "stack";
  const ammunition = (system.ammunition as AmmunitionKind | undefined)?.type;
  if (stack && ammunition !== undefined && ammunition !== "none") errors.push("stacking: a Weapon that takes ammunition can't be a stack; each has its own Magazine");
  return errors;
}

// Why a Weapon can't become what an update makes it, as a localization
// key, or null: a stack never takes ammunition, whichever of the two is
// changing. Nothing is converted or cleared to make it fit.
export function weaponStackingError(current: GearStacking, next: { stacking: GearStacking; ammunition: AmmunitionKind }): string | null {
  if (next.stacking.type !== "stack" || next.ammunition.type === "none") return null;
  return current.type === "stack" ? "DOS100.weapon.errors.ammunitionStack" : "DOS100.weapon.errors.stackAmmunition";
}

// The stacking after a permitted conversion (see stackingConversionError).
export function convertStacking(current: GearStacking, target: GearStackingType): GearStacking {
  if (current.type === target) return current;
  return target === "stack" ? { type: "stack", quantity: 1 } : { type: "individual" };
}

// How an update must be adjusted to keep an exhausted stack unequipped:
// reaching zero unequips it (what it granted stops counting, as for any
// unequip), and equipping one that represents no objects is
// refused. Replenishing never equips it again. `next` is the stacking and
// equipped state the update would produce; `equipping` is whether it
// turns equipped on.
export function exhaustionAdjustment(
  next: { stacking: GearStacking; equipped: boolean },
  equipping: boolean,
): "none" | "unequip" | "refuse" {
  if (!isExhausted(next.stacking) || !next.equipped) return "none";
  return equipping ? "refuse" : "unequip";
}

// The quantity after an Inventory adjustment: never below zero.
export function adjustedQuantity(stacking: GearStacking, delta: number): number | null {
  if (stacking.type !== "stack" || !Number.isInteger(delta)) return null;
  return Math.max(0, stacking.quantity + delta);
}
