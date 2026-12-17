import { describe, expect, it } from "vitest";
import { ammo, snap } from "../inventory/test-fixtures.js";
import { canonicalSnapshot, reconstructAmmunition, snapshotAmmunition, snapshotsEquivalent } from "./ammunition-snapshot.js";
import { NO_FACTION, factionDisplay, factionKey, factionOf, hasFaction, sameFaction } from "./availability.js";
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

describe("factionOf", () => {
  it("reads older data without the field as no Faction", () => {
    expect(factionOf({})).toBe(NO_FACTION);
    expect(factionOf(undefined)).toBe("");
    expect(factionOf({ faction: 3 })).toBe("");
  });

  it("keeps the authored value", () => {
    expect(factionOf({ faction: "UNSC" })).toBe("UNSC");
  });
});

describe("Ammunition snapshots and Faction", () => {
  const stack = ammo("a", "FMJ", 10);
  const authored = { ...stack, system: { ...stack.system, faction: "UNSC", tags: ["civilian"] } };

  it("is copied into the snapshot, beside the authored Tags", () => {
    const snapshot = snapshotAmmunition(authored);
    expect(snapshot.faction).toBe("UNSC");
    expect(snapshot.tags).toEqual(["civilian"]);
    expect(snapshot).not.toHaveProperty("civilian");
  });

  it("survives unloading into a reconstructed stack", () => {
    const rebuilt = reconstructAmmunition(snapshotAmmunition(authored), 4);
    expect(rebuilt.system["faction"]).toBe("UNSC");
    expect(rebuilt.system["tags"]).toEqual(["civilian"]);
    expect(rebuilt.system).not.toHaveProperty("civilian");
  });

  it("keeps different Factions apart, and Tags still distinguish", () => {
    const base = snap(stack);
    expect(snapshotsEquivalent({ ...base, faction: "UNSC" }, { ...base, faction: "Insurrection" })).toBe(false);
    expect(snapshotsEquivalent({ ...base, faction: "UNSC" }, { ...base, faction: "" })).toBe(false);
    expect(snapshotsEquivalent({ ...base, tags: ["civilian"] }, { ...base, tags: [] })).toBe(false);
  });

  it("merges spelling variants of one Faction", () => {
    const base = snap(stack);
    expect(snapshotsEquivalent({ ...base, faction: "UNSC" }, { ...base, faction: " unsc" })).toBe(true);
  });

  it("treats a snapshot stored before Faction as none", () => {
    const legacy: Partial<ReturnType<typeof snap>> = { ...snap(stack) };
    delete legacy.faction;
    expect(snapshotsEquivalent(legacy as ReturnType<typeof snap>, snap(stack))).toBe(true);
  });

  it("ignores a retired civilian flag stored by an earlier build, rather than passing it through", () => {
    const base = snap(stack);
    const stored = (civilian: unknown) => ({ ...base, civilian }) as ReturnType<typeof snap>;
    expect(snapshotsEquivalent(stored(true), stored(false))).toBe(true);
    expect(snapshotsEquivalent(stored(true), base)).toBe(true);
    expect(canonicalSnapshot(stored(true))).not.toContain("civilian");
    expect(reconstructAmmunition(stored(true), 1).system).not.toHaveProperty("civilian");
    expect(snapshotErrors(stored("no"), "s")).toEqual([]);
  });

  it("validates Faction when present", () => {
    const base = snap(stack);
    expect(snapshotErrors(base, "s")).toEqual([]);
    expect(snapshotErrors({ ...base, faction: 4 }, "s")).toEqual(["s.faction must be a string"]);
  });
});
