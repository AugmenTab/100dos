import { describe, expect, it } from "vitest";
import { ammo, detachable, loaded } from "../../inventory/test-fixtures.js";
import type { DiscreteStorage } from "../../items/storage.js";
import { type InventoryItem, duplicateData, magazineRows, storedContentsAtRisk, weaponRows } from "./weapon-inventory-context.js";

const physical = { carried: true, equipped: false, stacking: { type: "individual" }, weight: { actual: { total: 1 }, felt: { total: 1 } } };
const fmj = ammo("fmj", "FMJ", 10);

const items: InventoryItem[] = [
  { id: "w1", name: "Rifle", img: "", type: "weapon", system: { ...physical, nickname: "Betty", ammunition: detachable("m1") } },
  { id: "w2", name: "Shotgun", img: "", type: "weapon", system: { ...physical, nickname: "", ammunition: { type: "internal", magazineId: "m2", magazine: { name: "", caliber: "9mm", capacity: 6, storageType: "tube" } } } },
  { id: "w3", name: "Club", img: "", type: "weapon", system: { ...physical, nickname: "", ammunition: { type: "none" } } },
  { id: "m1", name: "Box", img: "", type: "magazine", system: { ...physical, nickname: "", caliber: "9mm", capacity: 30, storage: loaded([[fmj, 12]]) } },
  { id: "m2", name: "Tube", img: "", type: "magazine", system: { ...physical, nickname: "", caliber: "9mm", capacity: 6, storage: loaded([]) } },
];

describe("weaponRows", () => {
  it("shows names, never nicknames", () => {
    expect(weaponRows(items).map((r) => r.name)).toEqual(["Club", "Rifle", "Shotgun"]);
  });

  it("gives a stack its quantity and exhaustion, and an individual Weapon neither", () => {
    const knives = (id: string, quantity: number): InventoryItem => ({ id, name: id, img: "", type: "weapon", system: { ...physical, nickname: "", ammunition: { type: "none" }, stacking: { type: "stack", quantity } } });
    const rows = weaponRows([items[2]!, knives("Knives", 6), knives("Spent", 0)]);
    expect(rows.map((r) => [r.name, r.quantity, r.exhausted])).toEqual([["Club", null, false], ["Knives", 6, false], ["Spent", 0, true]]);
  });
});

describe("magazineRows", () => {
  it("locks only a Magazine internal to a Weapon", () => {
    const rows = magazineRows(items);
    expect(rows.find((r) => r.id === "m1")).toMatchObject({ locked: false });
    expect(rows.find((r) => r.id === "m2")).toMatchObject({ locked: true });
  });
});

describe("duplicateData", () => {
  it("empties a duplicated Magazine but keeps its pattern", () => {
    const source = { _id: "m1", name: "Box", type: "magazine", system: { storage: loaded([[fmj, 12]], [[fmj, 1]], 0) } };
    const copy = duplicateData("magazine", source, "Box (Copy)", "Actor.a.Item.m1", "100dos");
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

  it("keeps a duplicated Weapon's Magazine link for the new Weapon to reconcile", () => {
    const ammunition = detachable("m1");
    const source = { _id: "w1", name: "Rifle", type: "weapon", system: { nickname: "Betty", ammunition } };
    const copy = duplicateData("weapon", source, "Rifle (Copy)", "Actor.a.Item.w1", "100dos");
    expect(copy["system"]).toEqual(source.system);
    expect(copy["system"]).not.toBe(source.system);
  });

  it("is an independent copy: none of the original's children or parent, its authored grants and other flags kept", () => {
    const grants = [{ id: "g1", kind: "child", type: "trait", name: "Keen Eyes", img: "", system: {} }];
    const source = {
      _id: "a1",
      name: "Marksman",
      type: "ability",
      system: { grants, actions: { items: {} }, changes: { computed: [], conditional: [] } },
      flags: { "100dos": { childItemIds: ["c1"], supplementItemIds: ["s1"], grantedBy: "p1", _grantSlot: 0, note: "kept" } },
    };
    const copy = duplicateData("ability", source, "Marksman (Copy)", "Actor.a.Item.a1", "100dos");
    expect(copy["flags"]).toEqual({ "100dos": { note: "kept" } });
    expect(copy["system"]).toEqual(source.system);
    expect(source.flags["100dos"].childItemIds).toEqual(["c1"]);
    expect(source.flags["100dos"].grantedBy).toBe("p1");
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
