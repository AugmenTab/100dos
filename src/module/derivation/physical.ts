import { type ContainmentResolution, effectiveCarried, rootIds } from "../items/containment.js";

// What an Actor's possessions add up to. Every figure comes from Phase
// 05's containment resolution, so each physical object counts exactly
// once: a stored Item through its outermost Container, an installed
// Magazine (and its rounds) beside its Weapon, never a Weapon's assembled
// figure. The Actor's own body weight is not included.
export type PhysicalTotals = {
  // Actual Weight of everything owned, carried or not.
  totalActual: number;
  // Actual and Felt Weight of what is carried; Felt is after Container
  // reductions and worn-Armor factors.
  carriedActual: number;
  carriedFelt: number;
  // Inclusive Price of what is carried.
  carriedPrice: number;
};

function tidy(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

// One pass over the collection's root objects. An uncarried root (and so
// everything inside it) counts toward the total only.
export function physicalTotals(resolution: ContainmentResolution): PhysicalTotals {
  let totalActual = 0;
  let carriedActual = 0;
  let carriedFelt = 0;
  let carriedPrice = 0;
  for (const id of rootIds(resolution.graph)) {
    const figures = resolution.external(id);
    totalActual += figures.actual;
    if (!effectiveCarried(resolution.graph, id)) continue;
    carriedActual += figures.actual;
    carriedFelt += figures.felt;
    carriedPrice += figures.price;
  }
  return { totalActual: tidy(totalActual), carriedActual: tidy(carriedActual), carriedFelt: tidy(carriedFelt), carriedPrice: tidy(carriedPrice) };
}
