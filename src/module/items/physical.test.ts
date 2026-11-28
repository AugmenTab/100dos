import { describe, expect, it } from "vitest";
import { breakpointCondition, breakpointsMaxUpdate } from "./breakpoints.js";
import { derivePrice } from "./price.js";
import { actualWeightUpdate, deriveWeightValue, migrateWeightSource } from "./weight.js";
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

  it("moves felt weight with actual weight only while they are equal", () => {
    expect(actualWeightUpdate({ felt: { base: 1 }, actual: { base: 1 } } as never, 4)).toEqual({ "system.weight.actual.base": 4, "system.weight.felt.base": 4 });
    expect(actualWeightUpdate({ felt: { base: 0.5 }, actual: { base: 1 } } as never, 4)).toEqual({ "system.weight.actual.base": 4 });
  });
});

describe("price", () => {
  it("derives the total from the base", () => {
    expect(derivePrice(25, "Base")).toMatchObject({ contributions: [{ label: "Base", value: 25 }] });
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
