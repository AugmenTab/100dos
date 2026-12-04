import { describe, expect, it } from "vitest";
import { breakpointCondition, breakpointsMaxUpdate } from "./breakpoints.js";
import { derivePrice, migratePriceSource } from "./price.js";
import { inventoryValue, magazineAssembled, weaponAssembled } from "./assembled.js";
import { ammo, loaded } from "../inventory/test-fixtures.js";
import { actualWeightUpdate, deriveEquippedFeltWeight, deriveWeightValue, migrateWeightSource } from "./weight.js";
import { derivePhysical } from "./physical-item.js";
import { displayName } from "../display-name.js";
import { changeWeaponCategory, changeWeaponType, weaponClassificationErrors } from "./weapon-classification.js";
import { suggestedRails } from "./wielding.js";

describe("weight", () => {
  it("derives each and total from the authored base", () => {
    expect(deriveWeightValue(1.5, 4, "Base")).toEqual({ each: 1.5, total: 6, contributions: [{ label: "Base", value: 1.5 }] });
  });

  it("migrates a pre-Phase-02 track's each into base", () => {
    expect(migrateWeightSource({ felt: { each: 2, total: 2 }, actual: { each: 3, total: 3 } })).toMatchObject({ felt: { base: 2 }, actual: { base: 3 } });
  });

  it("derives felt weight from actual weight for a type that reduces it only when equipped", () => {
    const felt = { factor: 0.25, label: "Equipped" };
    // Carried but not worn: the whole weight, explained by the actual weight alone.
    expect(deriveEquippedFeltWeight({ each: 12 }, 1, false, felt, "Weight")).toEqual({ each: 12, total: 12, contributions: [{ label: "Weight", value: 12 }] });
    // Worn: a quarter, with the reduction as its own contribution.
    expect(deriveEquippedFeltWeight({ each: 12 }, 1, true, felt, "Weight")).toEqual({
      each: 3,
      total: 3,
      contributions: [{ label: "Weight", value: 12 }, { label: "Equipped", value: -9 }],
    });
    // A factor of 1 reduces nothing and adds no contribution; a stack multiplies.
    expect(deriveEquippedFeltWeight({ each: 2 }, 3, true, { factor: 1, label: "Equipped" }, "Weight")).toEqual({ each: 2, total: 6, contributions: [{ label: "Weight", value: 2 }] });
  });

  it("ignores the stored felt base when the type derives felt weight, and keeps it otherwise", () => {
    const system = () => ({
      equipped: true,
      weight: { felt: { base: 40, each: 0, total: 0, contributions: [] }, actual: { base: 8, each: 0, total: 0, contributions: [] } },
      price: { base: 0, each: 0, total: 0, contributions: [] },
    });
    const derived = system();
    derivePhysical(derived, 1, (key) => key, { factor: 0, label: "Equipped" });
    expect(derived.weight.felt).toMatchObject({ base: 40, each: 0, total: 0 });
    expect(derived.weight.actual).toMatchObject({ each: 8, total: 8 });
    const authored = system();
    derivePhysical(authored, 1);
    expect(authored.weight.felt).toMatchObject({ each: 40, total: 40 });
  });

  it("moves felt weight with actual weight only while they are equal", () => {
    expect(actualWeightUpdate({ felt: { base: 1 }, actual: { base: 1 } } as never, 4)).toEqual({ "system.weight.actual.base": 4, "system.weight.felt.base": 4 });
    expect(actualWeightUpdate({ felt: { base: 0.5 }, actual: { base: 1 } } as never, 4)).toEqual({ "system.weight.actual.base": 4 });
  });
});

describe("price", () => {
  it("derives the unit price and the stack total, like weight", () => {
    // Base 2 and no modifications yet: each 2; 50 of them are worth 100.
    expect(derivePrice(2, 50, "Base")).toEqual({ each: 2, total: 100, contributions: [{ label: "Base", value: 2 }] });
    // A non-stacking Item: each and total agree.
    expect(derivePrice(25, 1, "Base")).toMatchObject({ each: 25, total: 25 });
    // Quantity changes move only the total.
    expect(derivePrice(2, 0, "Base")).toMatchObject({ each: 2, total: 0 });
  });

  it("keeps a Phase 02 authored base and drops its stale derived value, idempotently", () => {
    const source = { base: 12, value: 12, contributions: [] };
    expect(migratePriceSource(source)).toEqual({ base: 12, contributions: [] });
    expect(migratePriceSource(migratePriceSource({ base: 12, value: 3 }))).toEqual({ base: 12 });
    expect(migratePriceSource(undefined)).toBeUndefined();
  });
});

describe("assembled value", () => {
  const fmj = ammo("f", "FMJ", 10, { weight: 0.01, price: 2 });
  const box = { weight: { actual: { base: 0.5 } }, price: { base: 10 }, storage: loaded([[fmj, 3]]) };

  it("adds a Magazine's contents, and a Weapon's installed Magazine", () => {
    const magazine = magazineAssembled(box);
    expect(magazine.weight).toBeCloseTo(0.53);
    expect(magazine.price).toBe(16);
    const weapon = weaponAssembled({ weight: { actual: { base: 3 } }, price: { base: 100 } }, box);
    expect(weapon.weight).toBeCloseTo(3.53);
    expect(weapon.price).toBe(116);
    expect(weaponAssembled({ weight: { actual: { base: 3 } }, price: { base: 100 } }, null)).toEqual({ weight: 3, price: 100 });
  });

  it("counts loaded ammunition exactly once in owned value, never via assembled figures", () => {
    // A 100 Weapon holding a 10 Magazine with 3 rounds at 2, and 7 loose
    // rounds at 2 (one stack): 100 + 10 + 6 + 14 = 130, however the rounds
    // are split between the stack and the Magazine.
    const items = [
      { type: "weapon", system: { price: { total: 100, assembled: 116 } } },
      { type: "magazine", system: { ...box, price: { total: 10, assembled: 16 } } },
      { type: "ammunition", system: { price: { total: 14 } } },
    ];
    expect(inventoryValue(items)).toBe(130);
    const unloaded = [items[0]!, { type: "magazine", system: { ...box, storage: loaded([]), price: { total: 10, assembled: 10 } } }, { type: "ammunition", system: { price: { total: 20 } } }];
    expect(inventoryValue(unloaded)).toBe(130);
  });
});

describe("breakpoints", () => {
  it("derives conditions at 75/50/25/0 percent", () => {
    const at = (value: number) => breakpointCondition({ value, max: 200 });
    expect([200, 151, 150, 100, 50, 1, 0].map(at)).toEqual(["intact", "intact", "cracked", "damaged", "severelyDamaged", "severelyDamaged", "destroyed"]);
  });

  it("keeps an undamaged Item undamaged when the maximum changes", () => {
    expect(breakpointsMaxUpdate({ value: 200, max: 200 }, 300)).toEqual({ value: 300, max: 300 });
    expect(breakpointsMaxUpdate({ value: 150, max: 200 }, 300)).toEqual({ value: 150, max: 300 });
    expect(breakpointsMaxUpdate({ value: 150, max: 200 }, 100)).toEqual({ value: 100, max: 100 });
  });
});

describe("displayName", () => {
  it("prefers a non-blank nickname", () => {
    expect(displayName({ name: "MA5B", system: { nickname: " Betty " } })).toBe("Betty");
    expect(displayName({ name: "MA5B", system: { nickname: "  " } })).toBe("MA5B");
    expect(displayName({ name: "Rock", system: {} })).toBe("Rock");
  });
});

describe("weapon classification", () => {
  it("keeps the type when it belongs to the new category, else takes the first", () => {
    expect(changeWeaponCategory({ category: "firearm", type: "rifle" }, "sword")).toMatchObject({ category: "sword" });
    expect(changeWeaponCategory({ category: "firearm", type: "rifle" }, "firearm")).toEqual({ category: "firearm", type: "rifle" });
  });

  it("refuses a type outside the category", () => {
    expect(changeWeaponType({ category: "firearm", type: "pistol" }, "notAType")).toEqual({ category: "firearm", type: "pistol" });
    expect(weaponClassificationErrors({ category: "sword", type: "pistol" }, "c")).not.toEqual([]);
    expect(weaponClassificationErrors({ category: "firearm", type: "pistol" }, "c")).toEqual([]);
  });

  it("suggests Rails by type and wielding, and none for unlisted types", () => {
    expect(suggestedRails({ category: "firearm", type: "rifle" }, "twoHanded")).toEqual({ upper: 2, lower: 2, left: 2, right: 0 });
    expect(suggestedRails({ category: "firearm", type: "pistol" }, "oneHanded")).toEqual({ upper: 1, lower: 0, left: 0, right: 0 });
    expect(suggestedRails(changeWeaponCategory({ category: "firearm", type: "pistol" }, "sword"), "oneHanded")).toBeNull();
  });
});
