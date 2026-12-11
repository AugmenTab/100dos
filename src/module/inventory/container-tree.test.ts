import { describe, expect, it } from "vitest";
import type { InventoryPlan, PlanResult } from "./plan.js";
import { type TreeSourceItem, planDeleteContents, planTreeCopy, treeCopyMismatches, treeMembers } from "./container-tree.js";

function ok(result: PlanResult): InventoryPlan {
  if (!result.ok) throw new Error(`expected a plan, got ${result.error.reason}`);
  return result.value;
}

// A stored Item of a source collection, its stored data mirroring its system.
function item(id: string, type: string, system: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): TreeSourceItem {
  const full = { containerId: null, equipped: false, carried: true, ...system };
  return { id, type, name: id, uuid: `Pack.p.Item.${id}`, system: full, source: { _id: id, type, name: id, system: full, sort: 100, ownership: { default: 0 }, folder: "f1", ...extra } };
}

const weaponHolding = (id: string, magazineId: string | null, ammunition = "detachable", system: Record<string, unknown> = {}) =>
  item(id, "weapon", { ammunition: { type: ammunition, magazineId }, ...system });

// Backpack ⊃ { Rope, Pouch ⊃ { Rifle (with Mag) } }, plus an unrelated Knife.
const items: TreeSourceItem[] = [
  item("pack", "container"),
  item("rope", "gear", { containerId: "pack", equipped: true }),
  item("pouch", "container", { containerId: "pack" }),
  weaponHolding("rifle", "mag", "detachable", { containerId: "pouch" }),
  item("mag", "magazine", { containerId: "elsewhere", storage: { type: "discrete", rounds: 7 } }),
  item("knife", "weapon", { ammunition: { type: "none" } }),
];

function sequentialIds(): () => string {
  let next = 0;
  return () => `new${++next}`;
}

const options = (extra: Partial<Parameters<typeof planTreeCopy>[2]> = {}) => ({
  containerId: null,
  newId: sequentialIds(),
  systemId: "100dos",
  crossCollection: true,
  ...extra,
});

function created(plan: InventoryPlan, name: string): Record<string, unknown> {
  const found = plan.creates.find((c) => c.data["name"] === name || c.data["name"] === `${name} (Copy)`);
  if (!found) throw new Error(`no copy of ${name}`);
  return found.data;
}

const systemOf = (data: Record<string, unknown>) => data["system"] as Record<string, unknown>;

describe("treeMembers", () => {
  it("includes everything stored at any depth and installed Magazines, once each", () => {
    expect(treeMembers(items, "pack").sort()).toEqual(["mag", "pack", "pouch", "rifle", "rope"]);
    expect(treeMembers(items, "rifle").sort()).toEqual(["mag", "rifle"]);
    expect(treeMembers(items, "knife")).toEqual(["knife"]);
    expect(treeMembers(items, "missing")).toEqual([]);
  });
});

describe("planTreeCopy", () => {
  it("copies a nested tree with fresh ids, remapped containment and Magazine links", () => {
    const plan = ok(planTreeCopy(items, "pack", options()));
    expect(plan.kind).toBe("copyTree");
    expect(plan.creates).toHaveLength(5);
    const ids = plan.creates.map((c) => c._id);
    expect(new Set(ids).size).toBe(5);
    expect(ids.some((id) => items.some((i) => i.id === id))).toBe(false);
    const pack = created(plan, "pack");
    const pouch = created(plan, "pouch");
    const rifle = created(plan, "rifle");
    const mag = created(plan, "mag");
    expect(systemOf(pack)["containerId"]).toBeNull();
    expect(systemOf(created(plan, "rope"))["containerId"]).toBe(pack["_id"]);
    expect(systemOf(pouch)["containerId"]).toBe(pack["_id"]);
    expect(systemOf(rifle)["containerId"]).toBe(pouch["_id"]);
    expect(systemOf(rifle)["ammunition"]).toEqual({ type: "detachable", magazineId: mag["_id"] });
    // The installed Magazine's own stale reference is cleared, its rounds kept.
    expect(systemOf(mag)["containerId"]).toBeNull();
    expect(systemOf(mag)["storage"]).toEqual({ type: "discrete", rounds: 7 });
    // Every new id must be absent, so a retry can't create the contents twice.
    expect(plan.expectations).toEqual(ids.map((_id) => ({ _id, absent: true })));
  });

  it("unequips stored copies and places the root at the destination", () => {
    const plan = ok(planTreeCopy(items, "pack", options({ containerId: "destBag" })));
    expect(systemOf(created(plan, "pack"))["containerId"]).toBe("destBag");
    expect(systemOf(created(plan, "pack"))["equipped"]).toBe(false);
    expect(systemOf(created(plan, "rope"))["equipped"]).toBe(false);
  });

  it("drops directory state and grant relationships across collections, keeping compendium provenance", () => {
    const granted = [item("box", "container", {}, { flags: { "100dos": { childItemIds: ["x"], grantedBy: "y", note: 1 } }, _stats: { createdTime: 5 } })];
    const data = ok(planTreeCopy(granted, "box", options({ fromCompendium: true }))).creates[0]!.data;
    expect(data["sort"]).toBeUndefined();
    expect(data["ownership"]).toBeUndefined();
    expect(data["folder"]).toBeUndefined();
    expect(data["_stats"]).toEqual({ compendiumSource: "Pack.p.Item.box" });
    expect(data["flags"]).toEqual({ "100dos": { note: 1 } });
  });

  it("duplicates beside the original within a collection, renamed and recording its source", () => {
    const plan = ok(planTreeCopy(items, "pouch", options({ crossCollection: false, containerId: "pack", rename: "pouch (Copy)", duplicateSource: "Item.pouch", folder: null })));
    const pouch = created(plan, "pouch");
    expect(pouch["name"]).toBe("pouch (Copy)");
    expect(systemOf(pouch)["containerId"]).toBe("pack");
    expect((pouch["_stats"] as Record<string, unknown>)["duplicateSource"]).toBe("Item.pouch");
    expect(pouch["folder"]).toBeNull();
    // The source is untouched: only creations.
    expect(plan.updates).toEqual([]);
    expect(plan.deletes).toEqual([]);
  });

  it("fills an existing root, creating only its contents", () => {
    const plan = ok(planTreeCopy(items, "pouch", options({ existingRootId: "made" })));
    expect(plan.creates.map((c) => c.data["name"]).sort()).toEqual(["mag", "rifle"]);
    expect(systemOf(created(plan, "rifle"))["containerId"]).toBe("made");
    expect(planTreeCopy([item("empty", "container")], "empty", options({ existingRootId: "made" }))).toMatchObject({ ok: false, error: { reason: "nothingToDo" } });
  });

  it("leaves an internal Weapon without a copied Magazine unlinked", () => {
    const plan = ok(planTreeCopy([weaponHolding("gun", "gone", "internal")], "gun", options()));
    expect(systemOf(plan.creates[0]!.data)["ammunition"]).toEqual({ type: "internal", magazineId: null });
  });

  it("refuses a missing or non-physical root", () => {
    expect(planTreeCopy(items, "nope", options())).toMatchObject({ ok: false, error: { reason: "notFound" } });
    expect(planTreeCopy([item("skill", "skill")], "skill", options())).toMatchObject({ ok: false, error: { reason: "wrongType" } });
  });
});

describe("treeCopyMismatches", () => {
  it("reports copies that are missing, misplaced or mislinked", () => {
    const plan = ok(planTreeCopy(items, "pouch", options()));
    const landed = new Map(plan.creates.map((c) => [c._id, JSON.parse(JSON.stringify(c.data)) as Record<string, unknown>]));
    expect(treeCopyMismatches(plan, (id) => landed.get(id))).toEqual([]);
    const idOf = (name: string) => created(plan, name)["_id"] as string;
    (landed.get(idOf("rifle"))!["system"] as Record<string, unknown>)["ammunition"] = { type: "detachable", magazineId: null };
    (landed.get(idOf("pouch"))!["system"] as Record<string, unknown>)["containerId"] = "wrong";
    landed.delete(idOf("mag"));
    expect(treeCopyMismatches(plan, (id) => landed.get(id))).toHaveLength(3);
  });

  it("accepts the Magazine an internal Weapon copied without one instantiates for itself", () => {
    const plan = ok(planTreeCopy([weaponHolding("shotgun", null, "internal")], "shotgun", options()));
    const landed = new Map(plan.creates.map((c) => [c._id, JSON.parse(JSON.stringify(c.data)) as Record<string, unknown>]));
    const id = plan.creates[0]!._id;
    (landed.get(id)!["system"] as Record<string, unknown>)["ammunition"] = { type: "internal", magazineId: "instantiated" };
    expect(treeCopyMismatches(plan, (key) => landed.get(key))).toEqual([]);
  });
});

describe("planDeleteContents", () => {
  const deleted = (plan: InventoryPlan) => plan.deletes.map((d) => d._id).sort();

  it("deletes everything stored at any depth, leaving the Container to its own deletion", () => {
    const plan = ok(planDeleteContents(items, "pack"));
    expect(plan.kind).toBe("deleteContents");
    expect(deleted(plan)).toEqual(["pouch", "rifle", "rope"]);
    // Each deletion carries its data, so a failed batch can be put back.
    expect(plan.deletes.find((d) => d._id === "rope")!.data).toMatchObject({ _id: "rope", name: "rope" });
    // Planned against where each Item was.
    expect(plan.expectations).toContainEqual({ _id: "rifle", values: { "system.containerId": "pouch" } });
  });

  it("deletes a nested Container's contents only, sparing its ancestors and siblings", () => {
    const plan = ok(planDeleteContents(items, "pouch"));
    expect(deleted(plan)).toEqual(["rifle"]);
  });

  it("keeps a detachable Magazine installed in a deleted Weapon, as a Weapon's own deletion does", () => {
    const plan = ok(planDeleteContents(items, "pouch"));
    expect(plan.deletes.some((d) => d._id === "mag")).toBe(false);
    // At the root once its Weapon is gone: its stale reference is cleared.
    expect(plan.updates).toEqual([{ _id: "mag", set: { "system.containerId": null } }]);
  });

  it("deletes a locked internal Magazine with its Weapon", () => {
    const internal = [item("box", "container"), weaponHolding("gun", "tube", "internal", { containerId: "box" }), item("tube", "magazine")];
    const plan = ok(planDeleteContents(internal, "box"));
    expect(deleted(plan)).toEqual(["gun", "tube"]);
    expect(plan.updates).toEqual([]);
  });

  it("leaves Items the same deletion already includes to it", () => {
    expect(deleted(ok(planDeleteContents(items, "pack", new Set(["pack", "rope"]))))).toEqual(["pouch", "rifle"]);
    expect(planDeleteContents([item("box", "container"), item("a", "gear", { containerId: "box" })], "box", new Set(["box", "a"]))).toMatchObject({ ok: false, error: { reason: "nothingToDo" } });
  });

  it("has nothing to do for an empty Container, and refuses anything but a Container", () => {
    expect(planDeleteContents([item("empty", "container")], "empty")).toMatchObject({ ok: false, error: { reason: "nothingToDo" } });
    expect(planDeleteContents(items, "rope")).toMatchObject({ ok: false, error: { reason: "wrongType" } });
    expect(planDeleteContents(items, "nope")).toMatchObject({ ok: false, error: { reason: "notFound" } });
  });
});
