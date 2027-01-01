import { describe, expect, it } from "vitest";
import { APPLIED_KEPT, LEDGER_KEPT, type StepResults, type StepRun, alreadyApplied, applicationKey, keepWrite, ledgerCovers, ledgerOf, markApplied, nextLedger, paidAt, readWrite, runSteps, sameValue, spendCheck, spendHolds, unfinishedSteps } from "./pending-use.js";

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
    // And a write is only ever made over the state the roll found; a
    // matching value alone is never this use's payment, only its ledger is.
    const before = { "system.storage.value": 5 };
    const empty = ledgerOf(undefined);
    expect([5, 4, 2].map((value) => spendCheck({ "system.storage.value": value }, before, empty, "exec"))).toEqual(["write", "conflict", "conflict"]);
    const paid = nextLedger(empty, "exec");
    expect([spendCheck({ "system.storage.value": 4 }, before, paid, "exec"), spendCheck({ "system.storage.value": 4 }, before, paid, "other")]).toEqual(["paid", "conflict"]);
    // Discrete storage compares by value, key order aside.
    const sequence = { "system.storage": { sequence: [{ round: "a", quantity: 3 }], snapshots: {} } };
    expect(spendCheck({ "system.storage": { snapshots: {}, sequence: [{ quantity: 3, round: "a" }] } }, sequence, empty, "exec")).toBe("write");
    expect(sameValue([1, 2], { 0: 1, 1: 2 })).toBe(false);
  });

  it("keeps a write's dotted paths whole through storage, so a use resumed before it spent still spends", () => {
    const before = { "system.actions.items.act.uses.value": 4, "system.storage": { sequence: [], snapshots: {} }, "system.carried": undefined };
    const resumed = readWrite(JSON.parse(JSON.stringify(keepWrite(before))));
    expect(resumed).toEqual({ "system.actions.items.act.uses.value": 4, "system.storage": { sequence: [], snapshots: {} } });
    expect(spendCheck({ ...resumed }, resumed, ledgerOf(null), "exec")).toBe("write");
  });

  it("keeps a spend ledger that names who wrote each revision", () => {
    let ledger = ledgerOf(null);
    for (let i = 0; i < LEDGER_KEPT + 5; i++) ledger = nextLedger(ledger, `e${i}`);
    expect(ledger.rev).toBe(LEDGER_KEPT + 5);
    expect(ledger.recent).toHaveLength(LEDGER_KEPT);
    // A long-settled spend (older than any kept revision) still holds.
    expect([paidAt(ledger, "e0"), spendHolds(ledger, "e0", 1), spendHolds(ledger, "e6", 7), paidAt(ledger, `e${LEDGER_KEPT + 4}`)]).toEqual([null, true, true, LEDGER_KEPT + 5]);
    // Two writes of the same revision: only the last named holds.
    const raced = { rev: 1, recent: [{ rev: 1, execution: "B" }] };
    expect([spendHolds(raced, "A", 1), spendHolds(raced, "B", 1)]).toEqual([false, true]);
  });

  it("knows when its ledger can no longer say whether a use was paid", () => {
    const after = (edits: number, from = ledgerOf(null)) => Array.from({ length: edits }).reduce<ReturnType<typeof ledgerOf>>((ledger, _, i) => nextLedger(ledger, `x${i}`), from);
    // Rolled at revision 0, its own spend would be revision 1.
    expect([0, 1, LEDGER_KEPT, LEDGER_KEPT + 1].map((edits) => ledgerCovers(after(edits), 0))).toEqual([true, true, true, false]);
    // Rolled on a resource spent from many times before.
    const old = after(200);
    expect([0, 64, 65].map((edits) => ledgerCovers(after(edits, old), 200))).toEqual([true, true, false]);
    // A ledger that went back, or lost its names, says nothing.
    expect([ledgerCovers(ledgerOf(null), 3), ledgerCovers({ rev: 5, recent: [] }, 4), ledgerCovers({ rev: 5, recent: [] }, 5)]).toEqual([false, false, true]);
  });

  it("finds a card, Region or Extend written before a failed checkpoint, from a fresh record after reload", async () => {
    // The world: what earlier attempts wrote, by execution.
    const posted: string[] = [];
    const regions: string[] = [];
    const runs: string[] = [];
    const steps: StepRun<Record_>[] = [
      { name: "regions", run: async (r) => (runs.push("regions"), regions.push(r.id), ["r1"]), reconcile: async (r) => (regions.includes(r.id) ? ["r1"] : undefined) },
      { name: "card", run: async (r) => (runs.push("card"), posted.push(r.id), "msg1"), reconcile: async (r) => (posted.includes(r.id) ? "msg1" : undefined) },
    ];
    // Each write succeeds and the save right after it fails.
    for (const fail of ["regions", "card"]) {
      let persisted: Record_ = { id: `exec-${fail}`, steps: {} };
      const record: Record_ = JSON.parse(JSON.stringify(persisted));
      const outcome = await runSteps(record, steps, async (r) => {
        if (fail in r.steps) throw new Error("save failed");
        persisted = JSON.parse(JSON.stringify(r));
      });
      expect(outcome).toMatchObject({ done: false, failed: fail });
      // Reload: the fresh record lacks the step, and the write is found.
      const fresh: Record_ = JSON.parse(JSON.stringify(persisted));
      expect(await runSteps(fresh, steps, async () => {})).toEqual({ done: true });
      expect(fresh.steps).toEqual({ regions: ["r1"], card: "msg1" });
    }
    // Every write made exactly once per execution.
    expect(runs).toEqual(["regions", "card", "regions", "card"]);
    expect([posted, regions]).toEqual([["exec-regions", "exec-card"], ["exec-regions", "exec-card"]]);

    // An Extend made before its checkpoint failed is found on the Effect:
    // the application is marked by execution, so a replay extends nothing.
    const app = { delivery: { id: "d1", origin: "round", round: 2 }, recipient: "t1", event: "test:1" };
    const key = applicationKey(app);
    const mark = markApplied(markApplied(null, "old", key), "exec", key);
    expect([alreadyApplied(mark, "exec", key), alreadyApplied(mark, "other", key), alreadyApplied(mark, "exec", applicationKey({ ...app, recipient: "t2" }))]).toEqual([true, false, false]);
    expect(markApplied(mark, "exec", "x").at(-1)).toEqual({ execution: "exec", keys: [key, "x"] });
    // A applies, B applies the same Effect, A resumes: A's mark survives B,
    // so A extends nothing a second time.
    const interleaved = markApplied(markApplied(null, "A", "a"), "B", "a");
    expect([alreadyApplied(interleaved, "A", "a"), alreadyApplied(interleaved, "B", "a"), alreadyApplied(interleaved, "C", "a")]).toEqual([true, true, false]);
    // An Effect marked before this change (one entry) still reads.
    expect(alreadyApplied({ execution: "A", keys: ["a"] }, "A", "a")).toBe(true);
    // Only the latest executions are kept.
    let many: unknown = null;
    for (let i = 0; i < APPLIED_KEPT + 3; i++) many = markApplied(many, `e${i}`, "a");
    expect([alreadyApplied(many, "e0", "a"), alreadyApplied(many, `e${APPLIED_KEPT + 2}`, "a")]).toEqual([false, true]);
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
