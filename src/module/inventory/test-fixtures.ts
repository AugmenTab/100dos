// Fixtures for the pure inventory tests: plain views of an Actor's
// ammunition, Magazines and Weapons, as inventoryView builds them.
import { type AmmunitionSnapshot, snapshotAmmunition } from "../items/ammunition-snapshot.js";
import type { AmmunitionStorage, DiscreteStorage } from "../items/storage.js";
import type { WeaponAmmunition } from "../items/weapon-ammunition.js";
import type { AmmunitionView, InventoryView, MagazineView, WeaponView } from "./planners.js";

export function ammo(id: string, name: string, quantity: number, overrides: { caliber?: string; abbreviation?: string; weight?: number; price?: number } = {}): AmmunitionView {
  const system = {
    identifier: "",
    description: "",
    tags: [],
    changes: { computed: [], conditional: [] },
    grants: [],
    caliber: overrides.caliber ?? "9mm",
    abbreviation: overrides.abbreviation ?? "",
    attackOverrides: {},
    weight: { felt: { base: overrides.weight ?? 0.01 }, actual: { base: overrides.weight ?? 0.01 } },
    price: { base: overrides.price ?? 1 },
    quantity,
  };
  return { id, name, img: "", system, source: { _id: id, name, type: "ammunition", system } } as unknown as AmmunitionView;
}

export function snap(view: AmmunitionView): AmmunitionSnapshot {
  return snapshotAmmunition(view);
}

export function magazine(id: string, storage: AmmunitionStorage, options: { capacity?: number; caliber?: string; family?: string; name?: string } = {}): MagazineView {
  const system = { family: options.family ?? "stanag", caliber: options.caliber ?? "9mm", capacity: options.capacity ?? 10, storage };
  return { id, name: options.name ?? id, system, source: { _id: id, type: "magazine", system } };
}

// Discrete storage holding the given runs of the given stacks' snapshots.
export function loaded(runs: [AmmunitionView, number][], pattern: [AmmunitionView, number][] | null = null, position = 0): DiscreteStorage {
  const ammunition: Record<string, AmmunitionSnapshot> = {};
  for (const [view] of [...runs, ...(pattern ?? [])]) ammunition[`s-${view.id}`] = snap(view);
  return {
    type: "magazine",
    ammunition,
    sequence: runs.map(([view, quantity]) => ({ ammunitionId: `s-${view.id}`, quantity })),
    pattern: pattern ? { entries: pattern.map(([view, quantity]) => ({ ammunitionId: `s-${view.id}`, quantity })), position } : null,
  };
}

export function weapon(id: string, ammunition: WeaponAmmunition): WeaponView {
  return { id, name: id, system: { ammunition }, source: { _id: id, type: "weapon", system: { ammunition } } };
}

export function detachable(magazineId: string | null, families = ["stanag"], caliber = "9mm"): WeaponAmmunition {
  return { type: "detachable", families, caliber, magazineId };
}

export function view(parts: Partial<Omit<InventoryView, "newId">>): InventoryView {
  let counter = 0;
  return { ammunition: [], magazines: [], weapons: [], ...parts, newId: () => `new${++counter}` };
}
