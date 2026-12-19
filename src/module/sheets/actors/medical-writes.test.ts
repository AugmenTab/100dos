import { describe, expect, it } from "vitest";
import type { BodyLocationType } from "../../body-location.js";
import { planBodyWrite, planFieldWrite, planStateWrite, shownValue } from "./medical-writes.js";

describe("planFieldWrite", () => {
  it("writes a changed value only while the stored value is still the one shown", () => {
    expect(planFieldWrite("system.wounds.value", "-12", "30", 30)).toEqual({ ok: true, update: { "system.wounds.value": -12 } });
    expect(planFieldWrite("system.wounds.value", "12", "30", 28)).toEqual({ ok: false, reason: "stale" });
    expect(planFieldWrite("system.wounds.value", "30", "30", 30)).toEqual({ ok: false, reason: "unchanged" });
  });

  it("never reads a blank or malformed number as 0", () => {
    for (const raw of ["", "  ", "1.5", "abc", "1e3", "--1"]) {
      expect(planFieldWrite("system.wounds.value", raw, "30", 30)).toEqual({ ok: false, reason: "invalid" });
    }
    expect(planFieldWrite("system.fatigue.value", "-1", "2", 2)).toEqual({ ok: false, reason: "invalid" });
    expect(planFieldWrite("system.fatigue.value", "", "2", 2)).toEqual({ ok: false, reason: "invalid" });
  });

  it("reads blank as none (null) only where none is a value", () => {
    expect(planFieldWrite("system.medical.bleedout.rate", "", "4", 4)).toEqual({ ok: true, update: { "system.medical.bleedout.rate": null } });
    expect(planFieldWrite("system.medical.bleedout.rate", "0", "", null)).toEqual({ ok: true, update: { "system.medical.bleedout.rate": 0 } });
    expect(planFieldWrite("system.medical.respiration.turns", "", "", null)).toEqual({ ok: false, reason: "unchanged" });
  });

  it("accepts only the listed time units and fields", () => {
    expect(planFieldWrite("system.medical.consciousness.unit", "hour", "minute", "minute")).toEqual({ ok: true, update: { "system.medical.consciousness.unit": "hour" } });
    expect(planFieldWrite("system.medical.consciousness.unit", "day", "minute", "minute")).toEqual({ ok: false, reason: "invalid" });
    expect(planFieldWrite("system.luck.value", "1", "0", 0)).toEqual({ ok: false, reason: "invalid" });
    expect(planFieldWrite("system.medical.consciousness.cause", "Sedative", "", "")).toEqual({ ok: true, update: { "system.medical.consciousness.cause": "Sedative" } });
  });

  it("shows null as blank", () => {
    expect(shownValue(null)).toBe("");
    expect(shownValue(0)).toBe("0");
  });
});

describe("planStateWrite", () => {
  it("refuses a state chosen from a stale control", () => {
    expect(planStateWrite("inactive", "inactive", "active")).toEqual({ ok: true });
    expect(planStateWrite("inactive", "stabilized", "active")).toEqual({ ok: false, reason: "stale" });
    expect(planStateWrite("active", "active", "active")).toEqual({ ok: false, reason: "unchanged" });
  });
});

describe("planBodyWrite", () => {
  const current = {
    sourceItemId: "race1",
    locations: new Map<string, BodyLocationType>([
      ["head", "head"],
      ["torso", "torso"],
      ["la", "arm"],
      ["ra", "arm"],
      ["tail", "tail"],
    ]),
  };
  const stored = { race1: { la: { condition: "broken" as const, bone: "fracture" as const, splinted: false } } };
  const edit = (locationId: string, field: string, raw: string | boolean, shown: string) => ({ sourceItemId: "race1", locationId, field, raw, shown });

  it("writes one field of one location, keeping the rest", () => {
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "la", field: "splinted", raw: true, shown: "false" })).toEqual({
      ok: true,
      update: { "system.bodyState.race1.la.splinted": true },
    });
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "ra", field: "condition", raw: "destroyed", shown: "healthy" })).toEqual({
      ok: true,
      update: { "system.bodyState.race1.ra.condition": "destroyed" },
    });
  });

  it("heals a location made Healthy whole, in one write touching only that location", () => {
    const splinted = { race1: { la: { condition: "broken" as const, bone: "fracture" as const, splinted: true }, ra: { condition: "broken" as const, bone: "shatter" as const, splinted: true } } };
    expect(planBodyWrite(current, splinted, edit("la", "condition", "healthy", "broken"))).toEqual({
      ok: true,
      update: { "system.bodyState.race1.la.condition": "healthy", "system.bodyState.race1.la.bone": "none", "system.bodyState.race1.la.splinted": false },
    });
    // Any other condition leaves the bone and splint as they are.
    expect(planBodyWrite(current, splinted, edit("la", "condition", "useless", "broken"))).toEqual({ ok: true, update: { "system.bodyState.race1.la.condition": "useless" } });
  });

  it("keeps a destroyed or lost location editable", () => {
    const lost = { race1: { la: { condition: "lost" as const, bone: "none" as const, splinted: false } } };
    expect(planBodyWrite(current, lost, { sourceItemId: "race1", locationId: "la", field: "condition", raw: "healthy", shown: "lost" })).toMatchObject({ ok: true });
  });

  it("refuses a row from another anatomy, a missing location or a changed field", () => {
    expect(planBodyWrite(current, stored, { sourceItemId: "race2", locationId: "la", field: "bone", raw: "none", shown: "fracture" })).toEqual({ ok: false, reason: "stale" });
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "wing", field: "bone", raw: "none", shown: "none" })).toEqual({ ok: false, reason: "stale" });
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "la", field: "bone", raw: "shatter", shown: "none" })).toEqual({ ok: false, reason: "stale" });
  });

  it("refuses an unknown field or value", () => {
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "la", field: "bone", raw: "crushed", shown: "fracture" })).toEqual({ ok: false, reason: "invalid" });
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "la", field: "color", raw: "red", shown: "" })).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses what the location's category doesn't take: a Head neither Broken, Useless, Shattered nor splinted; a Torso neither Broken nor splinted", () => {
    const invalid = { ok: false, reason: "invalid" };
    for (const condition of ["broken", "useless"]) {
      expect(planBodyWrite(current, undefined, edit("head", "condition", condition, "healthy"))).toEqual(invalid);
      expect(planBodyWrite(current, undefined, edit("torso", "condition", condition, "healthy"))).toEqual(invalid);
    }
    expect(planBodyWrite(current, undefined, edit("head", "bone", "shatter", "none"))).toEqual(invalid);
    expect(planBodyWrite(current, undefined, edit("head", "splinted", true, "false"))).toEqual(invalid);
    expect(planBodyWrite(current, undefined, edit("torso", "splinted", true, "false"))).toEqual(invalid);
    // What they do take.
    for (const condition of ["lost", "destroyed"]) expect(planBodyWrite(current, undefined, edit("head", "condition", condition, "healthy"))).toMatchObject({ ok: true });
    expect(planBodyWrite(current, undefined, edit("torso", "bone", "shatter", "none"))).toEqual({ ok: true, update: { "system.bodyState.race1.torso.bone": "shatter" } });
    expect(planBodyWrite(current, undefined, edit("tail", "condition", "useless", "healthy"))).toMatchObject({ ok: true });
    expect(planBodyWrite(current, undefined, edit("tail", "splinted", true, "false"))).toMatchObject({ ok: true });
  });

  it("refuses a bone or splint write while the stored condition is Lost, but takes the condition back", () => {
    const lost = { race1: { la: { condition: "lost" as const, bone: "fracture" as const, splinted: true }, torso: { condition: "lost" as const, bone: "shatter" as const, splinted: false } } };
    // The row was shown before the part was Lost: stale.
    expect(planBodyWrite(current, lost, edit("la", "bone", "none", "fracture"))).toEqual({ ok: false, reason: "stale" });
    expect(planBodyWrite(current, lost, edit("la", "splinted", false, "true"))).toEqual({ ok: false, reason: "stale" });
    expect(planBodyWrite(current, lost, edit("torso", "bone", "none", "shatter"))).toEqual({ ok: false, reason: "stale" });
    // Destroyed keeps them.
    const destroyed = { race1: { la: { condition: "destroyed" as const, bone: "fracture" as const, splinted: true } } };
    expect(planBodyWrite(current, destroyed, edit("la", "bone", "shatter", "fracture"))).toMatchObject({ ok: true });
    // Correcting the condition writes it alone, so the kept values return.
    expect(planBodyWrite(current, lost, edit("la", "condition", "broken", "lost"))).toEqual({ ok: true, update: { "system.bodyState.race1.la.condition": "broken" } });
  });
});
