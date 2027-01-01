import { describe, expect, it } from "vitest";
import { type ExecuteDeps, executePlan } from "./execute.js";
import { type InventoryPlan, compensationPlan, isInventoryPlan, landedRecord, recordPlan, reversalPlan } from "./plan.js";

type Docs = Record<string, Record<string, unknown>>;

// An in-memory Actor whose writes land in full, not at all, or only for
// the first `landing` of the plan's operations (creates, then updates, then
// deletes — Foundry's order), like a batch the server stops partway.
function world(initial: Docs, behaviour: { landing?: number; throws?: boolean; failCompensation?: boolean } = {}) {
  const docs: Docs = structuredClone(initial);
  let calls = 0;
  const deps: ExecuteDeps = {
    lookup: (id) => (docs[id] ? structuredClone(docs[id]) : undefined),
    apply: async (plan) => {
      calls++;
      const compensating = plan.kind === "compensation";
      if (compensating && behaviour.failCompensation) throw new Error("compensation refused");
      const landing = compensating ? 3 : (behaviour.landing ?? 3);
      const steps = [
        () => plan.creates.forEach((c) => (docs[c._id] = structuredClone(c.data))),
        () =>
          plan.updates.forEach((u) => {
            for (const [path, value] of Object.entries(u.set)) {
              const [root, key] = path.split(".") as [string, string];
              ((docs[u._id]![root] ??= {}) as Record<string, unknown>)[key] = structuredClone(value);
            }
          }),
        () => plan.deletes.forEach((d) => delete docs[d._id]),
      ];
      steps.slice(0, landing).forEach((step) => step());
      if (behaviour.throws) throw new Error("server said no");
    },
    all: () => Object.values(docs),
    newId: () => "rec",
    now: () => 0,
  };
  return { docs, deps, calls: () => calls };
}

const initial: Docs = {
  stack: { _id: "stack", system: { quantity: 30 } },
  mag: { _id: "mag", system: { storage: { type: "battery", value: 0 } } },
};

// Loads 20 of the 30 into the Magazine, creating a leftover stack.
const plan: InventoryPlan = {
  kind: "refill",
  creates: [{ _id: "leftover", data: { _id: "leftover", system: { quantity: 1 } } }],
  updates: [
    { _id: "stack", set: { "system.quantity": 10 } },
    { _id: "mag", set: { "system.storage": { type: "battery", value: 20 } } },
  ],
  deletes: [],
  expectations: [
    { _id: "stack", values: { "system.quantity": 30 } },
    { _id: "mag", values: { "system.storage": { type: "battery", value: 0 } } },
    { _id: "leftover", absent: true },
  ],
  summary: { loaded: 20, returned: 0, stopped: null },
};
const meta = { actorId: "actor", label: "Load" };

describe("executePlan", () => {
  it("succeeds only when the whole write is visible", async () => {
    const { deps, docs } = world(initial);
    const result = await executePlan(plan, meta, deps);
    expect(result.ok).toBe(true);
    expect(docs["stack"]!["system"]).toEqual({ quantity: 10 });
  });

  it("refuses a stale plan without writing", async () => {
    const { deps, calls } = world({ ...initial, stack: { _id: "stack", system: { quantity: 10 } } });
    expect(await executePlan(plan, meta, deps)).toMatchObject({ ok: false, error: { reason: "stale" } });
    expect(calls()).toBe(0);
  });

  it("reports a refused write that returned normally as rejected, not success", async () => {
    // Foundry surfaces a server-side rejection as a notification; the
    // batch call itself resolves.
    const { deps } = world(initial, { landing: 0 });
    expect(await executePlan(plan, meta, deps)).toMatchObject({ ok: false, error: { reason: "rejected" } });
  });

  it("reports a thrown write that changed nothing as rejected, with the error", async () => {
    const { deps } = world(initial, { landing: 0, throws: true });
    expect(await executePlan(plan, meta, deps)).toMatchObject({ ok: false, error: { reason: "rejected", detail: "server said no" } });
  });

  it("rolls back a partially applied write", async () => {
    const { deps, docs } = world(initial, { landing: 1 });
    expect(await executePlan(plan, meta, deps)).toMatchObject({ ok: false, error: { reason: "rolledBack" } });
    expect(docs).toEqual(initial);
  });

  it("deletes, records and puts back what goes with a deleted Item, at any depth, whether undone or rolled back", async () => {
    const owned: Docs = {
      stack: { _id: "stack", name: "Rounds" },
      child: { _id: "child", name: "Edited", system: { active: false } },
      grandchild: { _id: "grandchild", name: "Deep" },
      other: { _id: "other", name: "Elsewhere" },
    };
    const goes: Record<string, string[]> = { stack: ["child"], child: ["grandchild"] };
    const remove: InventoryPlan = { kind: "refill", creates: [], updates: [{ _id: "other", set: { "system.x": 1 } }], deletes: [{ _id: "stack", data: { _id: "stack", name: "As planned" } }], expectations: [], summary: { loaded: 0, returned: 0, stopped: null } };
    const { deps, docs } = world(owned);
    const done = await executePlan(remove, meta, { ...deps, dependents: (id) => goes[id] ?? [] });
    if (!done.ok) throw new Error(done.error.reason);
    // Each before what would take it along.
    expect(done.value.deletes.map((d) => d._id)).toEqual(["grandchild", "child", "stack"]);
    expect(Object.keys(docs)).toEqual(["other"]);
    await executePlan(reversalPlan(done.value), meta, { ...deps, dependents: () => [] });
    for (const id of ["stack", "child", "grandchild"]) expect(docs[id]).toEqual(owned[id]);

    // The deletion lands, the update doesn't.
    const partly = world(owned);
    const apply = partly.deps.apply;
    const result = await executePlan(remove, meta, { ...partly.deps, dependents: (id) => goes[id] ?? [], apply: (plan) => apply(plan.kind === "refill" ? { ...plan, updates: [] } : plan) });
    expect(result).toMatchObject({ ok: false, error: { reason: "rolledBack" } });
    expect(partly.docs).toEqual(owned);
  });

  it("undoes a creation with all it granted, and only while all of that is as it was once it landed", async () => {
    type Flags = { "100dos": { childItemIds: string[]; supplementItemIds: string[] } };
    const flags = (children: string[], supplements: string[] = []): Flags => ({ "100dos": { childItemIds: children, supplementItemIds: supplements } });
    // The stack is given a child and a supplement as it is created, and the
    // child a supplement of its own.
    const setup = async () => {
      const { deps, docs, calls } = world({ ...initial, trait: { _id: "trait", name: "Linked later" } });
      const own = (id: string) => (docs[id]?.["flags"] as Flags | undefined)?.["100dos"];
      const dependents = (id: string) => own(id)?.childItemIds ?? [];
      const granted = (id: string) => [...dependents(id), ...(own(id)?.supplementItemIds ?? [])].filter((given) => docs[given]);
      const withGrants: ExecuteDeps = { ...deps, dependents, granted, apply: async (next) => {
        await deps.apply(next);
        if (next.kind !== "refill") return;
        Object.assign(docs["leftover"]!, { name: "Rounds", sort: 0, _stats: { modifiedTime: 1 }, flags: flags(["granted"], ["extra"]) });
        docs["granted"] = { _id: "granted", name: "Granted", system: { active: true }, flags: flags([], ["nested"]) };
        docs["extra"] = { _id: "extra", name: "Extra", grantedBy: "leftover" };
        docs["nested"] = { _id: "nested", name: "Extra", grantedBy: "granted" };
      } };
      const done = await executePlan(plan, meta, withGrants);
      if (!done.ok) throw new Error(done.error.reason);
      // As the requester has it back from the executor.
      const undo = () => executePlan(reversalPlan(JSON.parse(JSON.stringify(done.value))), meta, withGrants);
      return { docs, undo, calls };
    };
    const changes: Record<string, (docs: Docs) => void> = {
      "a child linked": (docs) => (docs["leftover"]!["flags"] = flags(["granted", "trait"], ["extra"])),
      "a child unlinked": (docs) => (docs["leftover"]!["flags"] = flags([], ["extra"])),
      "the stack renamed": (docs) => (docs["leftover"]!["name"] = "Mine"),
      "the stack's count": (docs) => (docs["leftover"]!["system"] = { quantity: 2 }),
      "its child edited": (docs) => (docs["granted"]!["system"] = { active: false }),
      "its child gone": (docs) => delete docs["granted"],
      "its supplement edited": (docs) => (docs["extra"]!["name"] = "Mine"),
      "a nested supplement moved": (docs) => (docs["nested"]!["grantedBy"] = "trait"),
    };
    for (const [name, change] of Object.entries(changes)) {
      const { docs, undo, calls } = await setup();
      change(docs);
      const before = structuredClone(docs);
      expect(await undo(), name).toMatchObject({ ok: false, error: { reason: "stale" } });
      expect(docs, name).toEqual(before);
      expect(calls(), name).toBe(1);
    }
    // Unchanged, or only written again and moved in its list: undone whole.
    const { docs, undo } = await setup();
    Object.assign(docs["leftover"]!, { sort: 100, _stats: { modifiedTime: 2 } });
    expect(await undo()).toMatchObject({ ok: true });
    expect(docs).toEqual({ ...initial, trait: { _id: "trait", name: "Linked later" } });
  });

  it("rolls back what a partly landed creation granted, and never a supplement that was there before", async () => {
    const grants: Record<string, string[]> = { leftover: ["new", "old"], new: ["deep"] };
    const before: Docs = { ...initial, old: { _id: "old", name: "Extra" } };
    const { deps, docs } = world(before, { landing: 1 });
    const result = await executePlan(plan, meta, { ...deps, granted: (id) => (grants[id] ?? []).filter((given) => docs[given]), apply: async (next) => {
      await deps.apply(next);
      if (next.kind === "refill") for (const id of ["new", "deep"]) docs[id] = { _id: id, name: "Extra" };
    } });
    expect(result).toMatchObject({ ok: false, error: { reason: "rolledBack" } });
    expect(docs).toEqual(before);
  });

  it("refuses an Undo that would take along an Item it doesn't list", async () => {
    const { deps, docs, calls } = world(initial);
    const done = await executePlan(plan, meta, deps);
    if (!done.ok) throw new Error(done.error.reason);
    docs["late"] = { _id: "late" };
    expect(await executePlan(reversalPlan(done.value), meta, { ...deps, dependents: (id) => (id === "leftover" ? ["late"] : []) })).toMatchObject({ ok: false, error: { reason: "stale" } });
    expect([calls(), docs["late"] !== undefined, docs["leftover"] !== undefined]).toEqual([1, true, true]);
  });

  it("says so when a partial write can't be rolled back", async () => {
    const { deps, docs } = world(initial, { landing: 1, failCompensation: true });
    expect(await executePlan(plan, meta, deps)).toMatchObject({ ok: false, error: { reason: "irreversible" } });
    expect(docs["leftover"]).toBeDefined();
  });

  it("serializes nothing itself: two plans against the same state both pass validation", async () => {
    // Why a single executor is needed: each validation sees 30 rounds.
    const { deps, docs } = world(initial);
    const second: InventoryPlan = { ...plan, creates: [], expectations: plan.expectations.slice(0, 1), updates: [{ _id: "stack", set: { "system.quantity": 10 } }] };
    await executePlan(plan, meta, deps);
    // Run in order, the second is stale — the executor's queue is what
    // guarantees this order across clients.
    expect(await executePlan(second, meta, deps)).toMatchObject({ ok: false, error: { reason: "stale" } });
    expect(docs["stack"]!["system"]).toEqual({ quantity: 10 });
  });
});

describe("what an operation reports for Debug Mode", () => {
  const reported = async (behaviour: Parameters<typeof world>[1], start = initial) => {
    const events: { event: string; details: Record<string, unknown> }[] = [];
    const { deps } = world(start, behaviour);
    await executePlan(plan, meta, { ...deps, report: (event, details) => events.push({ event, details: details as Record<string, unknown> }) });
    return events;
  };

  it("names the operation, its size, its Items and its outcome", async () => {
    const [applied, ...rest] = await reported({}, { ...initial, stack: { ...initial["stack"], name: "FMJ" } });
    expect(rest).toEqual([]);
    expect(applied).toMatchObject({
      event: "applied",
      details: { label: "Load", kind: "refill", operation: "rec", size: { creates: 1, updates: 2, deletes: 0 }, items: { updates: [{ id: "stack", name: "FMJ", paths: ["system.quantity"] }, { id: "mag" }], creates: [{ id: "leftover" }] } },
    });
    expect(await reported({}, { ...initial, stack: { _id: "stack", system: { quantity: 1 } } })).toMatchObject([{ event: "refused: stale, nothing written", details: { failures: ["stack.system.quantity has changed"] } }]);
    expect(await reported({ landing: 0, throws: true })).toMatchObject([{ event: "rejected: nothing written", details: { detail: "server said no" } }]);
  });

  it("follows a partial write through its rollback, and says what is left when that fails", async () => {
    expect(await reported({ landing: 1 })).toMatchObject([
      { event: "partly applied: rolling back what landed", details: { rollback: { kind: "compensation", size: { creates: 0, updates: 0, deletes: 1 } } } },
      { event: "rolled back: nothing changed", details: { rollbackError: null } },
    ]);
    const [, left] = await reported({ landing: 1, failCompensation: true });
    expect(left).toMatchObject({ event: "not rolled back: the inventory is partly changed", details: { remaining: { creates: [{ _id: "leftover" }] } } });
    expect(String(left!.details["rollbackError"])).toContain("compensation refused");
  });
});

describe("landedRecord", () => {
  const record = recordPlan(plan, (id) => initial[id], { id: "r", actorId: "a", label: "x", timestamp: 0 });

  it("classifies applied, none and partial", () => {
    expect(landedRecord(record, (id) => initial[id]).state).toBe("none");
    const after: Docs = { ...initial, leftover: {}, stack: { system: { quantity: 10 } }, mag: { system: { storage: { type: "battery", value: 20 } } } };
    expect(landedRecord(record, (id) => after[id]).state).toBe("applied");
    const half: Docs = { ...initial, leftover: {} };
    const partial = landedRecord(record, (id) => half[id]);
    expect(partial.state).toBe("partial");
    expect(partial.landed.creates.map((c) => c._id)).toEqual(["leftover"]);
    expect(partial.landed.updates).toEqual([]);
    expect(compensationPlan(partial.landed).deletes.map((d) => d._id)).toEqual(["leftover"]);
  });

  it("ignores paths whose value doesn't change", () => {
    const same = recordPlan({ ...plan, creates: [], updates: [{ _id: "stack", set: { "system.quantity": 30 } }] }, (id) => initial[id], { id: "r", actorId: "a", label: "x", timestamp: 0 });
    expect(landedRecord(same, (id) => initial[id]).state).toBe("applied");
  });
});

describe("isInventoryPlan", () => {
  it("accepts a plan and rejects malformed requests", () => {
    expect(isInventoryPlan(plan)).toBe(true);
    expect(isInventoryPlan(JSON.parse(JSON.stringify(plan)))).toBe(true);
    expect(isInventoryPlan({ ...plan, updates: [{ set: {} }] })).toBe(false);
    expect(isInventoryPlan({ ...plan, creates: "x" })).toBe(false);
    expect(isInventoryPlan({ ...plan, expectations: [{ _id: "a", absent: "yes" }] })).toBe(false);
    expect(isInventoryPlan(null)).toBe(false);
  });
});
