import { beforeAll, describe, expect, it } from "vitest";
import { BONE_INJURIES, LOCATION_CONDITIONS, type BodyStateSource, bodyStateField, isOperational, locationState, migrateBodyStateSource } from "./body-state.js";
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

describe("migrateBodyStateSource", () => {
  it("turns the legacy flag into a condition: true → Destroyed, false → Healthy", () => {
    const state = { race: { leftArm: { destroyed: true }, rightArm: { destroyed: false }, head: {} } };
    migrateBodyStateSource(state);
    expect(state).toEqual({ race: { leftArm: { condition: "destroyed" }, rightArm: { condition: "healthy" }, head: {} } });
  });

  it("is idempotent and leaves current data exactly as it is", () => {
    const state = { race: { leftArm: { destroyed: true } }, current: { tail: { condition: "lost", bone: "shatter", splinted: true } } };
    migrateBodyStateSource(state);
    const once = structuredClone(state);
    migrateBodyStateSource(state);
    expect(state).toEqual(once);
    expect(state.current).toEqual({ tail: { condition: "lost", bone: "shatter", splinted: true } });
  });

  it("migrates every anatomy source, current or not, and adds nothing for unrecorded locations", () => {
    const state = { inactiveRace: { leftLeg: { destroyed: true } }, soldierType: { rightArm: { destroyed: true } } };
    migrateBodyStateSource(state);
    expect(state).toEqual({ inactiveRace: { leftLeg: { condition: "destroyed" } }, soldierType: { rightArm: { condition: "destroyed" } } });
  });

  it("keeps a condition recorded beside an old flag (one field edited since), dropping the flag", () => {
    const state = {
      race: {
        a: { condition: "healthy", destroyed: true },
        b: { condition: "broken", bone: "fracture", destroyed: false },
        c: { condition: "nonsense", destroyed: true },
      },
    };
    migrateBodyStateSource(state);
    expect(state.race).toEqual({
      a: { condition: "healthy" },
      b: { condition: "broken", bone: "fracture" },
      c: { condition: "destroyed" },
    });
  });

  it("ignores anything that isn't a body state", () => {
    for (const value of [undefined, null, 3, "x", { race: null }, { race: { leftArm: null } }]) {
      expect(() => migrateBodyStateSource(value)).not.toThrow();
    }
  });
});
