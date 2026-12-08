import { describe, expect, it } from "vitest";
import { collectActorItems } from "./collect.js";
import type { Diagnostics } from "./diagnostics.js";
import { active, change, countingIterable, note, physicalView, view } from "./test-items.js";

const collect = (items: Parameters<typeof collectActorItems>[0]) => {
  const diagnostics: Diagnostics = [];
  return { collection: collectActorItems(items, diagnostics), diagnostics };
};

describe("collectActorItems", () => {
  it("walks the original collection exactly once", () => {
    const items = [active("t1", "template"), physicalView("pack", "container"), physicalView("rope", "gear", { in: "pack" }), active("trait", "trait", { changes: [change("str", "5")] })];
    const source = countingIterable(items);
    collect(source.iterable);
    expect(source.walks()).toBe(1);
    expect(source.reads()).toBe(items.length);
  });

  it("is empty for no Items", () => {
    const { collection, diagnostics } = collect([]);
    expect(collection.itemsById.size).toBe(0);
    expect(collection.race).toEqual({ status: "none" });
    expect(collection.changes.size).toBe(0);
    expect(diagnostics).toEqual([]);
  });

  it("buckets every Item by type, by name then id, contributing or not", () => {
    const { collection } = collect([view("b", "trait", { name: "Same" }), view("a", "trait", { name: "Same" }), view("z", "trait", { name: "Alpha" })]);
    expect(collection.itemsByType.get("trait")!.map((item) => item.id)).toEqual(["z", "a", "b"]);
    expect(collection.contributing.size).toBe(0);
  });

  it("indexes enabled Changes of contributing Items by target, ordered by Item id then Change id", () => {
    const { collection } = collect([
      active("b", "trait", { changes: [change("str", "1", { id: "y" }), change("str", "2", { id: "x" })] }),
      active("a", "ability", { changes: [change("str", "3", { id: "z" }), change("tou", "4", { enabled: false })] }),
      view("c", "trait", { system: { active: false }, changes: [change("str", "9")] }),
    ]);
    const str = collection.changes.get("str")!;
    expect(str.map((entry) => `${entry.itemId}:${entry.id}`)).toEqual(["a:z", "b:x", "b:y"]);
    expect(str[0]).toMatchObject({ sourceLabel: "a", formula: "3" });
    expect(collection.changes.has("tou")).toBe(false);
  });

  it("reports and skips unknown targets and modes", () => {
    const { collection, diagnostics } = collect([
      active("a", "trait", { changes: [change("nonsense", "1"), change("skill:", "1"), change("str", "1", { mode: "multiply" as "add" })], notes: [note("nowhere", "x")] }),
    ]);
    expect(collection.changes.size).toBe(0);
    expect(diagnostics.map((d) => d.code)).toEqual(["invalidChangeTarget", "invalidChangeTarget", "invalidChangeMode", "invalidNoteTarget"]);
  });

  it("accepts dynamic Skill and Body Location targets", () => {
    const { collection } = collect([active("a", "trait", { changes: [change("skill:athletics", "5"), change("drLocation:head", "2")] })]);
    expect([...collection.changes.keys()]).toEqual(["skill:athletics", "drLocation:head"]);
  });

  it("selects one active Race and Soldier Type, and picks none when several are active", () => {
    const one = collect([active("r1", "race"), view("r2", "race", { system: { active: false } }), active("s1", "soldierType")]);
    expect(one.collection.race).toMatchObject({ status: "selected", item: { id: "r1" } });
    expect(one.collection.soldierType).toMatchObject({ status: "selected", item: { id: "s1" } });
    const two = collect([active("r1", "race", { changes: [change("str", "5")] }), active("r2", "race")]);
    expect(two.collection.race.status).toBe("conflict");
    expect(two.collection.contributing.has("r1")).toBe(false);
    expect(two.collection.changes.size).toBe(0);
    expect(two.diagnostics.filter((d) => d.code === "compositionConflict")).toHaveLength(2);
  });

  it("collects every active Template", () => {
    const { collection } = collect([active("t2", "template", { name: "B" }), active("t1", "template", { name: "A" }), view("t3", "template", { system: { active: false } })]);
    expect(collection.templates.map((item) => item.id)).toEqual(["t1", "t2"]);
  });

  it("lets a child contribute only while its parent does, and leaves supplements to themselves", () => {
    const parent = (activeState: boolean) => view("p", "ability", { system: { active: activeState }, grant: { childItemIds: ["child"], supplementItemIds: ["supp"] } });
    const child = active("child", "trait", { grant: { grantedBy: "p" }, changes: [change("str", "1")] });
    const supplement = active("supp", "trait", { grant: { grantedBy: "p" } });
    expect(collect([parent(true), child, supplement]).collection.contributing.has("child")).toBe(true);
    const off = collect([parent(false), child, supplement]).collection;
    expect(off.contributing.has("child")).toBe(false);
    expect(off.contributing.has("supp")).toBe(true);
    expect(off.changes.size).toBe(0);
  });

  it("ignores a stale parent reference that isn't reciprocal", () => {
    const parent = view("p", "ability", { system: { active: false }, grant: { childItemIds: [] } });
    const child = active("child", "trait", { grant: { grantedBy: "p" } });
    expect(collect([parent, child]).collection.contributing.has("child")).toBe(true);
  });

  it("deactivates a grant loop and reports it", () => {
    const a = active("a", "trait", { grant: { grantedBy: "b", childItemIds: ["b"] } });
    const b = active("b", "trait", { grant: { grantedBy: "a", childItemIds: ["a"] } });
    const { collection, diagnostics } = collect([a, b]);
    expect(collection.contributing.size).toBe(0);
    expect(diagnostics.some((d) => d.code === "grantCycle")).toBe(true);
  });

  it("lets physical Items contribute when equipped, at the root and not depleted", () => {
    const { collection } = collect([
      physicalView("worn", "armor", { equipped: true }),
      physicalView("spare", "armor"),
      physicalView("pack", "container", { equipped: true }),
      physicalView("stowed", "armor", { in: "pack", equipped: true }),
      physicalView("kit", "gear", { equipped: true, system: { stacking: { type: "stack", quantity: 0 } } }),
      physicalView("torch", "gear", { equipped: true, system: { stacking: { type: "stack", quantity: 2 } } }),
    ]);
    expect([...collection.contributing].sort()).toEqual(["pack", "torch", "worn"]);
    expect(collection.equippedArmor.map((item) => item.id)).toEqual(["worn"]);
    expect(collection.usable.has("kit")).toBe(false);
    expect(collection.usable.has("spare")).toBe(true);
  });

  it("makes a granted child's Actions follow the parent's activation, not just its usability", () => {
    const actions = { actions: { pinned: true, items: { go: { name: "Go" } } } };
    const weapon = (options: Parameters<typeof physicalView>[2]) =>
      physicalView("rifle", "weapon", { ...options, grant: { childItemIds: ["drill"], supplementItemIds: ["manual"] }, system: { ...actions } });
    const child = active("drill", "ability", { grant: { grantedBy: "rifle" }, system: { ...actions } });
    const supplement = active("manual", "ability", { grant: { grantedBy: "rifle" }, system: { ...actions } });
    const usableIds = (options: Parameters<typeof physicalView>[2], extra: Parameters<typeof collect>[0] = []) => {
      const { collection } = collect([weapon(options), child, supplement, ...extra]);
      return { usable: [...collection.usable].sort(), actions: collection.actions.map((a) => a.itemId).sort() };
    };
    // Equipped and carried: the parent contributes, so its child is usable.
    expect(usableIds({ equipped: true }).usable).toEqual(["drill", "manual", "rifle"]);
    // Unequipped, uncarried or stored: the Weapon's own Actions stay usable;
    // its stale active child's don't; the supplement is independent.
    expect(usableIds({ equipped: false })).toEqual({ usable: ["manual", "rifle"], actions: ["manual", "rifle"] });
    expect(usableIds({ equipped: true, carried: false }).usable).toEqual(["manual", "rifle"]);
    expect(usableIds({ equipped: true, in: "pack" }, [physicalView("pack", "container", { equipped: true })]).usable).toEqual(["manual", "pack", "rifle"]);
  });

  it("indexes a high-fanout parent's children without rescanning its child list", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `k${String(i).padStart(4, "0")}`);
    let reads = 0;
    const childItemIds = new Proxy(ids, {
      get(target, key, receiver) {
        if (key === Symbol.iterator || key === "includes" || key === "indexOf") reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const parent = active("p", "ability", { grant: { childItemIds } });
    const children = ids.map((id) => active(id, "trait", { grant: { grantedBy: "p" } }));
    const { collection } = collect([parent, ...children]);
    expect(collection.contributing.size).toBe(2001);
    expect(reads).toBe(1);
  });

  it("never infers activation for stamps", () => {
    const { collection } = collect([view("skill", "skill", { changes: [change("str", "1")] }), view("edu", "education")]);
    expect(collection.contributing.size).toBe(0);
  });

  it("indexes Conditional Notes with their owner, and Actions of usable Items", () => {
    const { collection } = collect([
      active("a", "trait", { notes: [note("allSkills", "+5 in the dark")], system: { actions: { pinned: true, items: { x: { name: "Go" } } } } }),
      view("b", "trait", { system: { active: false, actions: { pinned: false, items: { y: { name: "Stop" } } } } }),
    ]);
    expect(collection.conditionalNotes.get("allSkills")).toEqual([expect.objectContaining({ itemId: "a", value: "+5 in the dark", sourceLabel: "a" })]);
    expect(collection.actions.map((entry) => entry.actionId)).toEqual(["x"]);
    expect(collection.pinned.map((item) => item.id)).toEqual(["a"]);
  });

  it("gives the same result however Foundry orders the Items", () => {
    const items = [active("b", "trait", { changes: [change("str", "1")] }), active("a", "trait", { changes: [change("str", "2")] }), active("r", "race")];
    const forward = collect(items).collection;
    const backward = collect([...items].reverse()).collection;
    expect(backward.changes.get("str")).toEqual(forward.changes.get("str"));
    expect(backward.itemsByType.get("trait")).toEqual(forward.itemsByType.get("trait"));
  });
});
