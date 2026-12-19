import { describe, expect, it } from "vitest";
import { ledgerOrderIndicator, ledgerWithout, nextLedgerOrder, orderedLedger } from "./ledger-view.js";
import { xpSummary, type ExperienceLedgerItem } from "./xp.js";

const row = (id: string, type: ExperienceLedgerItem["type"], value: number): ExperienceLedgerItem => ({ id, type, description: id, value, recordedBy: null, worldTime: null, realTime: 0 });

describe("orderedLedger", () => {
  it("shows creation order as stored, or reversed, without changing the stored rows", () => {
    const rows = [row("a", "reward", 1), row("b", "reward", 2), row("c", "reward", 3)];
    expect(orderedLedger(rows, "oldest").map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(orderedLedger(rows, "newest").map((r) => r.id)).toEqual(["c", "b", "a"]);
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(nextLedgerOrder("oldest")).toBe("newest");
    expect(nextLedgerOrder("newest")).toBe("oldest");
  });

  it("indicates oldest first as ascending (▲) and newest first as descending (▼)", () => {
    expect(ledgerOrderIndicator("oldest")).toEqual({ sort: "ascending", icon: "fa-caret-up" });
    expect(ledgerOrderIndicator("newest")).toEqual({ sort: "descending", icon: "fa-caret-down" });
  });
});

describe("ledgerWithout", () => {
  it("removes exactly the named row, keeping the others' order, and the totals follow", () => {
    const rows = [row("a", "reward", 1000), row("b", "purchase", 300), row("c", "refund", 100)];
    const next = ledgerWithout(rows, "b")!;
    expect(next.map((r) => r.id)).toEqual(["a", "c"]);
    expect(xpSummary(next)).toMatchObject({ earned: 1000, spent: -100, available: 1100 });
  });

  it("writes nothing for an id no row has", () => {
    expect(ledgerWithout([row("a", "reward", 1)], "z")).toBeNull();
  });
});
