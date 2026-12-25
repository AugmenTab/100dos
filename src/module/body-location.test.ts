import { beforeAll, describe, expect, it } from "vitest";
import {
  BODY_LOCATION_TYPES,
  type BodyLocation,
  bodyLocationFields,
  bodyLocationsField,
  orderedBodyLocations,
  resolveHitLocation,
  sortLocationsForDisplay,
  standardHumanoidLocations,
} from "./body-location.js";
import { FakeElementField, FakeSchemaField, fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

beforeAll(installFakeFoundryFields);

function location(overrides: Partial<BodyLocation> = {}): BodyLocation {
  return { type: "arm", label: "", placement: "none", order: 0, ...overrides };
}

describe("sortLocationsForDisplay", () => {
  it("sorts by order first, then left/right/none placement", () => {
    const sorted = sortLocationsForDisplay([
      location({ label: "none-0", placement: "none" }),
      location({ label: "right-0", placement: "right" }),
      location({ label: "left-1", placement: "left", order: 1 }),
      location({ label: "left-0", placement: "left" }),
    ]);
    expect(sorted.map((l) => l.label)).toEqual(["left-0", "right-0", "none-0", "left-1"]);
  });

  it("ignores the label entirely", () => {
    const sorted = sortLocationsForDisplay([
      location({ label: "Left Arm", placement: "right" }),
      location({ label: "Right Arm", placement: "left" }),
    ]);
    expect(sorted.map((l) => l.label)).toEqual(["Right Arm", "Left Arm"]);
  });

  it("keeps extra properties (keys, Damage Resistance state) through the sort", () => {
    const sorted = sortLocationsForDisplay([
      { ...location({ placement: "right" }), key: "rightArm", value: 9 },
      { ...location({ placement: "left" }), key: "leftArm", value: 4 },
    ]);
    expect(sorted).toEqual([
      { ...location({ placement: "left" }), key: "leftArm", value: 4 },
      { ...location({ placement: "right" }), key: "rightArm", value: 9 },
    ]);
  });

  it("does not mutate its input", () => {
    const input = [location({ placement: "right" }), location({ placement: "left" })];
    sortLocationsForDisplay(input);
    expect(input[0]!.placement).toBe("right");
  });
});

describe("orderedBodyLocations", () => {
  it("orders by category, then display order within each, and keeps each key", () => {
    const ordered = orderedBodyLocations({
      tail: location({ type: "tail", label: "Tail" }),
      rightArm: location({ type: "arm", label: "Right Arm", placement: "right" }),
      head: location({ type: "head", label: "Head" }),
      leftArm: location({ type: "arm", label: "Left Arm", placement: "left" }),
    });
    expect(ordered.map((l) => l.key)).toEqual(["head", "leftArm", "rightArm", "tail"]);
  });

  it("accommodates arbitrary non-humanoid anatomy", () => {
    const ordered = orderedBodyLocations({
      head1: location({ type: "head", label: "Left Head", placement: "left" }),
      head2: location({ type: "head", label: "Right Head", placement: "right" }),
      torsoFront: location({ type: "torso", label: "Front Torso" }),
      torsoRear: location({ type: "torso", label: "Rear Torso", order: 1 }),
      leftWing: location({ type: "wing", label: "Left Wing", placement: "left" }),
      rightWing: location({ type: "wing", label: "Right Wing", placement: "right" }),
    });
    expect(ordered.map((l) => l.key)).toEqual(["head1", "head2", "torsoFront", "torsoRear", "leftWing", "rightWing"]);
  });
});

describe("resolveHitLocation", () => {
  const at = (type: BodyLocation["type"], label: string, from: number, to: number) => ({ type, label, placement: "none" as const, order: 0, hit: { from, to } });
  // Two body plans, each with its own ranges.
  const biped = { head: at("head", "Head", 1, 10), arms: at("arm", "Arms", 11, 30), legs: at("leg", "Legs", 31, 60), torso: at("torso", "Torso", 61, 100) };
  const centaur = { head: at("head", "Head", 1, 5), upper: at("torso", "Upper Torso", 6, 40), lower: at("torso", "Lower Torso", 41, 70), legs: at("leg", "Legs", 71, 100) };

  it("reads the reversed number against the target's own anatomy, keeping leading zeros", () => {
    // Roll 48 reverses to 84; roll 70 to "07", which is 7.
    expect([resolveHitLocation(biped, "84"), resolveHitLocation(centaur, "84")]).toEqual([
      { kind: "resolved", key: "torso", label: "Torso" },
      { kind: "resolved", key: "legs", label: "Legs" },
    ]);
    expect([resolveHitLocation(biped, "07"), resolveHitLocation(centaur, "07")]).toEqual([
      { kind: "resolved", key: "head", label: "Head" },
      { kind: "resolved", key: "upper", label: "Upper Torso" },
    ]);
    // "00" is 100.
    expect(resolveHitLocation(centaur, "00")).toMatchObject({ key: "legs" });
  });

  it("leaves missing, uncovered or ambiguous anatomy to a manual choice, never a guessed table", () => {
    expect(resolveHitLocation({ ...biped, head: { ...biped.head, hit: null } }, "84")).toEqual({ kind: "manual", reason: "noRanges" });
    expect(resolveHitLocation(null, "84")).toEqual({ kind: "manual", reason: "noRanges" });
    expect(resolveHitLocation({ head: at("head", "Head", 1, 10) }, "84")).toEqual({ kind: "manual", reason: "uncovered" });
    expect(resolveHitLocation({ ...biped, extra: at("tail", "Tail", 80, 90) }, "84")).toEqual({ kind: "manual", reason: "ambiguous" });
  });
});

describe("bodyLocationFields", () => {
  it("holds only the anatomical fields", () => {
    expect(Object.keys(bodyLocationFields())).toEqual(["type", "label", "placement", "order"]);
  });

  it("constrains type and placement to their categories", () => {
    const fields = bodyLocationFields() as unknown as Record<string, FakeSchemaField>;
    expect(fields.type!.options).toMatchObject({ choices: BODY_LOCATION_TYPES, initial: "head" });
    expect(fields.placement!.options).toMatchObject({ choices: ["left", "right", "none"], initial: "none" });
    expect(fields.order!.options).toMatchObject({ integer: true, initial: 0 });
  });
});

describe("bodyLocationsField", () => {
  it("is a keyed collection of anatomical locations, each with an optional hit range", () => {
    const field = fake<FakeElementField>(bodyLocationsField({ nullable: false }));
    const fields = fake<FakeSchemaField>(field.element).fields as Record<string, FakeSchemaField>;
    expect(Object.keys(fields)).toEqual(["type", "label", "placement", "order", "hit"]);
    // Absent until authored: nothing new is stored or exported.
    expect(fields.hit!.options).toMatchObject({ required: false, nullable: true, initial: undefined });
  });

  it("a required collection starts empty and is not nullable", () => {
    expect(fake<FakeElementField>(bodyLocationsField({ nullable: false })).options).toEqual({
      required: true,
      nullable: false,
      initial: {},
    });
  });

  it("a nullable collection starts null", () => {
    expect(fake<FakeElementField>(bodyLocationsField({ nullable: true })).options).toEqual({
      required: true,
      nullable: true,
      initial: null,
    });
  });
});

describe("the standard humanoid body", () => {
  const body = standardHumanoidLocations((key) => key.split(".").pop()!);

  it("has the rulebook's Hit Location ranges, covering 1 to 100 once each", () => {
    expect(Object.fromEntries(Object.entries(body).map(([key, l]) => [key, [l.type, l.placement, l.hit!.from, l.hit!.to]]))).toEqual({
      head: ["head", "none", 1, 10],
      leftArm: ["arm", "left", 11, 20],
      rightArm: ["arm", "right", 21, 30],
      leftLeg: ["leg", "left", 31, 45],
      rightLeg: ["leg", "right", 46, 60],
      torso: ["torso", "none", 61, 100],
    });
    for (let n = 1; n <= 100; n++) expect(resolveHitLocation(body, String(n % 100).padStart(2, "0")).kind, String(n)).toBe("resolved");
  });

  it("resolves the table's boundaries, 00 as 100", () => {
    const at = (digits: string) => { const r = resolveHitLocation(body, digits); return r.kind === "resolved" ? r.key : r.reason; };
    expect(["01", "10", "11", "20", "21", "30", "31", "45", "46", "60", "61", "00"].map(at)).toEqual(["head", "head", "leftArm", "leftArm", "rightArm", "rightArm", "leftLeg", "leftLeg", "rightLeg", "rightLeg", "torso", "torso"]);
  });
});
