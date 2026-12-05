import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { effectiveQuantity, occupiedCarryingUnits } from "./carrying-units.js";
import {
  CONTAINER_WEIGHT_BEHAVIORS,
  type ContainerWeightBehavior,
  DEFAULT_CONTAINER_CAPACITY,
  INITIAL_REDUCTION,
  REDUCTION_CONDITIONS,
  feltReduction,
  isContainerWeightBehaviorType,
  reductionApplies,
  replaceWeightBehavior,
  weightBehaviorErrors,
} from "./container-properties.js";
import { PHYSICAL_ITEM_TYPES } from "./physical-item.js";
import { FakeField, FakeSchemaField, fake, installFakeFoundryFields } from "../../test-support/fake-fields.js";

const en = JSON.parse(readFileSync("src/lang/en.json", "utf8")) as unknown;
const hasKey = (key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en) !== undefined;

let container: typeof import("./container.js");
let physical: typeof import("./physical-item.js");
let gear: typeof import("./gear.js");
let weapon: typeof import("./weapon.js");
let magazine: typeof import("./magazine.js");
let ammunition: typeof import("./ammunition.js");
let armor: typeof import("./armor.js");

beforeAll(async () => {
  installFakeFoundryFields();
  container = await import("./container.js");
  physical = await import("./physical-item.js");
  gear = await import("./gear.js");
  weapon = await import("./weapon.js");
  magazine = await import("./magazine.js");
  ammunition = await import("./ammunition.js");
  armor = await import("./armor.js");
});

function schema(): Record<string, FakeField> {
  return container.ContainerDataModel.defineSchema() as unknown as Record<string, FakeField>;
}

function validates(field: FakeField, value: unknown): boolean {
  try {
    (field.options["validate"] as (value: unknown) => void)(value);
    return true;
  } catch {
    return false;
  }
}

describe("shared physical fields", () => {
  it("give every physical type a null containment reference and zero, fractional Carrying Units", () => {
    const fields = physical.physicalItemFields() as unknown as Record<string, FakeField>;
    expect(fields["containerId"]!.options).toMatchObject({ required: true, nullable: true, blank: false, initial: null });
    // Not integer: fractional Carrying Units are authorable.
    expect(fields["carryingUnits"]!.options).toMatchObject({ required: true, nullable: false, initial: 0, min: 0 });
    expect(fields["carryingUnits"]!.options["integer"]).toBeUndefined();
    for (const model of [gear.GearDataModel, weapon.WeaponDataModel, magazine.MagazineDataModel, ammunition.AmmunitionDataModel, armor.ArmorDataModel, container.ContainerDataModel]) {
      const own = model.defineSchema() as unknown as Record<string, FakeField>;
      expect(own["containerId"]).toBeDefined();
      expect(own["carryingUnits"]).toBeDefined();
    }
    expect([...PHYSICAL_ITEM_TYPES].sort()).toEqual(["ammunition", "armor", "container", "gear", "magazine", "weapon"]);
  });
});

describe("carrying units", () => {
  it("resolves the effective quantity shared with Weight and Price", () => {
    expect(effectiveQuantity("ammunition", { quantity: 30 })).toBe(30);
    expect(effectiveQuantity("gear", { stacking: { type: "stack", quantity: 8 } })).toBe(8);
    expect(effectiveQuantity("gear", { stacking: { type: "stack", quantity: 0 } })).toBe(0);
    expect(effectiveQuantity("gear", { stacking: { type: "individual" } })).toBe(1);
    for (const type of ["weapon", "magazine", "armor", "container"]) expect(effectiveQuantity(type, {})).toBe(1);
  });

  it("multiplies the authored per-object value by the objects represented", () => {
    // The handoff's examples.
    expect(occupiedCarryingUnits("magazine", { carryingUnits: 0.5 })).toBe(0.5);
    expect(occupiedCarryingUnits("gear", { carryingUnits: 0.25, stacking: { type: "stack", quantity: 8 } })).toBe(2);
    expect(occupiedCarryingUnits("gear", { carryingUnits: 1, stacking: { type: "stack", quantity: 3 } })).toBe(3);
    expect(occupiedCarryingUnits("gear", { carryingUnits: 3, stacking: { type: "individual" } })).toBe(3);
    // An exhausted stack occupies nothing; a default Item occupies nothing.
    expect(occupiedCarryingUnits("gear", { carryingUnits: 1, stacking: { type: "stack", quantity: 0 } })).toBe(0);
    expect(occupiedCarryingUnits("weapon", {})).toBe(0);
    expect(occupiedCarryingUnits("ammunition", { carryingUnits: 0.01, quantity: 300 })).toBeCloseTo(3);
  });
});

describe("Container model", () => {
  it("composes the Action-bearing and physical structures, with no quantity", () => {
    const fields = schema();
    for (const key of ["description", "tags", "identifier", "changes", "grants", "actions", "carried", "equipped", "weight", "price", "containerId", "carryingUnits"]) {
      expect(fields[key], key).toBeDefined();
    }
    expect(fields["quantity"]).toBeUndefined();
    expect(fields["stacking"]).toBeUndefined();
    expect(fields["nickname"]!.options).toMatchObject({ required: true, initial: "" });
  });

  it("has mandatory Breakpoints, defaulting to 200/200", () => {
    const breakpoints = fake<FakeSchemaField>(schema()["breakpoints"]);
    expect(breakpoints.fields["value"]!.options).toMatchObject({ initial: 200, integer: true, min: 0 });
    expect(breakpoints.fields["max"]!.options).toMatchObject({ initial: 200, integer: true, min: 0 });
    expect(breakpoints.options["nullable"]).toBeUndefined();
  });

  it("has two independently nullable, nonnegative capacities that default to no limit", () => {
    const capacity = fake<FakeSchemaField>(schema()["capacity"]);
    for (const key of ["weight", "carryingUnits"]) {
      expect(capacity.fields[key]!.options).toMatchObject({ required: true, nullable: true, initial: null, min: 0 });
      expect(capacity.fields[key]!.options["integer"]).toBeUndefined();
    }
    expect(DEFAULT_CONTAINER_CAPACITY).toEqual({ weight: null, carryingUnits: null });
  });

  it("defaults to Normal weight behavior and validates the union", () => {
    const field = schema()["weightBehavior"]!;
    expect((field.options["initial"] as () => unknown)()).toEqual({ type: "normal" });
    expect(validates(field, { type: "normal" })).toBe(true);
    expect(validates(field, { type: "fixed" })).toBe(true);
    expect(validates(field, { type: "flat", value: 5, when: "equipped" })).toBe(true);
    expect(validates(field, { type: "percent", value: 100, when: "always" })).toBe(true);
    expect(validates(field, { type: "bogus" })).toBe(false);
  });
});

describe("weight behavior", () => {
  it("accepts each variant with exactly its own fields", () => {
    expect(weightBehaviorErrors({ type: "normal" })).toEqual([]);
    expect(weightBehaviorErrors({ type: "fixed" })).toEqual([]);
    expect(weightBehaviorErrors({ type: "flat", value: 0, when: "equipped" })).toEqual([]);
    expect(weightBehaviorErrors({ type: "flat", value: 12.5, when: "always" })).toEqual([]);
    expect(weightBehaviorErrors({ type: "percent", value: 0, when: "always" })).toEqual([]);
    expect(weightBehaviorErrors({ type: "percent", value: 100, when: "equipped" })).toEqual([]);
  });

  it("rejects invalid discriminators, leftover fields and out-of-range parameters", () => {
    expect(weightBehaviorErrors(null)).not.toEqual([]);
    expect(weightBehaviorErrors([])).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "heavy" })).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "normal", value: 5 })).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "fixed", when: "always" })).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "flat", value: -1, when: "equipped" })).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "flat", value: Number.NaN, when: "equipped" })).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "flat", value: 5 })).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "percent", value: 101, when: "equipped" })).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "percent", value: 50, when: "worn" })).not.toEqual([]);
    expect(weightBehaviorErrors({ type: "percent", value: 50, when: "equipped", extra: 1 })).not.toEqual([]);
  });

  it("replaces the previous variant whole when the discriminator changes", () => {
    const percent: ContainerWeightBehavior = { type: "percent", value: 30, when: "always" };
    expect(replaceWeightBehavior(percent, "normal")).toEqual({ type: "normal" });
    expect(replaceWeightBehavior(percent, "fixed")).toEqual({ type: "fixed" });
    // A newly chosen reduction starts fresh and applies when equipped.
    expect(replaceWeightBehavior(percent, "flat")).toEqual({ type: "flat", value: INITIAL_REDUCTION.flat, when: "equipped" });
    expect(replaceWeightBehavior({ type: "normal" }, "percent")).toEqual({ type: "percent", value: INITIAL_REDUCTION.percent, when: "equipped" });
    // Choosing the current variant keeps it.
    expect(replaceWeightBehavior(percent, "percent")).toBe(percent);
    // Every replacement is itself valid.
    for (const type of ["normal", "flat", "percent", "fixed"] as const) expect(weightBehaviorErrors(replaceWeightBehavior(percent, type))).toEqual([]);
    expect(isContainerWeightBehaviorType("percent")).toBe(true);
    expect(isContainerWeightBehaviorType("constructor")).toBe(false);
  });

  it("applies a reduction by its condition, never below zero", () => {
    const flat: ContainerWeightBehavior = { type: "flat", value: 5, when: "equipped" };
    const percent: ContainerWeightBehavior = { type: "percent", value: 50, when: "equipped" };
    const always: ContainerWeightBehavior = { type: "percent", value: 50, when: "always" };
    expect(reductionApplies(flat, true)).toBe(true);
    expect(reductionApplies(flat, false)).toBe(false);
    expect(reductionApplies(always, false)).toBe(true);
    expect(reductionApplies({ type: "fixed" }, true)).toBe(false);
    expect(feltReduction(flat, 20, true)).toBe(5);
    expect(feltReduction(flat, 20, false)).toBe(0);
    expect(feltReduction(flat, 3, true)).toBe(3);
    expect(feltReduction(percent, 20, true)).toBe(10);
    expect(feltReduction({ type: "percent", value: 100, when: "equipped" }, 20, true)).toBe(20);
    expect(feltReduction(always, 20, false)).toBe(10);
    expect(feltReduction({ type: "normal" }, 20, true)).toBe(0);
  });

  it("has a label for every variant and condition", () => {
    for (const { labelKey, hintKey } of Object.values(CONTAINER_WEIGHT_BEHAVIORS)) {
      expect(hasKey(labelKey), labelKey).toBe(true);
      expect(hasKey(hintKey), hintKey).toBe(true);
    }
    for (const { labelKey } of Object.values(REDUCTION_CONDITIONS)) expect(hasKey(labelKey), labelKey).toBe(true);
    expect(hasKey("TYPES.Item.container")).toBe(true);
  });
});
