import { describe, expect, it } from "vitest";
import type { ContainerWeightBehavior } from "../../items/container-properties.js";
import { type ContainmentItem, PLAIN_LABELS } from "../../items/containment.js";
import { containerInventoryRows, rootInventoryItems } from "../actors/container-inventory-context.js";
import { containerContext, localizedBreakdownLabels } from "./container-context.js";

type Options = { in?: string | null; actual?: number; units?: number; behavior?: ContainerWeightBehavior; capacity?: { weight: number | null; carryingUnits: number | null }; equipped?: boolean; system?: Record<string, unknown> };

function item(id: string, type: string, options: Options = {}): ContainmentItem {
  const actual = options.actual ?? 0;
  return {
    id,
    type,
    name: id,
    img: `${id}.webp`,
    system: {
      containerId: options.in ?? null,
      carried: true,
      equipped: options.equipped ?? false,
      carryingUnits: options.units ?? 0,
      weight: { actual: { total: actual }, felt: { total: actual } },
      price: { total: 0 },
      ...(type === "container" ? { weightBehavior: options.behavior ?? { type: "normal" }, capacity: options.capacity ?? { weight: null, carryingUnits: null } } : {}),
      ...options.system,
    },
  };
}

const items = [
  item("pack", "container", { actual: 2, capacity: { weight: 10, carryingUnits: 3 } }),
  item("rope", "gear", { in: "pack", actual: 4, units: 2 }),
  item("pouch", "container", { in: "pack", actual: 1, units: 2 }),
  item("coin", "gear", { in: "pouch", actual: 0.5, units: 1 }),
  item("rifle", "weapon", { actual: 3, system: { ammunition: { type: "internal", magazineId: "tube" } } }),
  item("tube", "magazine", { in: "pack" }),
];

// The world's (or a compendium's) Items, not an Actor's.
const world = { owned: false };

describe("containerContext", () => {
  it("lists immediate contents with their figures, and advisory capacity use", () => {
    const context = containerContext("pack", items, PLAIN_LABELS, world);
    expect(context.contents.rows.map((row) => row.id)).toEqual(["pouch", "rope"]);
    expect(context.contents.rows.find((row) => row.id === "pouch")).toMatchObject({ isContainer: true, actual: 1.5, carryingUnits: 2 });
    expect(context.contents.actual).toBe(5.5);
    expect(context.capacity.weight).toMatchObject({ used: 5.5, limit: 10, exceeded: false, percent: 55, hasLimit: true });
    expect(context.capacity.carryingUnits).toMatchObject({ used: 4, exceeded: true, excess: 1, percent: 100 });
    expect(context.capacity.limited).toBe(true);
    expect(context.totals.actual.value).toBe(7.5);
    expect(context.totals.actual.contributions[0]).toEqual({ label: PLAIN_LABELS.intrinsic, value: 2 });
  });

  it("shows no bar for a capacity with no limit, and an empty Container as empty", () => {
    const context = containerContext("pouch", [item("pouch", "container")], PLAIN_LABELS, world);
    expect(context.contents.empty).toBe(true);
    expect(context.capacity.weight.hasLimit).toBe(false);
    // No limit at all: no bars, only the summary.
    expect(context.capacity.limited).toBe(false);
    // A limit of 0 is a limit, distinct from none.
    const zero = containerContext("pouch", [item("pouch", "container", { capacity: { weight: null, carryingUnits: 0 } })], PLAIN_LABELS, world);
    expect(zero.capacity.carryingUnits.hasLimit).toBe(true);
    expect(zero.capacity.limited).toBe(true);
  });

  it("offers each behavior, with the reduction fields only for Flat and Percent", () => {
    const percent = containerContext("bag", [item("bag", "container", { behavior: { type: "percent", value: 50, when: "always" } })], PLAIN_LABELS, world);
    expect(percent.behavior.options.map((option) => [option.type, option.active])).toEqual([["normal", false], ["flat", false], ["percent", true], ["fixed", false]]);
    expect(percent.behavior.reduction).toMatchObject({ type: "percent", value: 50, max: 100, when: { value: "always", always: true } });
    expect(containerContext("bag", [item("bag", "container")], PLAIN_LABELS, world).behavior.reduction).toBeNull();
  });

  it("names why a Container's own reference was ignored", () => {
    expect(containerContext("bag", [item("bag", "container", { in: "bag" })], PLAIN_LABELS, world).diagnosticKey).toBe("DOS100.container.diagnostics.self");
  });

  it("takes contents out of nested and Actor-owned Containers, and deletes stored copies from top-level world or compendium ones", () => {
    // A top-level world or compendium Container: taking out would leave a
    // copy of a definition beside it, so its rows delete.
    expect(containerContext("pack", items, PLAIN_LABELS, world).contents.takeOut).toBe(false);
    // Nested in one, out one level is into the outer Container.
    expect(containerContext("pouch", items, PLAIN_LABELS, world).contents.takeOut).toBe(true);
    // An Actor's: out is into the Inventory, at any depth.
    expect(containerContext("pack", items, PLAIN_LABELS, { owned: true }).contents.takeOut).toBe(true);
    // A Container whose own reference is invalid is shown at the top level, and treated as such.
    expect(containerContext("bag", [item("bag", "container", { in: "missing" })], PLAIN_LABELS, world).contents.takeOut).toBe(false);
  });

  it("builds breakdown labels in the reader's language", () => {
    const labels = localizedBreakdownLabels((key, data) => `${key}${data ? JSON.stringify(data) : ""}`, String);
    expect(labels.reduction({ type: "flat", value: 5, when: "equipped" })).toBe('DOS100.container.breakdown.reduction{"label":"5 kgs, DOS100.container.breakdown.reductionEquipped"}');
    expect(labels.withContents("Pack")).toBe('DOS100.container.breakdown.withContents{"name":"Pack"}');
  });
});

describe("containerInventoryRows", () => {
  it("lists root Containers, expanding only those asked for, depth-first", () => {
    expect(containerInventoryRows(items, new Set()).map((row) => row.id)).toEqual(["pack"]);
    const rows = containerInventoryRows(items, new Set(["pack", "pouch"]));
    expect(rows.map((row) => [row.id, row.depth])).toEqual([["pack", 0], ["pouch", 1], ["coin", 2], ["rope", 1]]);
    expect(rows[0]).toMatchObject({ hasContents: true, expanded: true, stored: false, dropContainerId: "pack", overCapacity: true, actual: 7.5 });
    expect(rows.find((row) => row.id === "rope")).toMatchObject({ stored: true, dropContainerId: "pack", carryingUnits: 2 });
  });

  it("keeps stored Items out of the top-level type tables", () => {
    const skill = { id: "s", type: "skill", name: "s", system: {} };
    expect(rootInventoryItems([...items, skill]).map((i) => i.id).sort()).toEqual(["pack", "rifle", "s", "tube"]);
  });
});
