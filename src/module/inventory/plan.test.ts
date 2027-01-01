import { describe, expect, it } from "vitest";
import { type InventoryPlan, failedExpectations, getPath, isInventoryPlan, recordPlan, reversalPlan, sameValue, stableStringify } from "./plan.js";

describe("isInventoryPlan", () => {
  it("accepts a plan and rejects what a refused planner leaves behind", () => {
    const plan: InventoryPlan = { kind: "unload", creates: [], updates: [], deletes: [], expectations: [], summary: { loaded: 0, returned: 0, stopped: null } };
    expect(isInventoryPlan(plan)).toBe(true);
    expect(isInventoryPlan(undefined)).toBe(false);
    expect(isInventoryPlan({ kind: "unload" })).toBe(false);
  });
});

describe("stableStringify", () => {
  it("ignores key order", () => {
    expect(stableStringify({ a: 1, b: { c: 2, d: 3 } })).toBe(stableStringify({ b: { d: 3, c: 2 }, a: 1 }));
    expect(sameValue([1, { x: 1 }], [1, { x: 1 }])).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
  });
});

describe("getPath", () => {
  it("reads dotted paths", () => {
    expect(getPath({ system: { quantity: 3 } }, "system.quantity")).toBe(3);
    expect(getPath({ system: {} }, "system.quantity")).toBeUndefined();
  });
});

describe("failedExpectations", () => {
  const docs: Record<string, Record<string, unknown>> = { a: { system: { quantity: 5 } } };
  const lookup = (id: string) => docs[id];

  it("passes when the world matches the plan's preconditions", () => {
    expect(failedExpectations({ expectations: [{ _id: "a", values: { "system.quantity": 5 } }, { _id: "b", absent: true }] }, lookup)).toEqual([]);
  });

  it("reports stale values, missing documents, and unexpected ones", () => {
    expect(failedExpectations({ expectations: [{ _id: "a", values: { "system.quantity": 4 } }] }, lookup)).toHaveLength(1);
    expect(failedExpectations({ expectations: [{ _id: "z", values: {} }] }, lookup)).toHaveLength(1);
    expect(failedExpectations({ expectations: [{ _id: "a", absent: true }] }, lookup)).toHaveLength(1);
    expect(failedExpectations({ expectations: [{ _id: "a", missing: ["system.ledger"] }] }, lookup)).toEqual([]);
    expect(failedExpectations({ expectations: [{ _id: "a", missing: ["system.quantity"] }] }, lookup)).toEqual(["a.system.quantity has changed"]);
  });
});

describe("reversal", () => {
  const plan: InventoryPlan = {
    kind: "refill",
    creates: [{ _id: "new1", data: { _id: "new1", type: "ammunition", system: { quantity: 2 } } }],
    updates: [{ _id: "m", set: { "system.storage": { type: "battery", value: 9 } } }],
    deletes: [{ _id: "old", data: { _id: "old", type: "ammunition", system: { quantity: 0 } } }],
    expectations: [],
    summary: { loaded: 0, returned: 0, stopped: null },
  };
  const before: Record<string, Record<string, unknown>> = { m: { system: { storage: { type: "battery", value: 1 } } } };
  const record = recordPlan(plan, (id) => before[id], { id: "r", actorId: "actor", label: "Refill", timestamp: 0 });

  it("records each updated path's prior value", () => {
    expect(record.updates).toEqual([{ _id: "m", before: { "system.storage": { type: "battery", value: 1 } }, after: { "system.storage": { type: "battery", value: 9 } } }]);
  });

  it("records a deleted document as it is when it goes, not as it was planned from", () => {
    const now = { ...before, old: { _id: "old", type: "ammunition", sort: 7, system: { quantity: 0, carried: false } } };
    const { deletes } = recordPlan(plan, (id) => (now as typeof before)[id], { id: "r", actorId: "actor", label: "Refill", timestamp: 0 });
    expect(deletes).toEqual([{ _id: "old", data: now.old }]);
  });

  it("restores updates, recreates deletions, and deletes creations", () => {
    const reversal = reversalPlan(record);
    expect(reversal.updates).toEqual([{ _id: "m", set: { "system.storage": { type: "battery", value: 1 } } }]);
    expect(reversal.creates.map((c) => c._id)).toEqual(["old"]);
    expect(reversal.deletes.map((d) => d._id)).toEqual(["new1"]);
  });

  it("requires the recorded after-state, so a later change makes it stale", () => {
    const reversal = reversalPlan(record);
    const now: Record<string, Record<string, unknown>> = {
      m: { system: { storage: { type: "battery", value: 9 } } },
      new1: { type: "ammunition", system: { quantity: 2 } },
    };
    expect(failedExpectations(reversal, (id) => now[id])).toEqual([]);
    now["new1"] = { type: "ammunition", system: { quantity: 1 } };
    expect(failedExpectations(reversal, (id) => now[id])).toHaveLength(1);
  });
});
