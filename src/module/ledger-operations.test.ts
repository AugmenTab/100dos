import { describe, expect, it } from "vitest";
import type { FinanceLedgerItem } from "./finances.js";
import { isFinanceLedgerItem, isLedgerPlan, ledgerAfter, ledgerPlanLanded } from "./ledger-operations.js";

const income = (id: string, value = 10): FinanceLedgerItem => ({ id, type: "income", description: id, value, recordedBy: null, worldTime: null, realTime: 0 });

describe("ledgerAfter", () => {
  it("deletes by id from the ledger as it is now, keeping rows recorded after the requester looked", () => {
    // The requester saw [a, b, c]; d was appended before its turn.
    const now = [income("a"), income("b"), income("c"), income("d")];
    expect(ledgerAfter(now, { op: "delete", kind: "finances", id: "c" })!.map((r) => r.id)).toEqual(["a", "b", "d"]);
  });

  it("is a no-op for a row already gone, so a second deletion never removes another row", () => {
    const afterFirst = ledgerAfter([income("a"), income("b")], { op: "delete", kind: "xp", id: "a" })!;
    expect(ledgerAfter(afterFirst, { op: "delete", kind: "xp", id: "a" })).toBeNull();
    expect(ledgerAfter(afterFirst, { op: "delete", kind: "xp", id: "b" })).toEqual([]);
  });

  it("appends to the ledger as it is now, never twice", () => {
    const now = [income("a")];
    const plan = { op: "append", kind: "finances", entry: income("n") } as const;
    const next = ledgerAfter(now, plan)!;
    expect(next.map((r) => r.id)).toEqual(["a", "n"]);
    expect(ledgerAfter(next, plan)).toBeNull();
    expect(ledgerPlanLanded(next, plan)).toBe(true);
    expect(ledgerPlanLanded(next, { op: "delete", kind: "finances", id: "a" })).toBe(false);
    expect(ledgerPlanLanded([income("n")], { op: "delete", kind: "finances", id: "a" })).toBe(true);
  });
});

describe("isLedgerPlan", () => {
  it("accepts deletions of either ledger and Finance appends only", () => {
    expect(isLedgerPlan({ op: "delete", kind: "xp", id: "a" })).toBe(true);
    expect(isLedgerPlan({ op: "delete", kind: "finances", id: "a" })).toBe(true);
    expect(isLedgerPlan({ op: "append", kind: "finances", entry: income("n", -3) })).toBe(true);
    // XP appends belong to the XP executor (xp-operation-commit.ts).
    expect(isLedgerPlan({ op: "append", kind: "xp", entry: income("n") })).toBe(false);
    expect(isLedgerPlan({ op: "delete", kind: "xp", id: "" })).toBe(false);
    expect(isLedgerPlan({ op: "delete", kind: "skills", id: "a" })).toBe(false);
    expect(isLedgerPlan({ op: "replace", kind: "xp", ledger: [] })).toBe(false);
    expect(isLedgerPlan(null)).toBe(false);
  });

  it("refuses a malformed Finance row", () => {
    expect(isFinanceLedgerItem(income("a"))).toBe(true);
    expect(isFinanceLedgerItem({ ...income("a"), value: 1.5 })).toBe(false);
    expect(isFinanceLedgerItem({ ...income("a"), type: "reward" })).toBe(false);
    expect(isFinanceLedgerItem({ ...income("a"), id: "" })).toBe(false);
    expect(isFinanceLedgerItem({ ...income("a"), recordedBy: 3 })).toBe(false);
  });
});
