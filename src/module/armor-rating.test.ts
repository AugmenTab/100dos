import { beforeAll, describe, expect, it } from "vitest";
import {
  ARMOR_RATING_DAMAGE_TYPES,
  EMPTY_ARMOR_RATING,
  type ArmorRating,
  applicableArmorRating,
  armorRatingField,
  isUniformArmorRating,
  uniformArmorRating,
  universalArmorRating,
} from "./armor-rating.js";
import { DAMAGE_TYPES, type DamageType } from "./items/damage.js";
import { FakeField, FakeSchemaField, fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

beforeAll(installFakeFoundryFields);

const modern: ArmorRating = { piercing: 25, slashing: 25, bludgeoning: 25 };
const medieval: ArmorRating = { piercing: 15, slashing: 19, bludgeoning: 12 };

describe("Armor Rating", () => {
  it("defaults every rating to zero", () => {
    expect(EMPTY_ARMOR_RATING).toEqual({ piercing: 0, slashing: 0, bludgeoning: 0 });
    const field = fake<FakeSchemaField>(armorRatingField());
    for (const type of ARMOR_RATING_DAMAGE_TYPES) expect(field.fields[type]!.options["initial"]).toBe(0);
  });

  it("validates each rating as a required, nonnegative integer", () => {
    const field = fake<FakeSchemaField>(armorRatingField());
    expect(Object.keys(field.fields)).toEqual(["piercing", "slashing", "bludgeoning"]);
    for (const type of ARMOR_RATING_DAMAGE_TYPES) {
      expect(fake<FakeField>(field.fields[type]).options).toMatchObject({ required: true, nullable: false, integer: true, min: 0 });
    }
  });

  it("represents uniform and differentiated protection with the same structure", () => {
    expect(uniformArmorRating(25)).toEqual(modern);
    expect(isUniformArmorRating(modern)).toBe(true);
    expect(isUniformArmorRating(medieval)).toBe(false);
    expect(Object.keys(medieval).sort()).toEqual(Object.keys(modern).sort());
  });

  it("resolves the applicable rating for every Damage Type in the shared vocabulary", () => {
    const expected: Record<DamageType, number> = { piercing: 15, slashing: 19, bludgeoning: 12, universal: 12 };
    for (const type of Object.keys(DAMAGE_TYPES) as DamageType[]) {
      expect(applicableArmorRating(medieval, type)).toBe(expected[type]);
    }
    expect(applicableArmorRating(modern, "universal")).toBe(25);
  });

  it("derives Universal as the lowest of the three", () => {
    expect(universalArmorRating(medieval)).toBe(12);
    expect(universalArmorRating({ piercing: 3, slashing: 0, bludgeoning: 9 })).toBe(0);
    expect(universalArmorRating(EMPTY_ARMOR_RATING)).toBe(0);
  });
});
