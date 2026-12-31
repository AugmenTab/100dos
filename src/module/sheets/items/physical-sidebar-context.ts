import { BREAKPOINT_CONDITIONS, breakpointCondition, type Breakpoints } from "../../items/breakpoints.js";
import { type GearStacking, isExhausted } from "../../items/gear-stacking.js";
import { DERIVED_FELT_WEIGHT_TYPES } from "../../items/weight.js";
import { occupiedCarryingUnits } from "../../items/carrying-units.js";

// What the Item sheet sidebar needs beyond the Item's own fields to show
// a physical Item's shared properties. Pure, so the browser tier renders
// the sidebar from the same context the sheet uses.
export type PhysicalSidebarContext = {
  // The canonical quantity input of a stackable Item: Ammunition's
  // `quantity`, a Gear or Weapon stack's `stacking.quantity`. Null for an individual
  // object, which has none.
  quantity: { name: string; value: number } | null;
  // A stack that represents no objects: it can't be equipped.
  exhausted: boolean;
  hasAssembled: boolean;
  // Felt weight is derived for this type, so it's shown, not authored.
  feltDerived: boolean;
  breakpoints: { value: number; max: number; conditionKey: string } | null;
  // The space one object takes, and (for a stack) what the whole stack
  // occupies.
  carryingUnits: { value: number; stack: number | null };
};

function quantityInput(data: { quantity?: unknown; stacking?: GearStacking }): PhysicalSidebarContext["quantity"] {
  if (typeof data.quantity === "number") return { name: "system.quantity", value: data.quantity };
  if (data.stacking?.type === "stack") return { name: "system.stacking.quantity", value: data.stacking.quantity };
  return null;
}

export function physicalSidebarContext(system: object, type = ""): PhysicalSidebarContext {
  const data = system as { quantity?: unknown; stacking?: GearStacking; weight?: { assembled?: unknown }; breakpoints?: Breakpoints; carryingUnits?: number };
  const quantity = quantityInput(data);
  const units = data.carryingUnits ?? 0;
  return {
    carryingUnits: { value: units, stack: quantity ? occupiedCarryingUnits(type, system as Parameters<typeof occupiedCarryingUnits>[1]) : null },
    quantity,
    exhausted: data.stacking !== undefined && isExhausted(data.stacking),
    hasAssembled: typeof data.weight?.assembled === "number",
    feltDerived: DERIVED_FELT_WEIGHT_TYPES.has(type),
    breakpoints: data.breakpoints
      ? { value: data.breakpoints.value, max: data.breakpoints.max, conditionKey: BREAKPOINT_CONDITIONS[breakpointCondition(data.breakpoints)] }
      : null,
  };
}
