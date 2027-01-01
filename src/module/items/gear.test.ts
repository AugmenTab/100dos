import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  type ActionData,
  type Actions,
  type ChargeCost,
  type QuantityActionsPoolUses,
  USAGE_PERIODS,
  actionDataErrors,
  actionsPoolUsesErrors,
  changeSharedUsagePeriod,
  resolvedChargeCost,
  sharedUsagePeriods,
  shouldRecharge,
  usesMaximum,
} from "./action.js";
import { ACTION_USE_REFUSALS, planActionUse } from "./action-use.js";
import { breakpointCondition, breakpointsMaxUpdate } from "./breakpoints.js";
import {
  type GearStacking,
  adjustedQuantity,
  convertStacking,
  exhaustionAdjustment,
  gearJointErrors,
  gearQuantity,
  gearStackingErrors,
  isExhausted,
  stackingConversionError,
  weaponJointErrors,
  weaponStackingError,
} from "./gear-stacking.js";
import { derivePhysical } from "./physical-item.js";
import { displayName } from "../display-name.js";
import { duplicateData, gearRows } from "../sheets/actors/weapon-inventory-context.js";
import { gearContext } from "../sheets/items/gear-context.js";
import { FakeField, FakeSchemaField, fake, installFakeFoundryFields } from "../../test-support/fake-fields.js";

const en = JSON.parse(readFileSync("src/lang/en.json", "utf8")) as unknown;
const hasKey = (key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en) !== undefined;

// Schema modules read foundry.data.fields at load, so they are imported
// once the fake fields are installed.
let gear: typeof import("./gear.js");
let action: typeof import("./action.js");

beforeAll(async () => {
  installFakeFoundryFields();
  gear = await import("./gear.js");
  action = await import("./action.js");
});

function schema(): Record<string, FakeField> {
  return gear.GearDataModel.defineSchema() as unknown as Record<string, FakeField>;
}

// A field's validate option, as Foundry calls it: throws on invalid data.
function validates(field: FakeField, value: unknown): boolean {
  try {
    (field.options["validate"] as (value: unknown) => void)(value);
    return true;
  } catch {
    return false;
  }
}

const stack = (quantity: number): GearStacking => ({ type: "stack", quantity });
const individual: GearStacking = { type: "individual" };

const cost = (value: number, formula = ""): ChargeCost => ({ value, formula, perAttack: false });

function act(id: string, uses: Partial<ActionData["uses"]> = {}, activation: ActionData["activation"]["type"] = "full"): ActionData {
  return {
    id,
    img: "",
    name: id,
    identifier: id,
    type: "other",
    description: "",
    activation: { type: activation, cost: null },
    target: "",
    range: { type: "none" },
    area: "",
    duration: { type: "na", value: "" },
    concentration: false,
    dismissible: false,
    uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: cost(0), actionCost: cost(0), ...uses },
    notes: { effectNotes: [], footnotes: [] },
    opposedTest: { options: [], targetFailureEffect: null },
  };
}

function actions(uses: QuantityActionsPoolUses, ...items: ActionData[]): Actions<QuantityActionsPoolUses> {
  return { uses, items: Object.fromEntries(items.map((a) => [a.id, a])), pinned: false, notes: { effectNotes: [], footnotes: [] } };
}

// The Medical Supplies of the Phase 04 handoff: a Single pool, Actions
// costing one, three and nothing.
const medical = () =>
  actions(
    { per: "single" },
    act("dress", { itemCost: cost(0, "1") }),
    act("treat", { itemCost: cost(0, "3") }),
    act("inspect"),
  );

describe("Gear composition", () => {
  it("composes the shared Action-bearing and physical fields, with an identity and mandatory Breakpoints", () => {
    const fields = schema();
    for (const shared of ["description", "tags", "identifier", "changes", "grants", "actions", "carried", "equipped", "weight", "price"]) {
      expect(Object.keys(fields)).toContain(shared);
    }
    expect(Object.keys(fields)).toEqual(expect.arrayContaining(["stacking", "breakpoints"]));
    // No placeholder quantity of its own: a stack's quantity is its identity's.
    expect(Object.keys(fields)).not.toContain("quantity");
    // Only Weapons and Armor have a nickname, for the Combat tab.
    expect(Object.keys(fields)).not.toContain("nickname");
    const breakpoints = fake<FakeSchemaField>(fields["breakpoints"]).fields;
    expect(breakpoints["value"]!.options).toMatchObject({ initial: 200, integer: true, min: 0 });
    expect(breakpoints["max"]!.options).toMatchObject({ initial: 200, integer: true, min: 0 });
  });

  it("defaults to an individual object, and validates its identity", () => {
    const stacking = schema()["stacking"]!;
    expect((stacking.options["initial"] as () => unknown)()).toEqual({ type: "individual" });
    expect(validates(stacking, individual)).toBe(true);
    expect(validates(stacking, stack(0))).toBe(true);
    expect(validates(stacking, stack(12))).toBe(true);
    // An individual object has no quantity; a stack's is a nonnegative integer.
    expect(gearStackingErrors({ type: "individual", quantity: 1 })).not.toEqual([]);
    expect(gearStackingErrors({ type: "stack" })).not.toEqual([]);
    expect(gearStackingErrors(stack(-1))).not.toEqual([]);
    expect(gearStackingErrors(stack(1.5))).not.toEqual([]);
    expect(gearStackingErrors({ type: "pile", quantity: 2 })).not.toEqual([]);
    expect(gearStackingErrors(null)).not.toEqual([]);
  });

  it("gives its shared pool the quantity-backed shape, starting unlimited", () => {
    const uses = fake<FakeSchemaField>(schema()["actions"]).fields["uses"]!;
    expect((uses.options["initial"] as () => unknown)()).toEqual({ per: "unlimited", value: 0, max: 0, formula: "" });
    expect(validates(uses, { per: "single" })).toBe(true);
    expect(validates(uses, { per: "day", value: 2, max: 3, formula: "3" })).toBe(true);
    // Single stores no charges, and an ordinary pool keeps all of its own.
    expect(validates(uses, { per: "single", value: 10, max: 10, formula: "" })).toBe(false);
    expect(validates(uses, { per: "day" })).toBe(false);
    expect(validates(uses, { per: "weekly", value: 0, max: 0, formula: "" })).toBe(false);
  });

  it("keeps every other type's pool ordinary: its period can't be Single", () => {
    const uses = fake<FakeSchemaField>(action.actionsField()).fields["uses"]!;
    const per = fake<FakeSchemaField>(uses).fields["per"]!;
    expect(per.options["choices"]).toEqual(Object.keys(USAGE_PERIODS));
    expect(per.options["choices"]).not.toContain("single");
    expect(actionsPoolUsesErrors({ per: "single" }, "uses", { quantityBacked: false })).not.toEqual([]);
  });
});

describe("Gear identity", () => {
  it("counts an individual object as one and a stack as its quantity", () => {
    expect(gearQuantity(individual)).toBe(1);
    expect(gearQuantity(stack(4))).toBe(4);
    expect(gearQuantity(stack(0))).toBe(0);
    expect(isExhausted(stack(0))).toBe(true);
    expect(isExhausted(stack(1))).toBe(false);
    expect(isExhausted(individual)).toBe(false);
  });

  it("converts without creating or discarding objects", () => {
    const ordinary = { per: "unlimited" } as const;
    // Becoming a stack makes a stack of one.
    expect(stackingConversionError(individual, "stack", ordinary)).toBeNull();
    expect(convertStacking(individual, "stack")).toEqual(stack(1));
    // Only a stack of exactly one becomes an individual object.
    expect(stackingConversionError(stack(1), "individual", ordinary)).toBeNull();
    expect(convertStacking(stack(1), "individual")).toEqual(individual);
    expect(stackingConversionError(stack(3), "individual", ordinary)).toBe("DOS100.gear.errors.individualMultiple");
    expect(stackingConversionError(stack(0), "individual", ordinary)).toBe("DOS100.gear.errors.individualExhausted");
    // A Single pool must be left first, whatever the quantity.
    expect(stackingConversionError(stack(1), "individual", { per: "single" })).toBe("DOS100.gear.errors.individualSingleUse");
    // Converting to the current identity changes nothing.
    expect(convertStacking(stack(5), "stack")).toEqual(stack(5));
    for (const key of ["individualMultiple", "individualExhausted", "individualSingleUse"]) expect(hasKey(`DOS100.gear.errors.${key}`), key).toBe(true);
  });

  it("presents the identity toggle with its current mode and any refusal", () => {
    const toggle = (stacking: GearStacking, per: QuantityActionsPoolUses["per"] = "unlimited") =>
      gearContext({ stacking, actions: { uses: per === "single" ? { per } : { per, value: 0, max: 0, formula: "" } } }).stacking;
    expect(toggle(individual)).toMatchObject({ type: "individual", stack: false, target: "stack", icon: "fa-cube", blockedKey: null });
    expect(toggle(stack(1))).toMatchObject({ type: "stack", stack: true, target: "individual", icon: "fa-cubes-stacked", blockedKey: null });
    expect(toggle(stack(2)).blockedKey).toBe("DOS100.gear.errors.individualMultiple");
    expect(toggle(stack(1), "single").blockedKey).toBe("DOS100.gear.errors.individualSingleUse");
    for (const t of [toggle(individual), toggle(stack(1))]) {
      for (const key of [t.labelKey, t.hintKey]) expect(hasKey(key), key).toBe(true);
    }
  });

  it("adjusts a stack's quantity from the Inventory, never below zero, and never an individual object's", () => {
    expect(adjustedQuantity(stack(2), 1)).toBe(3);
    expect(adjustedQuantity(stack(1), -1)).toBe(0);
    expect(adjustedQuantity(stack(0), -1)).toBe(0);
    expect(adjustedQuantity(individual, 1)).toBeNull();
  });

  it("copies a stack as an independent document with its represented quantity", () => {
    const source = {
      _id: "original",
      name: "Rations",
      type: "gear",
      system: { stacking: stack(10), equipped: true },
      flags: { "100dos": { childItemIds: ["child"], supplementItemIds: ["supp"], grantedBy: "parent" } },
    };
    const copy = duplicateData("gear", source, "Rations (Copy)", "Actor.a.Item.original", "100dos") as typeof source;
    expect(copy._id).toBeUndefined();
    expect(copy.name).toBe("Rations (Copy)");
    expect(copy.system.stacking).toEqual(stack(10));
    expect(copy.flags["100dos"]).toBeUndefined();
    // The original is untouched.
    expect(source.flags["100dos"].childItemIds).toEqual(["child"]);
    // Gear is shown by its formal name.
    expect(displayName(copy)).toBe("Rations (Copy)");
  });

  it("lists Gear rows by name with a stack's quantity and its exhaustion", () => {
    const physical = { carried: true, equipped: false, weight: { actual: { total: 0 }, felt: { total: 0 } } };
    const rows = gearRows([
      { id: "b", name: "Rope", img: "", type: "gear", system: { ...physical, stacking: stack(4) } },
      { id: "a", name: "Laptop", img: "", type: "gear", system: { ...physical, stacking: individual } },
      { id: "c", name: "Bandages", img: "", type: "gear", system: { ...physical, stacking: stack(0) } },
      { id: "d", name: "Rifle", img: "", type: "weapon", system: physical },
    ]);
    expect(rows.map((r) => [r.name, r.quantity, r.exhausted])).toEqual([
      ["Bandages", 0, true],
      ["Laptop", null, false],
      ["Rope", 4, false],
    ]);
  });
});

describe("Weapon identity", () => {
  const none = { type: "none" };
  const detachable = { type: "detachable" };

  it("lets any Weapon with no ammunition stack, whatever it is, and never one with a Magazine of its own", () => {
    expect(weaponJointErrors({ stacking: stack(6), ammunition: none })).toEqual([]);
    expect(weaponJointErrors({ stacking: individual, ammunition: detachable })).toEqual([]);
    for (const type of ["internal", "detachable"]) expect(weaponJointErrors({ stacking: stack(1), ammunition: { type } })).toHaveLength(1);
    // Gear's own rules hold too: an exhausted stack can't be equipped.
    expect(weaponJointErrors({ stacking: stack(0), ammunition: none, equipped: true })).toHaveLength(1);
    // An alpha.1 Weapon has no stacking stored: an individual one.
    expect(weaponJointErrors({ ammunition: detachable })).toEqual([]);
  });

  it("says which change would break the rule, whichever of the two it is", () => {
    expect(weaponStackingError(individual, { stacking: stack(1), ammunition: detachable })).toBe("DOS100.weapon.errors.stackAmmunition");
    expect(weaponStackingError(stack(6), { stacking: stack(6), ammunition: detachable })).toBe("DOS100.weapon.errors.ammunitionStack");
    expect(weaponStackingError(stack(1), { stacking: individual, ammunition: detachable })).toBeNull();
    expect(weaponStackingError(individual, { stacking: stack(1), ammunition: none })).toBeNull();
    for (const key of ["stackAmmunition", "ammunitionStack"]) expect(hasKey(`DOS100.weapon.errors.${key}`), key).toBe(true);
  });

  it("presents the same toggle as Gear, refused while the Weapon takes ammunition or the stack isn't one", () => {
    const uses = { per: "unlimited", value: 0, max: 0, formula: "" } as const;
    const blocked = (stacking: GearStacking, ammunition: { type: string }) => gearContext({ stacking, actions: { uses }, ammunition }).stacking.blockedKey;
    expect(blocked(individual, none)).toBeNull();
    expect(blocked(individual, detachable)).toBe("DOS100.weapon.errors.stackAmmunition");
    expect(blocked(stack(1), none)).toBeNull();
    expect(blocked(stack(6), none)).toBe("DOS100.gear.errors.individualMultiple");
    expect(blocked(stack(0), none)).toBe("DOS100.gear.errors.individualExhausted");
  });
});

describe("Gear physical properties", () => {
  function derived(stacking: GearStacking, actual: number, felt: number, price: number) {
    const system = {
      weight: { actual: { base: actual, each: 0, total: 0, contributions: [] }, felt: { base: felt, each: 0, total: 0, contributions: [] } },
      price: { base: price, each: 0, total: 0, contributions: [] },
    };
    derivePhysical(system, gearQuantity(stacking));
    return system;
  }

  it("derives totals from the effective quantity, per the handoff's examples", () => {
    expect(derived(individual, 2, 2, 800).weight.actual.total).toBe(2);
    expect(derived(individual, 2, 2, 800).price.total).toBe(800);
    expect(derived(stack(4), 0.5, 0.5, 3).weight.actual.total).toBe(2);
    expect(derived(stack(4), 0.5, 0.5, 3).price.total).toBe(12);
    expect(derived(stack(10), 0.75, 0.75, 1).weight.actual.total).toBe(7.5);
    const exhausted = derived(stack(0), 0.25, 0.25, 5);
    expect([exhausted.weight.actual.total, exhausted.weight.felt.total, exhausted.price.total]).toEqual([0, 0, 0]);
    // The per-unit figures stay authored.
    expect(exhausted.weight.actual.each).toBe(0.25);
  });

  it("keeps actual and felt Weight independent", () => {
    const pack = derived(stack(2), 3, 1, 0);
    expect(pack.weight.actual.total).toBe(6);
    expect(pack.weight.felt.total).toBe(2);
  });

  it("uses the shared Breakpoints condition and maximum authoring, per member of a stack", () => {
    expect(breakpointCondition({ value: 200, max: 200 })).toBe("intact");
    expect(breakpointCondition({ value: 140, max: 200 })).toBe("cracked");
    expect(breakpointsMaxUpdate({ value: 200, max: 200 }, 50)).toEqual({ value: 50, max: 50 });
    expect(breakpointsMaxUpdate({ value: 140, max: 200 }, 300)).toEqual({ value: 140, max: 300 });
  });
});

describe("Single-use resources", () => {
  it("offers Single only to a quantity-backed pool, never to an Action's own", () => {
    expect(Object.keys(sharedUsagePeriods(true))).toContain("single");
    expect(Object.keys(sharedUsagePeriods(false))).not.toContain("single");
    expect(Object.keys(USAGE_PERIODS)).not.toContain("single");
    expect(actionDataErrors({ uses: { per: "single" } }, "a", { onWeapon: false })).toEqual(["a.uses.per is invalid"]);
    expect(actionDataErrors({ uses: { per: "day" } }, "a", { onWeapon: false })).toEqual([]);
    expect(hasKey(sharedUsagePeriods(true).single!)).toBe(true);
  });

  it("refuses Single on an individual object, which has no quantity", () => {
    expect(gearJointErrors({ stacking: individual, actions: { uses: { per: "single" } } })).toHaveLength(1);
    expect(gearJointErrors({ stacking: stack(3), actions: { uses: { per: "single" } } })).toEqual([]);
    expect(gearJointErrors({ stacking: individual, actions: { uses: { per: "day" } } })).toEqual([]);
  });

  it("resolves costs and maxima from their formulas in the Actor's scope, never falling back to the stored number", () => {
    const scope = new Map([["str.mod", 5]]);
    expect([cost(0, "3"), cost(0, " 1 "), cost(2, ""), cost(0, "@str.mod - 3")].map((c) => resolvedChargeCost(c, scope))).toEqual([3, 1, 2, 2]);
    // Unknown, unavailable without an Actor, negative or fractional: refused.
    expect([resolvedChargeCost(cost(2, "@level"), scope), resolvedChargeCost(cost(2, "@str.mod")), resolvedChargeCost(cost(0, "-1")), resolvedChargeCost(cost(0, "@str.mod / 2"), scope)]).toEqual([null, null, null, null]);
    expect(resolvedChargeCost(undefined)).toBe(0);

    const max = (formula: string) => usesMaximum({ max: 4, formula }, scope);
    expect([max(""), max("3"), max("@str.mod / 2"), max("@str.mod - 9"), max("@level"), max("2 +")]).toEqual([4, 3, 2, 0, null, null]);
    expect(usesMaximum({ max: 4, formula: "@str.mod" })).toBeNull();
  });

  it("uses an Action by its cost's formula, and ignores one left on an unlimited pool", () => {
    const scope = new Map([["str.mod", 5]]);
    const rage = actions({ per: "day", value: 6, max: 0, formula: "6" }, act("rage", { itemCost: cost(0, "@str.mod"), actionCost: cost(0, "nonsense") }));
    expect(planActionUse(rage, "rage", null, true, scope)).toEqual({ type: "use", updates: { "system.actions.uses.value": 1 } });
    expect(planActionUse(rage, "rage", null)).toEqual({ type: "refused", reason: "invalidCost" });
  });

  it("consumes quantity with no other counter, exactly to zero", () => {
    // Handoff walkthrough: 10 → 9 → 6, refused at 3 for nothing, then 3 → 0.
    expect(planActionUse(medical(), "dress", stack(10))).toEqual({ type: "use", updates: { "system.stacking.quantity": 9 } });
    expect(planActionUse(medical(), "treat", stack(9))).toEqual({ type: "use", updates: { "system.stacking.quantity": 6 } });
    expect(planActionUse(medical(), "treat", stack(2))).toEqual({ type: "refused", reason: "exhausted" });
    expect(planActionUse(medical(), "treat", stack(3))).toEqual({ type: "use", updates: { "system.stacking.quantity": 0 } });
    // A zero cost spends nothing.
    expect(planActionUse(medical(), "inspect", stack(3))).toEqual({ type: "use", updates: {} });
  });

  it("refuses every Action of an exhausted stack, and replenishing restores them", () => {
    expect(planActionUse(medical(), "dress", stack(0))).toEqual({ type: "refused", reason: "depleted" });
    expect(planActionUse(medical(), "inspect", stack(0))).toEqual({ type: "refused", reason: "depleted" });
    expect(planActionUse(medical(), "dress", stack(5))).toEqual({ type: "use", updates: { "system.stacking.quantity": 4 } });
  });

  it("refuses invalid costs and an impossible Single pool, ignoring passive or missing Actions", () => {
    const bad = actions({ per: "single" }, act("neg", { itemCost: cost(0, "-1") }), act("half", { itemCost: cost(0, "0.5") }), act("passive", {}, "passive"));
    expect(planActionUse(bad, "neg", stack(5))).toEqual({ type: "refused", reason: "invalidCost" });
    expect(planActionUse(bad, "half", stack(5))).toEqual({ type: "refused", reason: "invalidCost" });
    expect(planActionUse(bad, "passive", stack(5))).toEqual({ type: "ignored" });
    expect(planActionUse(bad, "missing", stack(5))).toEqual({ type: "ignored" });
    expect(planActionUse(medical(), "dress", individual)).toEqual({ type: "refused", reason: "unsupported" });
    expect(planActionUse(medical(), "dress", null)).toEqual({ type: "refused", reason: "unsupported" });
    for (const key of Object.values(ACTION_USE_REFUSALS)) expect(hasKey(key), key).toBe(true);
  });

  it("refuses an unavailable Item's Action before spending anything", () => {
    const ability = actions({ per: "encounter", value: 2, max: 2, formula: "2" }, act("strike", { itemCost: cost(1) }));
    expect(planActionUse(ability, "strike", null, false)).toEqual({ type: "refused", reason: "unavailable" });
    // A depleted stack still says why it's depleted.
    expect(planActionUse(medical(), "dress", stack(0), false)).toEqual({ type: "refused", reason: "depleted" });
  });

  it("checks the Action's own pool before spending anything", () => {
    const limited = actions({ per: "single" }, act("flare", { per: "day", value: 0, max: 1, itemCost: cost(0, "1"), actionCost: cost(1) }));
    expect(planActionUse(limited, "flare", stack(1))).toEqual({ type: "refused", reason: "exhausted" });
    const ready = actions({ per: "single" }, act("flare", { per: "day", value: 1, max: 1, itemCost: cost(0, "1"), actionCost: cost(1) }));
    // One coherent update: the quantity and the Action's own charge together.
    expect(planActionUse(ready, "flare", stack(1))).toEqual({
      type: "use",
      updates: { "system.stacking.quantity": 0, "system.actions.items.flare.uses.value": 0 },
    });
  });

  it("refuses charges that would change every member of a multi-object stack", () => {
    // Spending one flashlight's shared charge would drain all three.
    const flashlights = actions({ per: "charges", value: 10, max: 10, formula: "10" }, act("shine", { itemCost: cost(1) }));
    expect(planActionUse(flashlights, "shine", stack(3))).toEqual({ type: "refused", reason: "separateFirst" });
    expect(planActionUse(flashlights, "shine", stack(1))).toEqual({ type: "use", updates: { "system.actions.uses.value": 9 } });
    expect(planActionUse(flashlights, "shine", individual)).toEqual({ type: "use", updates: { "system.actions.uses.value": 9 } });
    // Likewise a Single use that would also spend an Action's own charge.
    const both = actions({ per: "single" }, act("flare", { per: "day", value: 1, max: 1, itemCost: cost(0, "1"), actionCost: cost(1) }));
    expect(planActionUse(both, "flare", stack(4))).toEqual({ type: "refused", reason: "separateFirst" });
    // Pure quantity consumption removes equivalent members: always fine.
    expect(planActionUse(medical(), "dress", stack(4)).type).toBe("use");
  });

  it("keeps ordinary uses for Items with no identity", () => {
    const ability = actions({ per: "encounter", value: 2, max: 2, formula: "2" }, act("strike", { per: "day", value: 1, max: 1, itemCost: cost(1), actionCost: cost(1) }));
    expect(planActionUse(ability, "strike", null)).toEqual({
      type: "use",
      updates: { "system.actions.uses.value": 1, "system.actions.items.strike.uses.value": 0 },
    });
    const drained = actions({ per: "encounter", value: 0, max: 2, formula: "2" }, act("strike", { itemCost: cost(1) }));
    expect(planActionUse(drained, "strike", null)).toEqual({ type: "refused", reason: "exhausted" });
  });

  it("never recharges quantity", () => {
    for (const trigger of ["encounter", "day", "hour", "minute"] as const) expect(shouldRecharge(trigger, "single")).toBe(false);
    expect(shouldRecharge("day", "day")).toBe(true);
  });

  it("switches usage periods without consuming or creating objects", () => {
    const day = { per: "day", value: 2, max: 3, formula: "3" } as const;
    // Into Single: no charges kept.
    expect(changeSharedUsagePeriod(day, "single")).toEqual({ per: "single" });
    // Out of Single: a fresh ordinary pool, never the quantity as charges.
    expect(changeSharedUsagePeriod({ per: "single" }, "charges")).toEqual({ per: "charges", value: 0, max: 0, formula: "" });
    // Between ordinary periods, authored charges carry over as before.
    expect(changeSharedUsagePeriod(day, "hour")).toEqual({ ...day, per: "hour" });
  });
});

describe("Gear activation", () => {
  it("unequips a stack reaching zero, refuses equipping an exhausted one, and never re-equips on replenishment", () => {
    expect(exhaustionAdjustment({ stacking: stack(0), equipped: true }, false)).toBe("unequip");
    expect(exhaustionAdjustment({ stacking: stack(0), equipped: true }, true)).toBe("refuse");
    expect(exhaustionAdjustment({ stacking: stack(0), equipped: false }, false)).toBe("none");
    expect(exhaustionAdjustment({ stacking: stack(5), equipped: false }, false)).toBe("none");
    expect(exhaustionAdjustment({ stacking: individual, equipped: true }, true)).toBe("none");
    expect(gearJointErrors({ stacking: stack(0), equipped: true, actions: { uses: { per: "unlimited" } } })).toHaveLength(1);
    expect(gearJointErrors({ stacking: stack(1), equipped: true, actions: { uses: { per: "unlimited" } } })).toEqual([]);
    expect(hasKey("DOS100.gear.errors.equipExhausted")).toBe(true);
  });
});
