import { describe, expect, it } from "vitest";
import { type ExperienceLedgerItem, ledgerRowProblem, xpSummary, xpTier, xpTierMaximum } from "./xp.js";

const row = (type: ExperienceLedgerItem["type"], value: number, id = `${type}${value}`): ExperienceLedgerItem => ({
  id,
  type,
  description: "",
  value,
  recordedBy: null,
  worldTime: null,
  realTime: 0,
});

describe("xpTierMaximum", () => {
  it("doubles from 500 without a ceiling", () => {
    expect([0, 1, 2, 8, 9, 20].map(xpTierMaximum)).toEqual([500, 1000, 2000, 128000, 256000, 500 * 2 ** 20]);
  });
});

describe("xpTier", () => {
  it("places every boundary of the Mythic table and beyond it", () => {
    const cases: [number, number][] = [
      [-10, 0],
      [0, 0],
      [500, 0],
      [501, 1],
      [1000, 1],
      [1001, 2],
      [2000, 2],
      [64000, 7],
      [64001, 8],
      [128000, 8],
      [128001, 9],
      [256000, 9],
      [256001, 10],
    ];
    for (const [spent, tier] of cases) expect(xpTier(spent), `${spent}`).toBe(tier);
  });

  it("checks the logarithm against exact limits up to large safe integers", () => {
    for (let tier = 1; tier <= 43; tier++) {
      const max = xpTierMaximum(tier);
      expect(xpTier(max)).toBe(tier);
      expect(xpTier(max + 1)).toBe(tier + 1);
    }
  });

  it("refuses unsafe or non-finite input instead of looping", () => {
    expect(xpTier(Number.POSITIVE_INFINITY)).toBeNull();
    expect(xpTier(Number.NaN)).toBeNull();
    expect(xpTier(2 ** 60)).toBeNull();
    expect(xpTier(1.5)).toBeNull();
  });
});

describe("xpSummary", () => {
  it("is all zeroes for an empty ledger", () => {
    expect(xpSummary([])).toEqual({ earned: 0, spent: 0, available: 0, tier: 0, problems: [] });
  });

  it("adds rewards to Earned, purchases to Spent, and takes refunds from Spent", () => {
    const summary = xpSummary([row("reward", 1200), row("purchase", 300), row("refund", 100), row("purchase", 50)]);
    expect(summary).toMatchObject({ earned: 1200, spent: 250, available: 950, tier: 0 });
  });

  it("never clamps an overspent character, whose Tier is that of what was spent", () => {
    const summary = xpSummary([row("reward", 600), row("purchase", 1100)]);
    expect(summary).toMatchObject({ earned: 600, spent: 1100, available: -500, tier: 2 });
  });

  it("takes Tier from Spent at and either side of a threshold, where Earned and Available are in other Tiers", () => {
    const tier = (earned: number, spent: number) => {
      const summary = xpSummary([row("reward", earned), row("purchase", spent)]);
      return [summary.tier, xpTier(summary.earned), xpTier(summary.available)];
    };
    expect(tier(20000, 0)).toEqual([0, 6, 6]);
    expect(tier(2001, 500)).toEqual([0, 3, 2]);
    expect(tier(2001, 501)).toEqual([1, 3, 2]);
    expect(tier(16000, 16001)).toEqual([6, 5, 0]);
    expect(tier(16001, 16000)).toEqual([5, 6, 0]);
  });

  it("raises Tier with a purchase and lowers it with its refund, never with a reward", () => {
    const ledger = [row("reward", 5000)];
    const tiers = [ledger, [...ledger, row("purchase", 501)], [...ledger, row("purchase", 501), row("reward", 9000)], [...ledger, row("purchase", 501), row("refund", 1)]];
    expect(tiers.map((rows) => xpSummary(rows).tier)).toEqual([0, 1, 1, 0]);
  });

  it("counts a negative or fractional row as written, and reports it", () => {
    const summary = xpSummary([row("reward", 100, "a"), row("reward", -20, "b"), row("purchase", 2.5, "c")]);
    expect(summary).toMatchObject({ earned: 80, spent: 2.5 });
    expect(summary.problems).toEqual([
      { id: "b", problem: "negative" },
      { id: "c", problem: "notFiniteInteger" },
    ]);
  });
});

describe("ledgerRowProblem", () => {
  it("accepts nonnegative whole amounts", () => {
    expect(ledgerRowProblem({ id: "x", value: 0 })).toBeNull();
    expect(ledgerRowProblem({ id: "x", value: 12 })).toBeNull();
    expect(ledgerRowProblem({ id: "x", value: Number.NaN })).toEqual({ id: "x", problem: "notFiniteInteger" });
  });
});
