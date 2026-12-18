import { beforeAll, describe, expect, it } from "vitest";
import { BONE_INJURIES, LOCATION_CONDITIONS, type BodyStateSource, type LocationCondition, allowedConditions, bodyFieldUse, bodyStateField, isOperational, locationState } from "./body-state.js";
import { BODY_LOCATION_TYPES, type BodyLocationType } from "./body-location.js";
import { FakeElementField, FakeSchemaField, fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

beforeAll(installFakeFoundryFields);

describe("bodyStateField", () => {
  it("stores a condition, bone injury and splint for each location of each anatomy source", () => {
    const field = fake<FakeElementField>(bodyStateField());
    const perLocation = fake<FakeElementField>(field.element);
    const fields = fake<FakeSchemaField>(perLocation.element).fields;
    expect(Object.keys(fields)).toEqual(["condition", "bone", "splinted"]);
    expect(fields["condition"]!.options).toMatchObject({ initial: "healthy", choices: [...LOCATION_CONDITIONS] });
    expect(fields["bone"]!.options).toMatchObject({ initial: "none", choices: [...BONE_INJURIES] });
    expect(fields["splinted"]!.options).toMatchObject({ initial: false });
    expect(field.options).toEqual({ required: true, initial: {} });
  });
});

describe("locationState", () => {
  it("reads unrecorded locations and sources as the healthy defaults without writing anything", () => {
    const state: BodyStateSource = { race: { leftArm: { condition: "broken", bone: "fracture", splinted: true } } };
    expect(locationState(state, "race", "rightArm")).toEqual({ condition: "healthy", bone: "none", splinted: false });
    expect(locationState(state, "other", "leftArm")).toEqual({ condition: "healthy", bone: "none", splinted: false });
    expect(locationState(undefined, "race", "leftArm").condition).toBe("healthy");
    expect(locationState(state, "race", "leftArm")).toEqual({ condition: "broken", bone: "fracture", splinted: true });
    expect(state).toEqual({ race: { leftArm: { condition: "broken", bone: "fracture", splinted: true } } });
  });

  it("fills a partially recorded location's missing fields with the defaults", () => {
    const state = { race: { leftArm: { condition: "useless" } } } as unknown as BodyStateSource;
    expect(locationState(state, "race", "leftArm")).toEqual({ condition: "useless", bone: "none", splinted: false });
  });
});

describe("isOperational", () => {
  it("is false only for Lost and Destroyed", () => {
    expect(LOCATION_CONDITIONS.filter((condition) => !isOperational(condition))).toEqual(["destroyed", "lost"]);
  });
});

describe("applicability by category", () => {
  const limbs: BodyLocationType[] = ["arm", "leg", "wing", "tail"];
  const uses = (type: BodyLocationType, condition: LocationCondition) => [bodyFieldUse(type, condition, "condition"), bodyFieldUse(type, condition, "bone"), bodyFieldUse(type, condition, "splinted")];

  it("gives a Head and a Torso Healthy, Destroyed and Lost, and every limb all five, in the usual order", () => {
    expect(allowedConditions("head")).toEqual(["healthy", "destroyed", "lost"]);
    expect(allowedConditions("torso")).toEqual(["healthy", "destroyed", "lost"]);
    for (const type of limbs) expect(allowedConditions(type)).toEqual(LOCATION_CONDITIONS);
  });

  it("takes no bone injury or splint on a Head, a bone injury but no splint on a Torso, and both on a limb", () => {
    for (const condition of ["healthy", "destroyed"] as const) {
      expect(uses("head", condition)).toEqual(["editable", "inapplicable", "inapplicable"]);
      expect(uses("torso", condition)).toEqual(["editable", "editable", "inapplicable"]);
    }
    for (const type of limbs) for (const condition of ["healthy", "broken", "useless", "destroyed"] as const) expect(uses(type, condition)).toEqual(["editable", "editable", "editable"]);
  });

  it("disables the bone injury and splint of a Lost part, whatever its category, leaving inapplicable fields so", () => {
    expect(uses("head", "lost")).toEqual(["editable", "inapplicable", "inapplicable"]);
    expect(uses("torso", "lost")).toEqual(["editable", "disabled", "inapplicable"]);
    for (const type of limbs) expect(uses(type, "lost")).toEqual(["editable", "disabled", "disabled"]);
  });

  it("covers every category", () => {
    expect([...BODY_LOCATION_TYPES].sort()).toEqual(["head", "torso", ...limbs].sort());
  });
});
