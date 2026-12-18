import { beforeAll, describe, expect, it } from "vitest";
import { BONE_INJURIES, LOCATION_CONDITIONS, type BodyStateSource, bodyStateField, isOperational, locationState } from "./body-state.js";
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
