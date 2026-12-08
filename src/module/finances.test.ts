import { describe, expect, it } from "vitest";
import { type FinanceLedgerItem, financeSummary } from "./finances.js";

const row = (type: FinanceLedgerItem["type"], value: number): FinanceLedgerItem => ({
  id: `${type}${value}`,
  type,
  description: "",
  value,
  recordedBy: null,
  worldTime: null,
  realTime: 0,
});

describe("financeSummary", () => {
  it("is all zeroes for an empty ledger", () => {
    expect(financeSummary([])).toEqual({ received: 0, spent: 0, available: 0, problems: [] });
  });

  it("adds income to Received and purchases to Spent, without clamping", () => {
    expect(financeSummary([row("income", 500), row("purchase", 200), row("purchase", 450)])).toMatchObject({
      received: 500,
      spent: 650,
      available: -150,
    });
  });
});
