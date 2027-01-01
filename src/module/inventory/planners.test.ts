import { describe, expect, it } from "vitest";
import type { DiscreteStorage, TankStorage } from "../items/storage.js";
import { type InventoryPlan, type PlanResult, failedExpectations, getPath, isInventoryPlan } from "./plan.js";
import {
  expectInstalled,
  installBlocker,
  planForInstalled,
  planDrain,
  planEject,
  planFill,
  planInstall,
  planItemValues,
  planRecharge,
  planRefill,
  planSwap,
  planTopUp,
  planUnload,
  planUnloadAndDelete,
} from "./planners.js";
import { ammo, detachable, loaded, magazine, snap, view, weapon } from "./test-fixtures.js";
import { executePlan } from "./execute.js";
import { ledgerOf, spendHolds } from "../execution/pending-use.js";

function ok(result: PlanResult): InventoryPlan {
  if (!result.ok) throw new Error(`expected a plan, got ${result.error.reason}`);
  return result.value;
}

function storageOf(plan: InventoryPlan): DiscreteStorage {
  return plan.updates[0]!.set["system.storage"] as DiscreteStorage;
}

// The loaded rounds as a flat list of snapshot names, head first.
function names(storage: DiscreteStorage): string[] {
  return storage.sequence.flatMap((run) => Array<string>(run.quantity).fill(storage.ammunition[run.ammunitionId]!.name));
}

const fmj = ammo("fmj", "Full Metal Jacket", 20);
const tracer = ammo("tr", "Tracer", 5);

describe("planRefill", () => {
  it("loads the pattern repeatedly up to capacity", () => {
    const v = view({ ammunition: [fmj, tracer], magazines: [magazine("m", loaded([]), { capacity: 7 })] });
    const plan = ok(planRefill(v, "m", [{ snapshot: snap(fmj), quantity: 2 }, { snapshot: snap(tracer), quantity: 1 }]));
    expect(names(storageOf(plan))).toEqual(["Full Metal Jacket", "Full Metal Jacket", "Tracer", "Full Metal Jacket", "Full Metal Jacket", "Tracer", "Full Metal Jacket"]);
    expect(plan.summary).toMatchObject({ loaded: 7, stopped: { reason: "capacity" } });
    // Loose stacks are reduced by exactly what was loaded.
    expect(plan.updates).toContainEqual({ _id: "fmj", set: { "system.quantity": 15 } });
    expect(plan.updates).toContainEqual({ _id: "tr", set: { "system.quantity": 3 } });
  });

  it("stops at the first unavailable entry rather than substituting", () => {
    const few = ammo("tr", "Tracer", 1);
    const v = view({ ammunition: [fmj, few], magazines: [magazine("m", loaded([]), { capacity: 10 })] });
    const plan = ok(planRefill(v, "m", [{ snapshot: snap(fmj), quantity: 1 }, { snapshot: snap(few), quantity: 1 }]));
    expect(names(storageOf(plan))).toEqual(["Full Metal Jacket", "Tracer", "Full Metal Jacket"]);
    expect(plan.summary.stopped).toEqual({ reason: "unavailable", ammunition: "Tracer", position: 3 });
    // An emptied stack is deleted, with its source kept for reversal.
    expect(plan.deletes.map((d) => d._id)).toEqual(["tr"]);
  });

  it("refuses a stack edited since, though it holds as many, whether it is used up or only drawn on", () => {
    for (const quantity of [2, 5]) {
      const stack = ammo("fmj", "Full Metal Jacket", quantity);
      const plan = ok(planRefill(view({ ammunition: [stack], magazines: [magazine("m", loaded([]), { capacity: 2 })] }), "m", [{ snapshot: snap(stack), quantity: 1 }]));
      expect(plan.deletes.length).toBe(quantity === 2 ? 1 : 0);
      const failures = (edit: (source: { name: string; system: { attackOverrides: unknown; weight: { actual: { base: number } }; carried?: boolean } }) => void) => {
        const now = structuredClone(stack.source) as never;
        edit(now);
        return failedExpectations({ expectations: plan.expectations.filter((e) => e._id === "fmj") }, () => now);
      };
      expect(failures(() => {})).toEqual([]);
      expect(failures((s) => { s.name = "Hollow Point"; })).toEqual(["fmj.name has changed"]);
      expect(failures((s) => { s.system.attackOverrides = { base: "9" }; })).toEqual(["fmj.system.attackOverrides has changed"]);
      expect(failures((s) => { s.system.weight.actual.base = 1; })).toEqual(["fmj.system.weight.actual.base has changed"]);
      // Nothing the rounds take with them: still good.
      expect(failures((s) => { s.system.carried = false; })).toEqual([]);
    }
  });

  it("counts the Magazine's current contents as available", () => {
    const none = ammo("fmj", "Full Metal Jacket", 0);
    const v = view({ ammunition: [none], magazines: [magazine("m", loaded([[none, 4]]), { capacity: 4 })] });
    const plan = ok(planRefill(v, "m", [{ snapshot: snap(none), quantity: 1 }]));
    expect(plan.summary.loaded).toBe(4);
    expect(plan.summary.returned).toBe(0);
  });

  it("returns displaced contents to an equivalent loose stack", () => {
    const v = view({ ammunition: [fmj, tracer], magazines: [magazine("m", loaded([[tracer, 3]]), { capacity: 2 })] });
    const plan = ok(planRefill(v, "m", [{ snapshot: snap(fmj), quantity: 1 }]));
    expect(plan.updates).toContainEqual({ _id: "tr", set: { "system.quantity": 8 } });
    expect(plan.summary.returned).toBe(3);
  });

  it("reconstructs a stack when no equivalent loose stack exists", () => {
    const v = view({ ammunition: [fmj], magazines: [magazine("m", loaded([[tracer, 2]]), { capacity: 2 })] });
    const plan = ok(planRefill(v, "m", [{ snapshot: snap(fmj), quantity: 1 }]));
    expect(plan.creates).toHaveLength(1);
    expect(plan.creates[0]!.data).toMatchObject({ name: "Tracer", type: "ammunition", system: { quantity: 2 } });
    expect(plan.expectations).toContainEqual({ _id: plan.creates[0]!._id, absent: true });
  });

  it("keeps materially different rounds apart, whatever their name, and merges set-equal Materials", () => {
    const withMaterials = (stack: ReturnType<typeof ammo>, materials: string[]) => {
      (stack.system as unknown as { materials: string[] }).materials = materials;
      return stack;
    };
    // The loose stack is ordinary; the loaded rounds of the same name are silver.
    const ordinary = ammo("fmj", "Full Metal Jacket", 20);
    const silver = withMaterials(ammo("ag", "Full Metal Jacket", 0), ["Silver", "Lead"]);
    const apart = ok(planRefill(view({ ammunition: [ordinary], magazines: [magazine("m", loaded([[silver, 2]]), { capacity: 2 })] }), "m", [{ snapshot: snap(ordinary), quantity: 1 }]));
    expect(apart.updates).not.toContainEqual({ _id: "fmj", set: { "system.quantity": 22 } });
    expect(apart.creates[0]!.data).toMatchObject({ system: { quantity: 2, materials: ["Silver", "Lead"] } });

    // The same Materials in another order and spelling are the same rounds.
    const looseSilver = withMaterials(ammo("ag2", "Full Metal Jacket", 5), ["lead", "SILVER"]);
    const merged = ok(planRefill(view({ ammunition: [ordinary, looseSilver], magazines: [magazine("m", loaded([[silver, 2]]), { capacity: 2 })] }), "m", [{ snapshot: snap(ordinary), quantity: 1 }]));
    expect(merged.updates).toContainEqual({ _id: "ag2", set: { "system.quantity": 7 } });
    expect(merged.creates).toHaveLength(0);
  });

  it("refuses an empty pattern, a bad quantity and an incompatible caliber", () => {
    const v = view({ ammunition: [fmj], magazines: [magazine("m", loaded([]))] });
    expect(planRefill(v, "m", [])).toMatchObject({ ok: false, error: { reason: "emptyPattern" } });
    expect(planRefill(v, "m", [{ snapshot: snap(fmj), quantity: 0 }])).toMatchObject({ ok: false, error: { reason: "invalidPattern" } });
    const shell = ammo("sh", "Buckshot", 5, { caliber: "12 gauge" });
    expect(planRefill(v, "m", [{ snapshot: snap(shell), quantity: 1 }])).toMatchObject({ ok: false, error: { reason: "incompatibleCaliber" } });
  });

  it("persists the pattern with its phase at the start", () => {
    const v = view({ ammunition: [fmj], magazines: [magazine("m", loaded([]), { capacity: 3 })] });
    const storage = storageOf(ok(planRefill(v, "m", [{ snapshot: snap(fmj), quantity: 1 }])));
    expect(storage.pattern?.position).toBe(0);
    expect(storage.pattern?.entries).toHaveLength(1);
  });
});

describe("planTopUp", () => {
  it("prepends rounds walking the pattern backward from its phase", () => {
    // Pattern F F T, fired 2 rounds from the head: phase 2, remaining T F F T F.
    const storage = loaded([[tracer, 1], [fmj, 2], [tracer, 1], [fmj, 1]], [[fmj, 2], [tracer, 1]], 2);
    const v = view({ ammunition: [fmj, tracer], magazines: [magazine("m", storage, { capacity: 7 })] });
    const next = storageOf(ok(planTopUp(v, "m")));
    expect(names(next)).toEqual(["Full Metal Jacket", "Full Metal Jacket", "Tracer", "Full Metal Jacket", "Full Metal Jacket", "Tracer", "Full Metal Jacket"]);
    expect(next.pattern?.position).toBe(0);
  });

  it("never reorders or removes existing rounds", () => {
    const storage = loaded([[tracer, 2]], [[fmj, 1]]);
    const v = view({ ammunition: [fmj], magazines: [magazine("m", storage, { capacity: 4 })] });
    const next = storageOf(ok(planTopUp(v, "m")));
    expect(names(next).slice(-2)).toEqual(["Tracer", "Tracer"]);
  });

  it("explains why it can't run", () => {
    const v = view({ ammunition: [fmj], magazines: [magazine("full", loaded([[fmj, 2]], [[fmj, 1]]), { capacity: 2 }), magazine("bare", loaded([]))] });
    expect(planTopUp(v, "full")).toMatchObject({ ok: false, error: { reason: "full" } });
    expect(planTopUp(v, "bare")).toMatchObject({ ok: false, error: { reason: "noPattern" } });
    const dry = view({ magazines: [magazine("m", loaded([], [[fmj, 1]]))] });
    expect(planTopUp(dry, "m")).toMatchObject({ ok: false, error: { reason: "insufficient" } });
  });
});

describe("planUnload and planDrain", () => {
  it("returns everything and keeps the pattern with its phase reset", () => {
    const storage = loaded([[fmj, 3]], [[fmj, 1]], 0);
    const v = view({ ammunition: [fmj], magazines: [magazine("m", storage)] });
    const plan = ok(planUnload(v, "m"));
    expect(storageOf(plan).sequence).toEqual([]);
    expect(storageOf(plan).pattern).not.toBeNull();
    expect(plan.updates).toContainEqual({ _id: "fmj", set: { "system.quantity": 23 } });
  });

  it("refuses an empty Magazine", () => {
    const v = view({ magazines: [magazine("m", loaded([]))] });
    expect(planUnload(v, "m")).toMatchObject({ ok: false, error: { reason: "empty" } });
  });

  it("drains a Tank back to a loose stack", () => {
    const fuel = ammo("fuel", "Napalm", 0, { caliber: "fuel" });
    const tank: TankStorage = { type: "tank", ammunition: snap(fuel), value: 30 };
    const v = view({ ammunition: [fuel], magazines: [magazine("t", tank, { capacity: 50, caliber: "fuel" })] });
    const plan = ok(planDrain(v, "t"));
    expect(plan.updates[0]!.set["system.storage"]).toEqual({ type: "tank", ammunition: null, value: 0 });
    expect(plan.updates).toContainEqual({ _id: "fuel", set: { "system.quantity": 30 } });
  });

  it("drains a Battery's charge to zero, returning nothing, and refuses an empty one", () => {
    const v = view({ magazines: [magazine("b", { type: "battery", value: 7 }, { capacity: 10 }), magazine("e", { type: "battery", value: 0 })] });
    const plan = ok(planUnload(v, "b"));
    expect(plan.kind).toBe("drain");
    expect(plan.updates).toEqual([{ _id: "b", set: { "system.storage": { type: "battery", value: 0 } } }]);
    expect(plan.creates).toEqual([]);
    expect(planDrain(v, "e")).toMatchObject({ ok: false, error: { reason: "empty" } });
  });
});

describe("planUnloadAndDelete", () => {
  const box = magazine("m", loaded([[fmj, 3]]), { capacity: 10 });

  it("returns the contents and deletes the loaded Magazine in one plan, clearing its holder's link", () => {
    const v = view({ ammunition: [fmj], magazines: [box], weapons: [weapon("w", detachable("m"))] });
    const plan = ok(planUnloadAndDelete(v, "m"));
    expect(plan.kind).toBe("unloadAndDelete");
    expect(plan.updates).toEqual([
      { _id: "fmj", set: { "system.quantity": 23 } },
      { _id: "w", set: { "system.ammunition": detachable(null) } },
    ]);
    // The Magazine is deleted as it was, loaded, so undoing restores it full.
    expect(plan.deletes).toEqual([{ _id: "m", data: box.source }]);
    expect(plan.expectations).toContainEqual({ _id: "w", values: { "system.ammunition": detachable("m") } });
  });

  it("deletes a Weapon together with its loaded internal Magazine", () => {
    const internal = { type: "internal" as const, magazine: { name: "", caliber: "9mm", capacity: 10, storageType: "magazine" as const }, magazineId: "m" };
    const v = view({ ammunition: [fmj], magazines: [box], weapons: [weapon("w", internal)] });
    const plan = ok(planUnloadAndDelete(v, "w"));
    expect(plan.deletes.map((d) => d._id)).toEqual(["m", "w"]);
    expect(planUnloadAndDelete(v, "m")).toMatchObject({ ok: false, error: { reason: "internalMagazine" } });
  });

  it("refuses an empty Magazine rather than deleting it as an Unload", () => {
    const v = view({ magazines: [magazine("e", loaded([]))] });
    expect(planUnloadAndDelete(v, "e")).toMatchObject({ ok: false, error: { reason: "empty" } });
  });
});

describe("planFill", () => {
  const fuel = ammo("fuel", "Napalm", 100, { caliber: "fuel" });
  const other = ammo("gel", "Gel", 100, { caliber: "fuel" });

  it("fills to capacity from one stack", () => {
    const v = view({ ammunition: [fuel], magazines: [magazine("t", { type: "tank", ammunition: null, value: 0 }, { capacity: 40, caliber: "fuel" })] });
    const plan = ok(planFill(v, "t", "fuel"));
    expect(plan.updates[0]!.set["system.storage"]).toMatchObject({ value: 40, ammunition: { name: "Napalm" } });
    expect(plan.updates).toContainEqual({ _id: "fuel", set: { "system.quantity": 60 } });
  });

  it("refuses a different resource while populated", () => {
    const v = view({ ammunition: [fuel, other], magazines: [magazine("t", { type: "tank", ammunition: snap(fuel), value: 5 }, { capacity: 40, caliber: "fuel" })] });
    expect(planFill(v, "t", "gel")).toMatchObject({ ok: false, error: { reason: "incompatibleTank" } });
  });
});

describe("planRecharge", () => {
  it("recharges a Battery to full without consuming ammunition", () => {
    const v = view({ magazines: [magazine("b", { type: "battery", value: 3 }, { capacity: 10 })] });
    const plan = ok(planRecharge(v, "b"));
    expect(plan.updates).toEqual([{ _id: "b", set: { "system.storage": { type: "battery", value: 10 } } }]);
    expect(plan.summary.loaded).toBe(7);
  });

  it("refuses a full Battery and an out-of-range value", () => {
    const v = view({ magazines: [magazine("b", { type: "battery", value: 10 }, { capacity: 10 })] });
    expect(planRecharge(v, "b")).toMatchObject({ ok: false, error: { reason: "nothingToDo" } });
    expect(planRecharge(v, "b", 11)).toMatchObject({ ok: false, error: { reason: "invalidAmount" } });
  });
});

describe("planItemValues", () => {
  const source = { system: { stacking: { type: "stack", quantity: 6 }, equipped: true } };

  it("sets a number expected to still be what it was worked out from, for either kind", () => {
    for (const kind of ["adjustQuantity", "useAction"] as const) {
      const plan = ok(planItemValues(kind, "knives", source, { "system.stacking.quantity": 5 }));
      expect(plan).toMatchObject({
        kind,
        creates: [],
        deletes: [],
        updates: [{ _id: "knives", set: { "system.stacking.quantity": 5 } }],
        expectations: [{ _id: "knives", values: { "system.stacking.quantity": 6 } }],
      });
    }
  });

  it("takes its turn in the Item's spend ledger, keeping the uses it has seen and dropping none unnoticed", () => {
    const spend = { path: "flags.sys.spend", execution: "count" };
    const ledger = { rev: 4, recent: [{ rev: 4, execution: "throw" }] };
    const plan = ok(planItemValues("adjustQuantity", "knives", { ...source, flags: { sys: { spend: ledger } } }, { "system.stacking.quantity": 7 }, spend));
    expect(plan.updates[0]!.set["flags.sys.spend"]).toEqual({ rev: 5, recent: [{ rev: 4, execution: "throw" }, { rev: 5, execution: "count" }] });
    expect(plan.expectations[0]).toMatchObject({ values: { "flags.sys.spend": ledger } });
  });

  // One object with charges and no ledger yet: a use and a + both worked out
  // from it. Plans cross to the executor as JSON, so what was absent must
  // still be expected absent there.
  it("refuses an Item's first spend once another came before it, in either order, and keeps that one's name when worked out again", () => {
    const path = "flags.sys.spend";
    type Source = Record<string, unknown>;
    const start = { system: { stacking: { type: "stack", quantity: 1 }, actions: { uses: { value: 3 } } } };
    const charge = (from: Source) => ok(planItemValues("useAction", "kit", from, { "system.actions.uses.value": 2 }, { path, execution: "use" }, ["system.stacking"]));
    const plus = (from: Source) => ok(planItemValues("adjustQuantity", "kit", from, { "system.stacking.quantity": 2 }, { path, execution: "count" }));
    const sent = (plan: InventoryPlan) => JSON.parse(JSON.stringify(plan)) as InventoryPlan;
    const failures = (plan: InventoryPlan, now: Source) => failedExpectations(sent(plan), () => now);
    const after = (from: Source, plan: InventoryPlan) => {
      const next = structuredClone(from);
      for (const [key, value] of Object.entries(plan.updates[0]!.set)) {
        const keys = key.split(".");
        let at = next;
        for (const k of keys.slice(0, -1)) at = (at[k] ??= {}) as Source;
        at[keys.at(-1)!] = value;
      }
      return next;
    };
    expect(isInventoryPlan(sent(charge(start)))).toBe(true);
    expect([failures(charge(start), start), failures(plus(start), start)]).toEqual([[], []]);

    // + first: the charge was allowed by there being one object.
    const two = after(start, plus(start));
    expect(failures(charge(start), two)).toEqual(["kit.system.stacking has changed", `kit.${path} has changed`]);
    // Even one that kept no ledger changes what allowed it.
    expect(failures(charge(start), { system: { stacking: { type: "stack", quantity: 2 }, actions: { uses: { value: 3 } } } })).toEqual(["kit.system.stacking has changed"]);

    // The use first: + would have replaced its entry.
    const used = after(start, charge(start));
    expect(failures(plus(start), used)).toEqual([`kit.${path} has changed`]);
    const again = after(used, plus(used));
    expect(failures(plus(used), used)).toEqual([]);
    expect(ledgerOf(getPath(again, path)).recent.map((e) => e.execution)).toEqual(["use", "count"]);
    expect(spendHolds(ledgerOf(getPath(again, path)), "use", 1)).toBe(true);
  });

  it("writes nothing that wouldn't change", () => {
    expect(planItemValues("adjustQuantity", "knives", source, { "system.stacking.quantity": 6 })).toMatchObject({ ok: false, error: { reason: "nothingToDo" } });
  });
});

describe("installation", () => {
  const m1 = magazine("m1", loaded([[fmj, 3]]));
  const m2 = magazine("m2", loaded([]));

  it("installs by writing only the Weapon's link", () => {
    const v = view({ magazines: [m1], weapons: [weapon("w", detachable(null))] });
    const plan = ok(planInstall(v, "w", "m1"));
    expect(plan.updates).toEqual([{ _id: "w", set: { "system.ammunition": detachable("m1") } }]);
  });

  it("refuses a Magazine installed in another Weapon", () => {
    const v = view({ magazines: [m1], weapons: [weapon("w", detachable(null)), weapon("other", detachable("m1"))] });
    expect(installBlocker(v, "w", "m1")).toMatchObject({ ok: false, error: { reason: "installedElsewhere", detail: "other" } });
  });

  it("refuses by family and by caliber, never by capacity", () => {
    const wrongFamily = magazine("f", loaded([]), { family: "drum" });
    const wrongCaliber = magazine("c", loaded([]), { caliber: "5.56x45mm" });
    const big = magazine("b", loaded([]), { capacity: 999 });
    const v = view({ magazines: [wrongFamily, wrongCaliber, big], weapons: [weapon("w", detachable(null))] });
    expect(installBlocker(v, "w", "f")).toMatchObject({ ok: false, error: { reason: "incompatibleFamily" } });
    expect(installBlocker(v, "w", "c")).toMatchObject({ ok: false, error: { reason: "incompatibleCaliber" } });
    expect(installBlocker(v, "w", "b").ok).toBe(true);
  });

  it("refuses to install into an internal-storage Weapon", () => {
    const internal = weapon("w", { type: "internal", magazineId: "m2", magazine: { name: "", caliber: "9mm", capacity: 5, storageType: "tube" } });
    const v = view({ magazines: [m1, m2], weapons: [internal] });
    expect(installBlocker(v, "w", "m1")).toMatchObject({ ok: false, error: { reason: "internalMagazine" } });
    expect(planEject(v, "w")).toMatchObject({ ok: false, error: { reason: "internalMagazine" } });
  });

  it("refuses a control planned against a Weapon that now holds a different Magazine than it showed", () => {
    // Shown with m1 installed; another client installed m2 since.
    const now = view({ magazines: [m1, m2], weapons: [weapon("w", detachable("m2"))] });
    expect(expectInstalled(now, "w", "m1")).toMatchObject({ ok: false, error: { reason: "stale" } });
    // Shown empty: a Load is refused once something is installed, never turned into a Swap.
    expect(expectInstalled(now, "w", null)).toMatchObject({ ok: false, error: { reason: "stale" } });
    expect(expectInstalled(view({ magazines: [m1], weapons: [weapon("w", detachable(null))] }), "w", "m1")).toMatchObject({ ok: false, error: { reason: "stale" } });
    expect(expectInstalled(now, "w", "m2")).toMatchObject({ ok: true });
    expect(expectInstalled(now, "gone", "m2")).toMatchObject({ ok: false, error: { reason: "notFound" } });
  });

  it("makes an installation control's plan carry the Weapon's link once", () => {
    const v = view({ magazines: [m1, m2], weapons: [weapon("w", detachable("m1"))] });
    const swap = ok(planForInstalled(v, "w", "m1", () => planSwap(v, "w", "m2")));
    expect(swap.expectations).toEqual(ok(planSwap(v, "w", "m2")).expectations);
    expect(planForInstalled(v, "w", null, () => planSwap(v, "w", "m2"))).toMatchObject({ ok: false, error: { reason: "stale" } });
  });

  it("ejects leaving the Magazine's contents untouched", () => {
    const v = view({ magazines: [m1], weapons: [weapon("w", detachable("m1"))] });
    const plan = ok(planEject(v, "w"));
    expect(plan.updates).toEqual([{ _id: "w", set: { "system.ammunition": detachable(null) } }]);
  });

  it("swaps in one write and falls back to install when empty", () => {
    const full = view({ magazines: [m1, m2], weapons: [weapon("w", detachable("m1"))] });
    expect(ok(planSwap(full, "w", "m2"))).toMatchObject({ kind: "swap", updates: [{ _id: "w", set: { "system.ammunition": detachable("m2") } }] });
    const empty = view({ magazines: [m1, m2], weapons: [weapon("w", detachable(null))] });
    expect(ok(planSwap(empty, "w", "m2")).kind).toBe("install");
  });

  it("makes an installed Magazine follow its Weapon, and ejects it at the Weapon's level", () => {
    const stored = (m: typeof m1, containerId: string | null) => ({ ...m, system: { ...m.system, containerId } });
    const inPouch = (w: ReturnType<typeof weapon>) => ({ ...w, system: { ...w.system, containerId: "pack" } });
    // Installing a stored Magazine clears its own reference, expecting it unchanged.
    const install = ok(planInstall(view({ magazines: [stored(m1, "pouch")], weapons: [weapon("w", detachable(null))] }), "w", "m1"));
    expect(install.updates).toContainEqual({ _id: "m1", set: { "system.containerId": null } });
    expect(install.expectations).toContainEqual({ _id: "m1", values: { "system.containerId": "pouch" } });
    // Ejecting from a Weapon in a Container puts the Magazine in that Container.
    const eject = ok(planEject(view({ magazines: [stored(m1, null)], weapons: [inPouch(weapon("w", detachable("m1")))] }), "w"));
    expect(eject.updates).toContainEqual({ _id: "m1", set: { "system.containerId": "pack" } });
    // A root Weapon ejects to the root, with nothing extra to write.
    expect(ok(planEject(view({ magazines: [m1], weapons: [weapon("w", detachable("m1"))] }), "w")).updates).toHaveLength(1);
    // A swap does both.
    const swap = ok(planSwap(view({ magazines: [stored(m1, null), stored(m2, "pouch")], weapons: [inPouch(weapon("w", detachable("m1")))] }), "w", "m2"));
    expect(swap.updates).toEqual([
      { _id: "w", set: { "system.ammunition": detachable("m2") } },
      { _id: "m1", set: { "system.containerId": "pack" } },
      { _id: "m2", set: { "system.containerId": null } },
    ]);
  });
});

describe("contents and placement", () => {
  const x = magazine("x", loaded([[fmj, 3]], [[fmj, 1]]));
  const y = magazine("y", loaded([[fmj, 2]], [[fmj, 1]]));
  const z = magazine("z", loaded([[fmj, 4]], [[fmj, 1]]));
  const tube = { type: "internal" as const, magazineId: "i", magazine: { name: "", caliber: "9mm", capacity: 10, storageType: "tube" as const } };
  const planners = {
    topUp: (v: ReturnType<typeof view>, id: string) => planTopUp(v, id),
    unload: (v: ReturnType<typeof view>, id: string) => planUnload(v, id),
    refill: (v: ReturnType<typeof view>, id: string) => planRefill(v, id, [{ snapshot: snap(fmj), quantity: 1 }]),
  };

  // Executes against plain documents built from a view, after `meanwhile`
  // changes them; returns the result and the documents.
  async function commit(plan: InventoryPlan, v: ReturnType<typeof view>, meanwhile: (docs: Record<string, Record<string, unknown>>) => void = () => {}) {
    const docs: Record<string, Record<string, unknown>> = {};
    for (const item of [...v.ammunition, ...v.magazines, ...v.weapons]) docs[item.id] = structuredClone(item.source);
    meanwhile(docs);
    const before = structuredClone(docs);
    const result = await executePlan(plan, { actorId: "a", label: "Top-Up" }, {
      lookup: (id) => (docs[id] ? structuredClone(docs[id]) : undefined),
      all: () => Object.values(docs).map((doc) => structuredClone(doc)),
      apply: async (next) => {
        for (const update of next.updates) for (const [path, value] of Object.entries(update.set)) {
          const [root, key] = path.split(".") as [string, string];
          (docs[update._id]![root] as Record<string, unknown>)[key] = value;
        }
      },
      newId: () => "rec",
      now: () => 0,
    });
    return { result, docs, before };
  }

  it("refuses a detachable Magazine's rounds while installed, here or in another Weapon, from every content planner", () => {
    const v = view({ ammunition: [fmj], magazines: [x, y, z], weapons: [weapon("w", detachable("x")), weapon("other", detachable("z"))] });
    for (const plan of Object.values(planners)) {
      expect(plan(v, "x")).toMatchObject({ ok: false, error: { reason: "contentsInstalled", detail: "w" } });
      expect(plan(v, "z")).toMatchObject({ ok: false, error: { reason: "contentsInstalled", detail: "other" } });
      expect(plan(v, "y").ok).toBe(true);
    }
  });

  it("manages a spare with nothing installed, changing it alone and expecting it still a spare", () => {
    const v = view({ ammunition: [fmj], magazines: [x, y], weapons: [weapon("w", detachable(null))] });
    const plan = ok(planUnload(v, "y"));
    expect(plan.updates.map((u) => u._id).sort()).toEqual(["fmj", "y"]);
    expect(plan.expectations).toContainEqual({ _id: "y", unheld: true });
    // No Weapon's link is expected: what a Weapon holds isn't the target.
    expect(plan.expectations.some((e) => e._id === "w")).toBe(false);
  });

  it("commits a spare's operation whatever the displayed Weapon's link became, never retargeting it", async () => {
    const v = view({ ammunition: [fmj], magazines: [x, y, z], weapons: [weapon("w", detachable("x"))] });
    const plan = ok(planUnload(v, "y"));
    // Meanwhile w swapped x for z: unrelated to y.
    const { result, docs } = await commit(plan, v, (d) => void ((d["w"]!["system"] as Record<string, unknown>)["ammunition"] = detachable("z")));
    expect(result.ok).toBe(true);
    expect((docs["y"]!["system"] as { storage: DiscreteStorage }).storage.sequence).toEqual([]);
    expect((docs["x"]!["system"] as { storage: DiscreteStorage }).storage).toEqual(x.system.storage);
    expect((docs["z"]!["system"] as { storage: DiscreteStorage }).storage).toEqual(z.system.storage);
    expect((docs["fmj"]!["system"] as { quantity: number }).quantity).toBe(22);
  });

  it("fails safely when the spare is installed before the operation commits, in any Weapon", async () => {
    const v = view({ ammunition: [fmj], magazines: [x, y], weapons: [weapon("w", detachable("x")), weapon("other", detachable(null))] });
    const plan = ok(planTopUp(v, "y"));
    const { result, docs, before } = await commit(plan, v, (d) => void ((d["other"]!["system"] as Record<string, unknown>)["ammunition"] = detachable("y")));
    expect(result).toMatchObject({ ok: false, error: { reason: "stale" } });
    // Refused before anything was written.
    expect(docs).toEqual(before);
  });

  it("leaves internal storage manageable, and Batteries and Tanks managed in place", () => {
    const fuel = ammo("fuel", "Napalm", 10, { caliber: "fuel" });
    const v = view({
      ammunition: [fmj, fuel],
      magazines: [magazine("i", loaded([[fmj, 2]], [[fmj, 1]])), magazine("b", { type: "battery", value: 1 }), magazine("t", { type: "tank", ammunition: null, value: 0 }, { caliber: "fuel" })],
      weapons: [weapon("tube", tube), weapon("rifle", detachable("b")), weapon("thrower", detachable("t", ["stanag"], "fuel"))],
    });
    expect(ok(planTopUp(v, "i")).expectations.some((e) => e.unheld)).toBe(false);
    expect(planUnload(v, "i").ok).toBe(true);
    expect(planRecharge(v, "b").ok).toBe(true);
    expect(planFill(v, "t", "fuel").ok).toBe(true);
  });

  it("keeps Unload & Delete as cleanup of an installed Magazine", () => {
    const v = view({ ammunition: [fmj], magazines: [x], weapons: [weapon("w", detachable("x"))] });
    expect(ok(planUnloadAndDelete(v, "x")).deletes.map((d) => d._id)).toEqual(["x"]);
  });

  it("can't verify a placement without the documents, so refuses", async () => {
    const v = view({ ammunition: [fmj], magazines: [y] });
    const result = await executePlan(ok(planUnload(v, "y")), { actorId: "a", label: "Unload" }, {
      lookup: (id) => structuredClone([...v.ammunition, ...v.magazines].find((item) => item.id === id)?.source),
      apply: async () => {},
      newId: () => "rec",
      now: () => 0,
    });
    expect(result).toMatchObject({ ok: false, error: { reason: "stale" } });
  });
});
