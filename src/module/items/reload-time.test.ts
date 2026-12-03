import { describe, expect, it } from "vitest";
import { migrateReloadTime, reloadTimeErrors } from "./reload-time.js";

describe("reloadTimeErrors", () => {
  it("accepts no Reload Time, a timed one, and Single Loading", () => {
    expect(reloadTimeErrors(null)).toEqual([]);
    expect(reloadTimeErrors({ type: "time", base: "2" })).toEqual([]);
    expect(reloadTimeErrors({ type: "singleLoading" })).toEqual([]);
  });

  it("refuses a Single Loading Weapon that also has a base time", () => {
    expect(reloadTimeErrors({ type: "singleLoading", base: "2" })).not.toEqual([]);
  });

  it("refuses a timed Reload Time without a string base, or with anything else", () => {
    expect(reloadTimeErrors({ type: "time" })).not.toEqual([]);
    expect(reloadTimeErrors({ type: "time", base: 2 })).not.toEqual([]);
    expect(reloadTimeErrors({ type: "time", base: "2", singleLoading: true })).not.toEqual([]);
    expect(reloadTimeErrors({ base: "2" })).not.toEqual([]);
    expect(reloadTimeErrors([])).not.toEqual([]);
  });
});

describe("migrateReloadTime", () => {
  it("turns the old { base } into a timed Reload Time and leaves current values alone", () => {
    expect(migrateReloadTime({ base: "3" })).toEqual({ type: "time", base: "3" });
    expect(migrateReloadTime(null)).toBeNull();
    expect(migrateReloadTime({ type: "singleLoading" })).toEqual({ type: "singleLoading" });
  });
});
