import { describe, expect, it } from "vitest";
import { type AnatomyLocation, clearCopiedLocation, locationChoiceValue, locationFromChoice, locationOptions, planLocationWrite, resolveEffectLocation } from "./effect-location.js";

const text = {
  category: (type: string) => `[${type}]`,
  repeated: (label: string, n: number) => `${label} ${n}`,
  sided: (label: string, side: "left" | "right") => `${side === "left" ? "L" : "R"} ${label}`,
};

const at = (sourceItemId: string, type: AnatomyLocation["type"], label: string, placement: AnatomyLocation["placement"], order: number): AnatomyLocation => ({
  sourceItemId,
  type,
  label,
  placement,
  order,
});

// A centaur: nine locations, four legs sharing a label.
const centaur: Record<string, AnatomyLocation> = {
  head: at("race1", "head", "Head", "none", 0),
  torso: at("race1", "torso", "Human Torso", "none", 0),
  body: at("race1", "torso", "", "none", 1),
  la: at("race1", "arm", "Left Arm", "left", 0),
  ra: at("race1", "arm", "Right Arm", "right", 0),
  hr: at("race1", "leg", "Leg", "right", 1),
  fl: at("race1", "leg", "Leg", "left", 0),
  fr: at("race1", "leg", "Leg", "right", 0),
  hl: at("race1", "leg", "Leg", "left", 1),
};

describe("locationOptions", () => {
  it("lists anatomy order, a blank label as its category, and numbers repeated labels in that order", () => {
    expect(locationOptions(centaur, text).map((option) => [option.locationId, option.label])).toEqual([
      ["head", "Head"],
      ["torso", "Human Torso"],
      ["body", "[torso]"],
      ["la", "Left Arm"],
      ["ra", "Right Arm"],
      ["fl", "Leg 1"],
      ["fr", "Leg 2"],
      ["hl", "Leg 3"],
      ["hr", "Leg 4"],
    ]);
  });

  it("tells a repeated label apart by side when each has its own", () => {
    const humanoid = { la: at("r", "arm", "Arm", "left", 0), ra: at("r", "arm", "Arm", "right", 0), tail: at("r", "tail", "Tail", "none", 0), t2: at("r", "tail", "Tail", "none", 1) };
    expect(locationOptions(humanoid, text).map((option) => option.label)).toEqual(["L Arm", "R Arm", "Tail 1", "Tail 2"]);
  });

  it("is empty with no anatomy", () => {
    expect(locationOptions({}, text)).toEqual([]);
  });
});

describe("resolveEffectLocation", () => {
  const options = locationOptions(centaur, text);

  it("resolves by both keys only", () => {
    expect(resolveEffectLocation({ scope: "location", sourceItemId: "race1", locationId: "hl" }, options)).toEqual({ kind: "location", option: { sourceItemId: "race1", locationId: "hl", label: "Leg 3" } });
    expect(resolveEffectLocation({ scope: "location", sourceItemId: "race2", locationId: "hl" }, options)).toEqual({ kind: "unavailable", sourceItemId: "race2", locationId: "hl" });
    expect(resolveEffectLocation({ scope: "location", sourceItemId: "race1", locationId: "leftLeg" }, options)).toMatchObject({ kind: "unavailable" });
  });

  it("keeps whole body and none distinct", () => {
    expect(resolveEffectLocation({ scope: "wholeBody", sourceItemId: null, locationId: null }, options)).toEqual({ kind: "wholeBody" });
    expect(resolveEffectLocation({ scope: "none", sourceItemId: null, locationId: null }, [])).toEqual({ kind: "none" });
  });
});

describe("location choices", () => {
  it("round-trips every scope and rejects malformed values", () => {
    for (const location of [
      { scope: "none", sourceItemId: null, locationId: null },
      { scope: "wholeBody", sourceItemId: null, locationId: null },
      { scope: "location", sourceItemId: "race1", locationId: "hl" },
    ] as const) {
      expect(locationFromChoice(locationChoiceValue(location))).toEqual(location);
    }
    expect(locationFromChoice("location::")).toBeNull();
    expect(locationFromChoice("elsewhere")).toBeNull();
  });
});

describe("clearCopiedLocation", () => {
  it("clears only an Effect's specific link, keeping None, Whole Body and other Items", () => {
    const copy = (scope: string, type = "effect") => ({ type, system: { medical: { location: { scope, sourceItemId: scope === "location" ? "race1" : null, locationId: scope === "location" ? "hl" : null } } } });
    const specific = copy("location");
    expect(clearCopiedLocation(specific)).toBe(true);
    expect(specific.system.medical.location).toEqual({ scope: "none", sourceItemId: null, locationId: null });
    const whole = copy("wholeBody");
    expect(clearCopiedLocation(whole)).toBe(false);
    expect(whole.system.medical.location.scope).toBe("wholeBody");
    expect(clearCopiedLocation(copy("location", "trait"))).toBe(false);
    expect(clearCopiedLocation({ type: "effect", system: {} })).toBe(false);
  });
});

describe("planLocationWrite", () => {
  const none = { scope: "none", sourceItemId: null, locationId: null } as const;
  const leg = { scope: "location", sourceItemId: "race1", locationId: "hl" } as const;
  // The Actor switched anatomy: race2 has its own "hl".
  const switched = locationOptions({ hl: at("race2", "leg", "Leg", "left", 0) }, text);

  it("writes a current location, Whole Body or None when the shown link is still stored", () => {
    expect(planLocationWrite("location:race1:hl", "none", none, locationOptions(centaur, text))).toEqual({ ok: true, location: leg });
    expect(planLocationWrite("wholeBody", "location:race1:hl", leg, switched)).toEqual({ ok: true, location: { scope: "wholeBody", sourceItemId: null, locationId: null } });
    expect(planLocationWrite("none", "location:race1:hl", leg, [])).toEqual({ ok: true, location: none });
  });

  it("refuses a former limb, even with the same location id on the new source", () => {
    expect(planLocationWrite("location:race1:hl", "none", none, switched)).toEqual({ ok: false, reason: "unavailable" });
    expect(planLocationWrite("location:race2:hl", "none", none, switched)).toEqual({ ok: true, location: { scope: "location", sourceItemId: "race2", locationId: "hl" } });
  });

  it("refuses a choice made against a link stored since, and keeps a stored unavailable link as unchanged", () => {
    expect(planLocationWrite("wholeBody", "none", leg, locationOptions(centaur, text))).toEqual({ ok: false, reason: "stale" });
    expect(planLocationWrite("location:race1:hl", "location:race1:hl", leg, switched)).toEqual({ ok: false, reason: "unchanged" });
    expect(planLocationWrite("elsewhere", "none", none, [])).toEqual({ ok: false, reason: "invalid" });
  });
});
