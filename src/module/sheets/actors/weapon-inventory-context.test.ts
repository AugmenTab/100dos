import { describe, expect, it } from "vitest";
import { ammo, detachable, loaded } from "../../inventory/test-fixtures.js";
import type { DiscreteStorage } from "../../items/storage.js";
import { type InventoryItem, duplicateData, magazineRows, storedContentsAtRisk, weaponRows } from "./weapon-inventory-context.js";

const physical = { carried: true, equipped: false, weight: { actual: { total: 1 }, felt: { total: 1 } } };
const fmj = ammo("fmj", "FMJ", 10);

const items: InventoryItem[] = [
  { id: "w1", name: "Rifle", img: "", type: "weapon", system: { ...physical, nickname: "Betty", ammunition: detachable("m1") } },
  { id: "w2", name: "Shotgun", img: "", type: "weapon", system: { ...physical, nickname: "", ammunition: { type: "internal", magazineId: "m2", magazine: { name: "", caliber: "9mm", capacity: 6, storageType: "tube" } } } },
  { id: "w3", name: "Club", img: "", type: "weapon", system: { ...physical, nickname: "", ammunition: { type: "none" } } },
  { id: "m1", name: "Box", img: "", type: "magazine", system: { ...physical, nickname: "", caliber: "9mm", capacity: 30, storage: loaded([[fmj, 12]]) } },
  { id: "m2", name: "Tube", img: "", type: "magazine", system: { ...physical, nickname: "", caliber: "9mm", capacity: 6, storage: loaded([]) } },
];

describe("weaponRows", () => {
  it("shows names, never nicknames, and a Workbench only for Weapons that use ammunition", () => {
    const rows = weaponRows(items);
    expect(rows.map((r) => r.name)).toEqual(["Club", "Rifle", "Shotgun"]);
    expect(rows.map((r) => r.hasWorkbench)).toEqual([false, true, true]);
  });
});

describe("magazineRows", () => {
  it("derives where each Magazine is from the Weapons' links", () => {
    const rows = magazineRows(items);
    expect(rows.find((r) => r.id === "m1")).toMatchObject({ weapon: { name: "Rifle", internal: false }, locked: false });
    expect(rows.find((r) => r.id === "m2")).toMatchObject({ weapon: { name: "Shotgun", internal: true }, locked: true });
  });
});

describe("duplicateData", () => {
  it("empties a duplicated Magazine but keeps its pattern", () => {
    const source = { _id: "m1", name: "Box", type: "magazine", system: { storage: loaded([[fmj, 12]], [[fmj, 1]], 0) } };
    const copy = duplicateData("magazine", source, "Box (Copy)", "Actor.a.Item.m1");
    expect(copy["_id"]).toBeUndefined();
    // Renamed, and marked as a duplicate the way Foundry's Duplicate does.
    expect(copy["name"]).toBe("Box (Copy)");
    expect(copy["_stats"]).toEqual({ duplicateSource: "Actor.a.Item.m1" });
    const storage = (copy["system"] as { storage: DiscreteStorage }).storage;
    expect(storage.sequence).toEqual([]);
    expect(storage.pattern).not.toBeNull();
    // The original is untouched.
    expect(source.system.storage.sequence).toHaveLength(1);
  });
});

describe("storedContentsAtRisk", () => {
  it("flags a loaded Magazine and a Weapon whose internal Magazine is loaded", () => {
    expect(storedContentsAtRisk(items[3]!, items)).toEqual({ magazineId: "m1", count: 12 });
    expect(storedContentsAtRisk(items[1]!, items)).toBeNull();
    // A detachable Weapon's Magazine stays owned when the Weapon goes.
    expect(storedContentsAtRisk(items[0]!, items)).toBeNull();
  });
});
