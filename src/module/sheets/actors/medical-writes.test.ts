import { describe, expect, it } from "vitest";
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
  const current = { sourceItemId: "race1", locationIds: new Set(["la", "ra"]) };
  const stored = { race1: { la: { condition: "broken" as const, bone: "fracture" as const, splinted: false } } };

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

  it("keeps a destroyed or lost location editable", () => {
    const lost = { race1: { la: { condition: "lost" as const, bone: "none" as const, splinted: false } } };
    expect(planBodyWrite(current, lost, { sourceItemId: "race1", locationId: "la", field: "condition", raw: "healthy", shown: "lost" })).toMatchObject({ ok: true });
  });

  it("refuses a row from another anatomy, a missing location or a changed field", () => {
    expect(planBodyWrite(current, stored, { sourceItemId: "race2", locationId: "la", field: "bone", raw: "none", shown: "fracture" })).toEqual({ ok: false, reason: "stale" });
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "tail", field: "bone", raw: "none", shown: "none" })).toEqual({ ok: false, reason: "stale" });
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "la", field: "bone", raw: "shatter", shown: "none" })).toEqual({ ok: false, reason: "stale" });
  });

  it("refuses an unknown field or value", () => {
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "la", field: "bone", raw: "crushed", shown: "fracture" })).toEqual({ ok: false, reason: "invalid" });
    expect(planBodyWrite(current, stored, { sourceItemId: "race1", locationId: "la", field: "color", raw: "red", shown: "" })).toEqual({ ok: false, reason: "invalid" });
  });
});
