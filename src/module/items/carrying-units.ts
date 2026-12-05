import { type GearStacking, gearQuantity } from "./gear-stacking.js";

// Carrying Units: the physical space an object occupies, authored
// separately from its Weight and never inferred from its type, size or
// mass. The authored value is the space one equivalent object occupies;
// it may be fractional, since several small objects can share one Unit.

// How many equivalent objects an Item represents, for anything derived per
// object (Weight, Price, Carrying Units): Ammunition's quantity, a Gear
// stack's quantity (0 when exhausted), and 1 for an individual object
// (Weapon, Magazine, Armor, individual Gear, Container).
export function effectiveQuantity(type: string, system: { quantity?: unknown; stacking?: GearStacking }): number {
  if (type === "ammunition" && typeof system.quantity === "number") return Math.max(0, system.quantity);
  if (type === "gear" && system.stacking) return Math.max(0, gearQuantity(system.stacking));
  return 1;
}

// The Carrying Units an Item occupies: the authored per-object value times
// the objects it represents. An exhausted stack occupies none.
export function occupiedCarryingUnits(type: string, system: { carryingUnits?: unknown; quantity?: unknown; stacking?: GearStacking }): number {
  const each = typeof system.carryingUnits === "number" && Number.isFinite(system.carryingUnits) ? Math.max(0, system.carryingUnits) : 0;
  return each * effectiveQuantity(type, system);
}
