import { describe, expect, it } from "vitest";
import { type StepResults, type StepRun, runSteps, sameValue, spendState, unfinishedSteps } from "./pending-use.js";

type Record_ = { id: string; steps: StepResults };

// Steps that count their runs and can be made to fail.
function harness(failing: Set<string>) {
  const runs: string[] = [];
  const saved: string[][] = [];
  const step = (name: StepRun<Record_>["name"], result?: unknown): StepRun<Record_> => ({
    name,
    run: async () => {
      runs.push(name);
      if (failing.has(name)) throw new Error(`${name} failed`);
      return result;
    },
  });
  const save = async (r: Record_) => {
    saved.push(Object.keys(r.steps));
  };
  return { runs, saved, step, save };
}

describe("runSteps", () => {
  it("retries only the card after a failed card creation that followed its Regions", async () => {
    const failing = new Set(["card"]);
    const h = harness(failing);
    const record: Record_ = { id: "exec", steps: {} };
    const steps = [h.step("item"), h.step("magazine"), h.step("freeze", { areas: [] }), h.step("deliveries", { lines: [] }), h.step("regions", [{ key: "1.1.1", ids: ["r1"] }]), h.step("card", "msg1")];
    const first = await runSteps(record, steps, h.save);
    expect(first).toMatchObject({ done: false, failed: "card" });
    expect(record.steps).toEqual({ item: true, magazine: true, freeze: { areas: [] }, deliveries: { lines: [] }, regions: [{ key: "1.1.1", ids: ["r1"] }] });
    expect(unfinishedSteps(record.steps, ["item", "magazine", "freeze", "deliveries", "regions", "card"])).toEqual(["card"]);
    // The retry (after a reload the record comes back from its flag).
    failing.delete("card");
    const reloaded: Record_ = JSON.parse(JSON.stringify(record));
    expect(await runSteps(reloaded, steps, h.save)).toEqual({ done: true });
    expect(h.runs).toEqual(["item", "magazine", "freeze", "deliveries", "regions", "card", "card"]);
    expect(reloaded.steps.card).toBe("msg1");
  });

  it("never re-spends the Item after a failed Magazine write", async () => {
    const failing = new Set(["magazine"]);
    const h = harness(failing);
    const record: Record_ = { id: "exec", steps: {} };
    const steps = [h.step("item"), h.step("magazine"), h.step("card", "msg")];
    expect(await runSteps(record, steps, h.save)).toMatchObject({ done: false, failed: "magazine" });
    expect(h.saved).toEqual([["item"]]);
    failing.clear();
    expect(await runSteps(record, steps, h.save)).toEqual({ done: true });
    expect(h.runs.filter((r) => r === "item")).toHaveLength(1);
    expect(h.runs.filter((r) => r === "magazine")).toHaveLength(2);
  });

  it("reserves the spend at the roll, so a use resumed after another drew on the Magazine writes nothing over it", async () => {
    // Reserved at the roll: 5 → 4. The review is closed; another Action
    // fires two from the same Magazine (4 → 2); the use is resumed.
    const h = harness(new Set());
    const record: Record_ = { id: "exec", steps: {} };
    const all = [h.step("item"), h.step("magazine"), h.step("card", "msg")];
    await runSteps(record, all.slice(0, 2), h.save);
    const resumed: Record_ = JSON.parse(JSON.stringify(record));
    expect(await runSteps(resumed, all, h.save)).toEqual({ done: true });
    expect(h.runs).toEqual(["item", "magazine", "card"]);
    // And a write is only ever made over the state the roll found.
    const before = { "system.storage.value": 5 };
    const after = { "system.storage.value": 4 };
    expect([5, 4, 2].map((value) => spendState({ "system.storage.value": value }, before, after))).toEqual(["before", "after", "conflict"]);
    // Discrete storage compares by value, key order aside.
    const sequence = { "system.storage": { sequence: [{ round: "a", quantity: 3 }], snapshots: {} } };
    expect(spendState({ "system.storage": { snapshots: {}, sequence: [{ quantity: 3, round: "a" }] } }, sequence, { "system.storage": { sequence: [], snapshots: {} } })).toBe("before");
    expect(sameValue([1, 2], { 0: 1, 1: 2 })).toBe(false);
  });

  it("keeps a completed step in memory when only its save failed", async () => {
    const h = harness(new Set());
    const record: Record_ = { id: "exec", steps: {} };
    let saves = 0;
    const flaky = async () => {
      if (saves++ === 0) throw new Error("save failed");
    };
    expect(await runSteps(record, [h.step("item"), h.step("card", null)], flaky)).toMatchObject({ done: false, failed: "item" });
    expect(await runSteps(record, [h.step("item"), h.step("card", null)], flaky)).toEqual({ done: true });
    expect(h.runs).toEqual(["item", "card"]);
    // A null result still marks the step done.
    expect("card" in record.steps).toBe(true);
  });
});
