import { describe, expect, it } from "vitest";
import type { ContainerWeightBehavior } from "./container-properties.js";
import {
  type ContainmentItem,
  ancestors,
  capacityUse,
  containmentGraph,
  containmentRefusal,
  containmentTree,
  descendants,
  effectiveCarried,
  immediateContainer,
  immediateContents,
  isStored,
  resolveContainment,
  rootIds,
  rootTotals,
  validDestinations,
} from "./containment.js";

type Options = {
  in?: string | null;
  actual?: number;
  felt?: number;
  price?: number;
  units?: number;
  quantity?: number;
  carried?: boolean;
  equipped?: boolean;
  behavior?: ContainerWeightBehavior;
  capacity?: { weight: number | null; carryingUnits: number | null };
  system?: Record<string, unknown>;
};

// A prepared physical Item: its own Weight and Price totals are already
// derived (quantity included), as every Item's own preparation leaves them.
function item(id: string, type: string, options: Options = {}): ContainmentItem {
  const quantity = options.quantity ?? 1;
  const actual = (options.actual ?? 0) * quantity;
  const felt = (options.felt ?? options.actual ?? 0) * quantity;
  return {
    id,
    type,
    name: id,
    system: {
      containerId: options.in ?? null,
      carried: options.carried ?? true,
      equipped: options.equipped ?? false,
      carryingUnits: options.units ?? 0,
      weight: { actual: { total: actual }, felt: { total: felt } },
      price: { total: (options.price ?? 0) * quantity },
      ...(type === "gear" ? { stacking: options.quantity === undefined ? { type: "individual" } : { type: "stack", quantity } } : {}),
      ...(type === "ammunition" ? { quantity } : {}),
      ...(type === "container" ? { weightBehavior: options.behavior ?? { type: "normal" }, capacity: options.capacity ?? { weight: null, carryingUnits: null } } : {}),
      ...options.system,
    },
  };
}

const container = (id: string, options: Options = {}) => item(id, "container", options);
const gear = (id: string, options: Options = {}) => item(id, "gear", options);

describe("containment graph", () => {
  const items = [
    container("Backpack"),
    gear("Flashlight", { in: "Backpack" }),
    gear("Medical Supplies", { in: "Backpack" }),
    container("Utility Pouch", { in: "Backpack" }),
    item("Ammunition", "ammunition", { in: "Utility Pouch", quantity: 30 }),
    container("Empty Case"),
    gear("Loose"),
    { id: "Trait", type: "trait", name: "Trait", system: { active: true } },
  ];
  const graph = containmentGraph(items);

  it("resolves immediate contents, empty Containers and root Items", () => {
    expect(immediateContents(graph, "Backpack")).toEqual(["Flashlight", "Medical Supplies", "Utility Pouch"]);
    expect(immediateContents(graph, "Utility Pouch")).toEqual(["Ammunition"]);
    expect(immediateContents(graph, "Empty Case")).toEqual([]);
    // Abstract Items are never physical contents or roots.
    expect(rootIds(graph)).toEqual(["Backpack", "Empty Case", "Loose"]);
    expect(graph.items.has("Trait")).toBe(false);
    expect(immediateContainer(graph, "Ammunition")).toBe("Utility Pouch");
    expect(isStored(graph, "Flashlight")).toBe(true);
    expect(isStored(graph, "Loose")).toBe(false);
  });

  it("traverses descendants and ancestors at any depth", () => {
    expect(descendants(graph, "Backpack")).toEqual(["Flashlight", "Medical Supplies", "Utility Pouch", "Ammunition"]);
    expect(ancestors(graph, "Ammunition")).toEqual(["Utility Pouch", "Backpack"]);
    expect(ancestors(graph, "Backpack")).toEqual([]);
    const deep = [container("c0"), ...Array.from({ length: 40 }, (_, i) => container(`c${i + 1}`, { in: `c${i}` })), gear("leaf", { in: "c40" })];
    const deepGraph = containmentGraph(deep);
    expect(ancestors(deepGraph, "leaf")).toHaveLength(41);
    expect(descendants(deepGraph, "c0")).toHaveLength(41);
  });

  it("presents the collection as a tree", () => {
    expect(containmentTree(graph)).toEqual([
      {
        id: "Backpack",
        children: [
          { id: "Flashlight", children: [] },
          { id: "Medical Supplies", children: [] },
          { id: "Utility Pouch", children: [{ id: "Ammunition", children: [] }] },
        ],
      },
      { id: "Empty Case", children: [] },
      { id: "Loose", children: [] },
    ]);
  });

  it("refuses self, ancestor, non-Container, non-physical and other-collection destinations", () => {
    expect(containmentRefusal(graph, "Flashlight", "Utility Pouch")).toBeNull();
    expect(containmentRefusal(graph, "Flashlight", null)).toBeNull();
    expect(containmentRefusal(graph, "Backpack", "Backpack")).toBe("self");
    expect(containmentRefusal(graph, "Backpack", "Utility Pouch")).toBe("descendant");
    expect(containmentRefusal(graph, "Flashlight", "Loose")).toBe("notContainer");
    expect(containmentRefusal(graph, "Trait", "Backpack", items)).toBe("notPhysical");
    // An id from another Actor, the world or another compendium isn't here.
    expect(containmentRefusal(graph, "Flashlight", "someOtherCollectionId")).toBe("notFound");
    expect(containmentRefusal(graph, "missing", "Backpack")).toBe("notFound");
    expect(validDestinations(graph, "Utility Pouch")).toEqual(["Backpack", "Empty Case"]);
    expect(validDestinations(graph, "Backpack")).toEqual(["Empty Case"]);
  });

  it("shows Items with missing, non-Container or self references at the root, with a diagnostic", () => {
    const stale = containmentGraph([gear("Orphan", { in: "gone" }), gear("Odd", { in: "Loose" }), gear("Loose"), container("Self", { in: "Self" })]);
    expect(rootIds(stale)).toEqual(["Loose", "Odd", "Orphan", "Self"]);
    expect(stale.diagnostics.get("Orphan")).toBe("missing");
    expect(stale.diagnostics.get("Odd")).toBe("notContainer");
    expect(stale.diagnostics.get("Self")).toBe("self");
    expect(stale.diagnostics.has("Loose")).toBe(false);
  });

  it("breaks malformed loops without recursing forever, keeping Items that only lead into one", () => {
    const loop = containmentGraph([container("A", { in: "B" }), container("B", { in: "A" }), gear("C", { in: "A" }), container("D", { in: "D2" }), container("D2", { in: "D3" }), container("D3", { in: "D" })]);
    expect(rootIds(loop)).toEqual(["A", "B", "D", "D2", "D3"]);
    expect(immediateContainer(loop, "C")).toBe("A");
    expect(loop.diagnostics.get("A")).toBe("cycle");
    expect(loop.diagnostics.get("D3")).toBe("cycle");
    expect(loop.diagnostics.has("C")).toBe(false);
    // Resolution over the repaired graph terminates.
    expect(resolveContainment(loop).containers.size).toBe(5);
  });
});

describe("installed Magazines", () => {
  const rifle = (id: string, magazineId: string | null, options: Options = {}) =>
    item(id, "weapon", { ...options, system: { ammunition: { type: "detachable", families: ["A"], caliber: "5mm", magazineId } } });
  const magazineWith = (id: string, options: Options = {}) =>
    item(id, "magazine", {
      ...options,
      system: {
        storage: {
          type: "magazine",
          ammunition: { s: { weight: { actual: { base: 0.01 }, felt: { base: 0.01 } }, price: { base: 1 } } },
          sequence: [{ ammunitionId: "s", quantity: 30 }],
          pattern: null,
        },
      },
    });

  it("follow their Weapon, ignoring their own stored reference, and can't be moved alone", () => {
    const graph = containmentGraph([container("Case"), container("Other"), rifle("Rifle", "Mag", { in: "Case" }), magazineWith("Mag", { in: "Other" }), magazineWith("Spare", { in: "Other" })]);
    expect(immediateContainer(graph, "Mag")).toBe("Case");
    expect(immediateContents(graph, "Case")).toEqual(["Mag", "Rifle"]);
    expect(immediateContents(graph, "Other")).toEqual(["Spare"]);
    expect(containmentRefusal(graph, "Mag", "Other")).toBe("installed");
    expect(containmentRefusal(graph, "Mag", null)).toBe("installed");
    expect(containmentRefusal(graph, "Spare", "Case")).toBeNull();
  });

  it("count once, with their ammunition, and occupy no Carrying Units of their own", () => {
    const graph = containmentGraph([
      container("Case", { capacity: { weight: null, carryingUnits: 10 } }),
      rifle("Rifle", "Mag", { in: "Case", actual: 4, price: 100, units: 3 }),
      magazineWith("Mag", { actual: 0.5, price: 10, units: 1 }),
      magazineWith("Spare", { in: "Case", actual: 0.5, price: 10, units: 1 }),
    ]);
    const resolved = resolveContainment(graph).containers.get("Case")!;
    // Rifle 4 + installed Mag (0.5 + 30 × 0.01) + loose Spare (0.5 + 0.3).
    expect(resolved.contents.actual).toBeCloseTo(5.6);
    expect(resolved.contents.price).toBe(100 + 40 + 40);
    // The Rifle's footprint includes its installed Magazine; the Spare is loose.
    expect(resolved.contents.carryingUnits).toBe(4);
  });

  it("are carried when their Weapon's outermost Container is", () => {
    const graph = containmentGraph([container("Crate", { carried: false }), rifle("Rifle", "Mag", { in: "Crate" }), magazineWith("Mag", { carried: true }), rifle("Sidearm", "Mag2", { carried: true }), magazineWith("Mag2", { carried: false })]);
    expect(effectiveCarried(graph, "Mag")).toBe(false);
    expect(effectiveCarried(graph, "Mag2")).toBe(true);
  });
});

describe("weight behavior resolution", () => {
  // The handoff's comparison: a 2 kg Container holding 20 kg.
  const resolve = (behavior: ContainerWeightBehavior, equipped = true, contents: Options = { actual: 20 }) => {
    const graph = containmentGraph([container("Bag", { actual: 2, behavior, equipped }), gear("Load", { in: "Bag", ...contents })]);
    return resolveContainment(graph).containers.get("Bag")!;
  };

  it("matches the comparison table", () => {
    expect(resolve({ type: "normal" }).external).toMatchObject({ actual: 22, felt: 22 });
    expect(resolve({ type: "flat", value: 5, when: "equipped" }).external).toMatchObject({ actual: 22, felt: 17 });
    expect(resolve({ type: "percent", value: 50, when: "equipped" }).external).toMatchObject({ actual: 22, felt: 12 });
    expect(resolve({ type: "percent", value: 100, when: "equipped" }).external).toMatchObject({ actual: 22, felt: 2 });
    expect(resolve({ type: "fixed" }).external).toMatchObject({ actual: 2, felt: 2 });
  });

  it("applies equipped-only reductions only while equipped, and always-reductions regardless", () => {
    expect(resolve({ type: "flat", value: 5, when: "equipped" }, false).external).toMatchObject({ actual: 22, felt: 22 });
    expect(resolve({ type: "percent", value: 50, when: "equipped" }, false).external).toMatchObject({ actual: 22, felt: 22 });
    expect(resolve({ type: "percent", value: 50, when: "always" }, false).external).toMatchObject({ actual: 22, felt: 12 });
    expect(resolve({ type: "fixed" }, false).external).toMatchObject({ actual: 2, felt: 2 });
  });

  it("keeps independent Actual and Felt Weight, clamps reductions at zero and never reduces the Container itself", () => {
    const independent = resolve({ type: "normal" }, true, { actual: 20, felt: 8 });
    expect(independent.external).toMatchObject({ actual: 22, felt: 10 });
    const clamped = resolve({ type: "flat", value: 50, when: "equipped" });
    expect(clamped.contents.felt).toBe(0);
    expect(clamped.reduction).toBe(20);
    expect(clamped.external).toMatchObject({ actual: 22, felt: 2 });
    expect(clamped.intrinsic).toMatchObject({ actual: 2, felt: 2 });
  });

  it("measures Weight capacity by contents Actual Weight, whatever the behavior", () => {
    const capacity = { weight: 25, carryingUnits: null };
    const graph = containmentGraph([
      container("Backpack", { actual: 2, equipped: true, behavior: { type: "percent", value: 50, when: "equipped" }, capacity }),
      gear("Load", { in: "Backpack", actual: 20 }),
      container("Holding", { actual: 2, behavior: { type: "fixed" }, capacity: { weight: 50, carryingUnits: null } }),
      gear("Hoard", { in: "Holding", actual: 100 }),
    ]);
    const resolution = resolveContainment(graph);
    expect(resolution.containers.get("Backpack")!.capacity.weight).toMatchObject({ used: 20, limit: 25, exceeded: false, fraction: 0.8 });
    // Fixed doesn't bypass its own capacity, which is advisory.
    expect(resolution.containers.get("Holding")!.capacity.weight).toMatchObject({ used: 100, limit: 50, exceeded: true, excess: 50, fraction: 1 });
  });

  it("resolves the nested example from the inside out", () => {
    const graph = containmentGraph([
      container("Rucksack", { actual: 2, equipped: true, behavior: { type: "percent", value: 50, when: "equipped" } }),
      gear("Ordinary Equipment", { in: "Rucksack", actual: 8 }),
      container("Bag of Holding", { in: "Rucksack", actual: 2, behavior: { type: "fixed" }, capacity: { weight: 50, carryingUnits: null } }),
      gear("Stored Equipment", { in: "Bag of Holding", actual: 100 }),
    ]);
    const resolution = resolveContainment(graph);
    expect(resolution.containers.get("Rucksack")!.external).toMatchObject({ actual: 12, felt: 7 });
    expect(resolution.containers.get("Bag of Holding")!.capacity.weight.used).toBe(100);
    expect(resolution.external("Bag of Holding")).toMatchObject({ actual: 2, felt: 2 });
  });

  it("drops an equipped-only reduction for a stored Container, and keeps always-reductions and Fixed", () => {
    const nested = (behavior: ContainerWeightBehavior) => {
      const graph = containmentGraph([container("Outer"), container("Inner", { in: "Outer", actual: 1, equipped: true, behavior }), gear("Load", { in: "Inner", actual: 10 })]);
      return resolveContainment(graph).external("Inner");
    };
    expect(nested({ type: "percent", value: 50, when: "equipped" })).toMatchObject({ actual: 11, felt: 11 });
    expect(nested({ type: "percent", value: 50, when: "always" })).toMatchObject({ actual: 11, felt: 6 });
    expect(nested({ type: "fixed" })).toMatchObject({ actual: 1, felt: 1 });
  });

  it("explains its Weight with contributions", () => {
    const graph = containmentGraph([
      container("Rucksack", { actual: 2, equipped: true, behavior: { type: "percent", value: 50, when: "equipped" } }),
      gear("Medical Supplies", { in: "Rucksack", actual: 4 }),
      container("Utility Pouch", { in: "Rucksack", actual: 1 }),
      gear("Rations", { in: "Utility Pouch", actual: 7 }),
    ]);
    const breakdown = resolveContainment(graph).containers.get("Rucksack")!.breakdown;
    expect(breakdown.felt).toEqual([
      { label: "Intrinsic Felt Weight", value: 2 },
      { label: "Medical Supplies", value: 4 },
      { label: "Utility Pouch and contents", value: 8 },
      { label: "Reduction (50%)", value: -6 },
    ]);
    const fixed = resolveContainment(containmentGraph([container("Bag", { actual: 2, behavior: { type: "fixed" } }), gear("X", { in: "Bag", actual: 9 })])).containers.get("Bag")!;
    expect(fixed.breakdown.actual).toEqual([{ label: "Empty Container", value: 2 }, { label: "Fixed (9 inside)", value: 0 }]);
  });
});

describe("Carrying Unit capacity", () => {
  it("sums immediate contents, with stack quantities, fractions and nested Containers' own footprint", () => {
    // The handoff's Medium Patrol Pack.
    const graph = containmentGraph([
      container("Patrol Pack", { capacity: { weight: null, carryingUnits: 14 }, behavior: { type: "fixed" } }),
      gear("Standard Magazines", { in: "Patrol Pack", units: 1, quantity: 4 }),
      gear("Medical Kit", { in: "Patrol Pack", units: 3 }),
      gear("Flashlight", { in: "Patrol Pack", units: 1 }),
      gear("Rope", { in: "Patrol Pack", units: 1, quantity: 2 }),
      container("Utility Pouch", { in: "Patrol Pack", units: 3, capacity: { weight: null, carryingUnits: 3 } }),
      gear("Medicine", { in: "Utility Pouch", units: 0.25, quantity: 8 }),
      gear("Spent", { in: "Utility Pouch", units: 5, quantity: 0 }),
    ]);
    const resolution = resolveContainment(graph);
    expect(resolution.containers.get("Patrol Pack")!.capacity.carryingUnits).toMatchObject({ used: 13, limit: 14, exceeded: false });
    expect(resolution.containers.get("Utility Pouch")!.capacity.carryingUnits).toMatchObject({ used: 2, limit: 3 });
    expect(resolution.occupied("Spent")).toBe(0);
  });

  it("is advisory: over capacity is calculated, not refused", () => {
    expect(capacityUse(16.5, 14)).toEqual({ used: 16.5, limit: 14, excess: 2.5, exceeded: true, fraction: 1 });
    expect(capacityUse(3, null)).toEqual({ used: 3, limit: null, excess: 0, exceeded: false, fraction: null });
    // Zero is a limit, distinct from none.
    expect(capacityUse(0, 0)).toMatchObject({ exceeded: false, fraction: 0 });
    expect(capacityUse(1, 0)).toMatchObject({ exceeded: true, excess: 1, fraction: 1 });
    // No floating-point noise at the boundary.
    expect(capacityUse(0.1 + 0.2, 0.3).exceeded).toBe(false);
  });
});

describe("physical accounting", () => {
  const items = [
    container("Backpack", { actual: 2, price: 50 }),
    gear("Radio", { in: "Backpack", actual: 1, price: 200 }),
    container("Bag", { in: "Backpack", actual: 1, price: 1000, behavior: { type: "fixed" } }),
    gear("Gold", { in: "Bag", actual: 10, price: 5000 }),
    container("Crate", { actual: 20, price: 5, carried: false }),
    gear("Spare Parts", { in: "Crate", actual: 30, price: 70, carried: true }),
    gear("Knife", { actual: 0.5, price: 15 }),
  ];
  const resolution = resolveContainment(containmentGraph(items));

  it("includes every descendant's Price once, unaffected by weight behavior", () => {
    expect(resolution.containers.get("Bag")!.inclusive.price).toBe(6000);
    expect(resolution.containers.get("Backpack")!.inclusive.price).toBe(50 + 200 + 6000);
    expect(resolution.containers.get("Backpack")!.breakdown.price.reduce((sum, c) => sum + c.value, 0)).toBe(6250);
  });

  it("counts each object once from the roots, and only carried roots for carried Weight", () => {
    expect(rootTotals(resolution)).toEqual({ actual: 2 + 1 + 1 + 0.5 + 50, felt: 54.5, price: 6250 + 75 + 15 });
    // The uncarried Crate's contents don't count, whatever their own flag.
    expect(rootTotals(resolution, { carriedOnly: true })).toEqual({ actual: 4.5, felt: 4.5, price: 6265 });
    expect(effectiveCarried(resolution.graph, "Spare Parts")).toBe(false);
    expect(effectiveCarried(resolution.graph, "Gold")).toBe(true);
  });

  it("preserves the intrinsic figures alongside the inclusive ones", () => {
    const backpack = resolution.containers.get("Backpack")!;
    expect(backpack.intrinsic).toEqual({ actual: 2, felt: 2, price: 50 });
    expect(backpack.inclusive.actual).toBe(4);
  });
});
