import { describe, expect, it } from "vitest";
import { ammo, snap } from "../inventory/test-fixtures.js";
import { reconstructAmmunition, snapshotAmmunition, snapshotsEquivalent } from "./ammunition-snapshot.js";
import { NO_FACTION, availabilityOf, factionDisplay, factionKey, hasFaction, sameFaction } from "./availability.js";
import { snapshotErrors } from "./storage.js";

describe("Faction identity", () => {
  it("keeps the authored display, tidied", () => {
    expect(factionDisplay("  Office of  Naval Intelligence ")).toBe("Office of Naval Intelligence");
    expect(factionDisplay(null)).toBe("");
  });

  it("compares by the open identity normalization", () => {
    expect(sameFaction("UNSC", " unsc ")).toBe(true);
    expect(sameFaction("Covenant Empire", "covenant-empire")).toBe(true);
    expect(sameFaction("UNSC", "Covenant")).toBe(false);
    expect(factionKey("SpartanOps")).toBe("spartan ops");
  });

  it("treats a blank Faction as none", () => {
    expect(hasFaction("")).toBe(false);
    expect(hasFaction("   ")).toBe(false);
    expect(hasFaction(undefined)).toBe(false);
    expect(hasFaction("UNSC")).toBe(true);
    expect(sameFaction("", undefined)).toBe(true);
  });
});

describe("availabilityOf", () => {
  it("reads older data without the fields as the schema defaults", () => {
    expect(availabilityOf({})).toEqual({ faction: NO_FACTION, civilian: false });
    expect(availabilityOf(undefined)).toEqual({ faction: "", civilian: false });
    expect(availabilityOf({ faction: 3, civilian: "yes" })).toEqual({ faction: "", civilian: false });
  });

  it("keeps authored values", () => {
    expect(availabilityOf({ faction: "UNSC", civilian: true })).toEqual({ faction: "UNSC", civilian: true });
  });
});

describe("Ammunition snapshots and availability", () => {
  const stack = ammo("a", "FMJ", 10);
  const authored = { ...stack, system: { ...stack.system, faction: "UNSC", civilian: true } };

  it("are copied into the snapshot", () => {
    const snapshot = snapshotAmmunition(authored);
    expect(snapshot.faction).toBe("UNSC");
    expect(snapshot.civilian).toBe(true);
  });

  it("survive unloading into a reconstructed stack", () => {
    const rebuilt = reconstructAmmunition(snapshotAmmunition(authored), 4);
    expect(rebuilt.system["faction"]).toBe("UNSC");
    expect(rebuilt.system["civilian"]).toBe(true);
  });

  it("keep different Factions or classifications apart", () => {
    const base = snap(stack);
    expect(snapshotsEquivalent({ ...base, faction: "UNSC" }, { ...base, faction: "Insurrection" })).toBe(false);
    expect(snapshotsEquivalent({ ...base, civilian: true }, { ...base, civilian: false })).toBe(false);
    expect(snapshotsEquivalent({ ...base, faction: "UNSC" }, { ...base, faction: "" })).toBe(false);
  });

  it("merge spelling variants of one Faction", () => {
    const base = snap(stack);
    expect(snapshotsEquivalent({ ...base, faction: "UNSC" }, { ...base, faction: " unsc" })).toBe(true);
  });

  it("treat a snapshot stored before availability as no Faction and not civilian", () => {
    const legacy: Partial<ReturnType<typeof snap>> = { ...snap(stack) };
    delete legacy.faction;
    delete legacy.civilian;
    expect(snapshotsEquivalent(legacy as ReturnType<typeof snap>, snap(stack))).toBe(true);
    expect(snapshotsEquivalent(legacy as ReturnType<typeof snap>, { ...snap(stack), civilian: true })).toBe(false);
  });

  it("are validated when present", () => {
    const base = snap(stack);
    expect(snapshotErrors(base, "s")).toEqual([]);
    expect(snapshotErrors({ ...base, faction: 4 }, "s")).toEqual(["s.faction must be a string"]);
    expect(snapshotErrors({ ...base, civilian: "no" }, "s")).toEqual(["s.civilian must be a boolean"]);
  });
});
