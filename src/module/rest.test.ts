import { describe, expect, it } from "vitest";
import { healedWounds, parseRestChoice } from "./rest.js";

describe("healedWounds", () => {
  it("adds the day's healing up to the maximum", () => {
    expect(healedWounds(40, 60, 2)).toBe(42);
    expect(healedWounds(40, 60, 6)).toBe(46);
    expect(healedWounds(58, 60, 6)).toBe(60);
    expect(healedWounds(-10, 60, 6)).toBe(-4);
  });

  it("never lowers Wounds above the maximum, and heals nothing without one", () => {
    expect(healedWounds(65, 60, 2)).toBe(65);
    expect(healedWounds(60, 60, 2)).toBe(60);
    expect(healedWounds(10, null, 2)).toBe(10);
    expect(healedWounds(10, 60, null)).toBe(10);
    expect(healedWounds(10, 60, 0)).toBe(10);
  });
});

describe("parseRestChoice", () => {
  const amounts = { natural: 2, assisted: 6 };
  it("reads one healing option and both independent restorations", () => {
    expect(parseRestChoice({ healing: "assisted", restoreActions: false, rechargeShields: true }, amounts)).toEqual({ healing: "assisted", restoreActions: false, rechargeShields: true });
  });

  it("refuses a missing, unknown or unavailable healing option", () => {
    expect(parseRestChoice({ healing: null, restoreActions: true, rechargeShields: true }, amounts)).toBeNull();
    expect(parseRestChoice({ healing: "magic", restoreActions: true, rechargeShields: true }, amounts)).toBeNull();
    expect(parseRestChoice({ healing: "assisted", restoreActions: true, rechargeShields: true }, { natural: 1, assisted: null })).toBeNull();
  });
});
