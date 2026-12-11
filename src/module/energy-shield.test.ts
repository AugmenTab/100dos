import { beforeAll, describe, expect, it } from "vitest";
import {
  ENERGY_SHIELD_STACKINGS,
  canBeOvershield,
  canBePrimary,
  emptyEnergyShields,
  energyShieldGrantField,
  energyShieldGrantOf,
  energyShieldsField,
  isEnergyShieldStacking,
  newEnergyShieldGrant,
  parseEnergyShieldGrant,
} from "./energy-shield.js";
import { FakeElementField, FakeSchemaField, fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

beforeAll(installFakeFoundryFields);

describe("energyShieldGrantField", () => {
  it("is absent (null) until authored", () => {
    const field = fake<FakeSchemaField>(energyShieldGrantField());
    expect(field.options).toEqual({ required: true, nullable: true, initial: null });
    expect(Object.keys(field.fields)).toEqual(["stacking", "integrity", "rechargeDelay", "rechargeRate"]);
  });

  it("defaults to exclusive; Integrity and Delay are nonnegative whole numbers, Rate a signed whole number", () => {
    const { fields } = fake<FakeSchemaField>(energyShieldGrantField());
    expect(fields["stacking"]!.options).toMatchObject({ initial: "exclusive", choices: [...ENERGY_SHIELD_STACKINGS], nullable: false });
    expect(fields["integrity"]!.options).toMatchObject({ integer: true, min: 0, nullable: false });
    expect(fields["rechargeDelay"]!.options).toMatchObject({ integer: true, min: 0, nullable: false });
    expect(fields["rechargeRate"]!.options).toMatchObject({ integer: true, nullable: false });
    expect(fields["rechargeRate"]!.options).not.toHaveProperty("min");
  });
});

describe("energyShieldsField", () => {
  it("starts with no primary and no sources, each source's state whole and nonnegative", () => {
    const field = fake<FakeSchemaField>(energyShieldsField());
    expect(field.fields["primarySourceId"]!.options).toMatchObject({ nullable: true, initial: null });
    const sources = fake<FakeElementField>(field.fields["sources"]);
    expect(sources.options).toMatchObject({ initial: {} });
    const state = fake<FakeSchemaField>(sources.element);
    expect(state.fields["integrity"]!.options).toMatchObject({ integer: true, min: 0 });
    expect(state.fields["remainingDelay"]!.options).toMatchObject({ integer: true, min: 0 });
    expect(emptyEnergyShields()).toEqual({ primarySourceId: null, sources: {} });
  });
});

describe("roles by stacking policy", () => {
  it("exclusive is primary only, stackable either, Overshield-only never primary", () => {
    expect(ENERGY_SHIELD_STACKINGS.map((s) => [canBePrimary(s), canBeOvershield(s)])).toEqual([
      [true, false],
      [true, true],
      [false, true],
    ]);
    expect(isEnergyShieldStacking("stackable")).toBe(true);
    expect(isEnergyShieldStacking("both")).toBe(false);
  });
});

describe("grants", () => {
  it("a new grant is exclusive with nothing assumed", () => {
    expect(newEnergyShieldGrant()).toEqual({ stacking: "exclusive", integrity: 0, rechargeDelay: 0, rechargeRate: 0 });
  });

  it("reads an Item's grant, or null for none or a type without one", () => {
    const grant = { stacking: "stackable", integrity: 25, rechargeDelay: 2, rechargeRate: -5 };
    expect(energyShieldGrantOf({ energyShield: grant })).toEqual(grant);
    expect(energyShieldGrantOf({ energyShield: null })).toBeNull();
    expect(energyShieldGrantOf({})).toBeNull();
    expect(energyShieldGrantOf({ energyShield: { ...grant, stacking: "bogus" } })).toBeNull();
  });

  it("parses whole values, a signed Rate and zero as zero", () => {
    expect(parseEnergyShieldGrant({ stacking: "overshieldOnly", integrity: "50", rechargeDelay: "0", rechargeRate: "-5" })).toMatchObject({
      ok: true,
      value: { stacking: "overshieldOnly", integrity: 50, rechargeDelay: 0, rechargeRate: -5 },
    });
  });

  it("rejects blank, fractional and negative (Integrity, Delay) inputs, naming each", () => {
    expect(parseEnergyShieldGrant({ stacking: "nope", integrity: "", rechargeDelay: "-1", rechargeRate: "1.5" })).toMatchObject({
      ok: false,
      errors: ["stacking", "integrity", "rechargeDelay", "rechargeRate"],
    });
  });
});
