import type { QuantityActionsPoolUses } from "../../items/action.js";
import { GEAR_STACKING_TYPES, type GearStacking, type GearStackingType, convertStacking, stackingConversionError, weaponStackingError } from "../../items/gear-stacking.js";

// What the identity field of Gear and Weapons needs beyond the Item's own
// fields: the identity toggle. It shows the current mode (its icon and
// label) and switches to the other; when that switch would create or
// discard objects, or the Weapon takes ammunition, `blockedKey` says why,
// and the switch is refused with it.
export type GearContext = {
  stacking: {
    type: GearStackingType;
    labelKey: string;
    icon: string;
    stack: boolean;
    target: GearStackingType;
    hintKey: string;
    blockedKey: string | null;
  };
};

export function gearContext(system: { stacking: GearStacking; actions: { uses: QuantityActionsPoolUses }; ammunition?: { type: string } }): GearContext {
  const type = system.stacking.type;
  const target: GearStackingType = type === "stack" ? "individual" : "stack";
  const blockedKey = stackingConversionError(system.stacking, target, system.actions.uses)
    ?? (system.ammunition ? weaponStackingError(system.stacking, { stacking: convertStacking(system.stacking, target), ammunition: system.ammunition }) : null);
  return {
    stacking: {
      type,
      ...GEAR_STACKING_TYPES[type],
      stack: type === "stack",
      target,
      hintKey: target === "stack" ? "DOS100.gear.stacking.toStack" : "DOS100.gear.stacking.toIndividual",
      blockedKey,
    },
  };
}
