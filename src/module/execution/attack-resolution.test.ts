import { describe, expect, it } from "vitest";
import { DEFAULT_CRITICAL, damageResult, pickOutcome, resolveAttackTest, reversedDigits, withHoming } from "./attack-resolution.js";
import { type RowInput, type RowText, NO_TARGET_STATE, rowMath, switchCounts } from "./attack-math.js";

const called = { ordinary: 70, target: 40, called: true };

describe("resolveAttackTest", () => {
  it("falls back from a missed Called Shot only at 2 DoS against the ordinary target", () => {
    const fallback = resolveAttackTest(48, called, DEFAULT_CRITICAL, 4);
    expect(fallback).toMatchObject({ hit: true, fallback: true, degrees: 2, target: 70, location: { kind: "reversed", digits: "84" } });
    expect(resolveAttackTest(51, called, DEFAULT_CRITICAL, 4)).toMatchObject({ hit: false, fallback: false, degrees: 1 });
    expect(resolveAttackTest(33, called, DEFAULT_CRITICAL, 4)).toMatchObject({ hit: true, fallback: false, location: { kind: "called" } });
  });

  it("resolves inclusive critical bands before ordinary comparison: 01/100 and 03/98", () => {
    expect(resolveAttackTest(1, { ordinary: 0, target: 0, called: false }, DEFAULT_CRITICAL, 6)).toMatchObject({ critical: true, hit: true, degrees: 6, location: { kind: "choose" } });
    expect(resolveAttackTest(100, { ordinary: 150, target: 150, called: false }, DEFAULT_CRITICAL, 6)).toMatchObject({ critical: true, hit: false });
    const custom = { success: 3, failure: 98 };
    expect(resolveAttackTest(3, { ordinary: 0, target: 0, called: false }, custom, 2)).toMatchObject({ critical: true, hit: true });
    expect(resolveAttackTest(4, { ordinary: 0, target: 0, called: false }, custom, 2)).toMatchObject({ critical: false, hit: false });
    // A critical failure never becomes an ordinary fallback.
    expect(resolveAttackTest(98, { ordinary: 130, target: 100, called: true }, custom, 2)).toMatchObject({ critical: true, hit: false, fallback: false });
  });

  it("reverses digits keeping leading zeros", () => {
    expect([48, 7, 10, 99].map(reversedDigits)).toEqual(["84", "70", "01", "99"]);
  });

  it("rerolls a Homing miss once and keeps the first roll", () => {
    const miss = resolveAttackTest(83, { ordinary: 60, target: 60, called: false }, DEFAULT_CRITICAL, 3);
    const { result, replaced } = withHoming(miss, () => resolveAttackTest(32, { ordinary: 60, target: 60, called: false }, DEFAULT_CRITICAL, 3));
    expect(result.hit).toBe(true);
    expect(replaced?.roll).toBe(83);
    expect(withHoming(result, () => miss).replaced).toBeNull();
  });
});

describe("damageResult", () => {
  const base = { dice: [7, 10, 2], die: "d10" as const, base: 6, pierce: 12, specialDamage: 0, diceMinimum: null, critical: false, earlyHalves: 0, band: "full" as const, pierceOverride: null };
  it("keeps raw dice, totals them and counts natural maxima", () => {
    expect(damageResult(base)).toMatchObject({ dice: [7, 10, 2], total: 25, pierce: 12, naturalMaxima: 1 });
  });
  it("floors die values for Dice Minimum without manufacturing a natural maximum", () => {
    expect(damageResult({ ...base, dice: [1, 4, 2], diceMinimum: 10 })).toMatchObject({ effective: [10, 10, 10], naturalMaxima: 0 });
  });
  it("maximizes a critical, halves for early draw, and applies range and impact Pierce", () => {
    expect(damageResult({ ...base, critical: true }).total).toBe(36);
    expect(damageResult({ ...base, die: "d5", dice: [5], critical: false }).naturalMaxima).toBe(1);
    expect(damageResult({ ...base, earlyHalves: 1 })).toMatchObject({ base: 3, pierce: 6 });
    expect(damageResult({ ...base, band: "halfPierce" }).pierce).toBe(6);
    expect(damageResult({ ...base, band: "noPierce" }).pierce).toBe(0);
    expect(damageResult({ ...base, band: "none" })).toMatchObject({ total: 0, none: true });
    expect(damageResult({ ...base, pierceOverride: 0 }).pierce).toBe(0);
  });
  it("picks one weighted Outcome, the ordinary one past the cumulative chances", () => {
    const blunt = [{ id: "blunt", probability: 25 }];
    expect(pickOutcome(blunt, 37)).toBeNull();
    expect(pickOutcome([{ id: "blunt", probability: 50 }], 37)?.id).toBe("blunt");
    expect(pickOutcome(blunt, 25)?.id).toBe("blunt");
  });
});

const text: RowText = {
  firingMode: "Firing Mode",
  switches: "Target Switches",
  situational: "Situational",
  attackModifier: "Attack Modifier",
  close: "Close",
  pointBlank: "Point Blank",
  long: "Long",
  extreme: "Extreme",
  perceptive: "Perceptive Range",
  longBarrel: "Long Barrel",
  shortRange: "Short-Range Penalty",
  status: "Target Status",
  helpless: "Helpless",
  round: "Round",
  calledShot: "Called Shot",
};
const row = (patch: Partial<RowInput>): RowInput => ({
  family: "ranged",
  prepared: [{ label: "WFR", value: 65 }],
  firingBonus: 0,
  situational: 0,
  attackModifier: 0,
  switches: 0,
  distance: null,
  bands: { type: "optimal", min: 65, max: 390 },
  perceptiveRange: 100,
  unbracedLongBarrel: false,
  shortRangePenalty: false,
  state: NO_TARGET_STATE,
  rounds: [],
  called: false,
  ...patch,
});

describe("rowMath", () => {
  it("counts cumulative switches between known targets: A, B, A, A → 0, −10, −20, −20", () => {
    expect(switchCounts(["a", "b", "a", "a"])).toEqual([0, 1, 2, 2]);
    expect(switchCounts(["a", null, "a", "b"])).toEqual([0, 0, 0, 1]);
    expect(rowMath(row({ switches: 2 }), text).ordinary).toBe(45);
  });
  it("grants no range bonus for an unknown distance; Close and Point Blank stack", () => {
    expect(rowMath(row({}), text).ordinary).toBe(65);
    expect(rowMath(row({ distance: 2 }), text).ordinary).toBe(90);
    expect(rowMath(row({ distance: 2, unbracedLongBarrel: true }), text).ordinary).toBe(55);
  });
  it("applies Long and Extreme bands to damage, and Perceptive Range independently", () => {
    const optimal = { type: "optimal" as const, min: 5, max: 50 };
    expect(rowMath(row({ distance: 80, bands: optimal, perceptiveRange: null }), text)).toMatchObject({ ordinary: 25, damage: "halfPierce" });
    expect(rowMath(row({ distance: 120, bands: optimal, perceptiveRange: null }), text)).toMatchObject({ ordinary: -15, damage: "noPierce" });
    expect(rowMath(row({ distance: 160, bands: optimal, perceptiveRange: null }), text).damage).toBe("none");
    expect(rowMath(row({ distance: 150 }), text).ordinary).toBe(45);
    expect(rowMath(row({ distance: 250 }), text).ordinary).toBe(5);
    expect(rowMath(row({ distance: 301 }), text).blocked).toBe("perceptive");
  });
  it("takes the least favourable round, statuses and the Called Shot", () => {
    const burst = rowMath(row({ firingBonus: 10, rounds: [10, 0, 10] }), text);
    expect(burst.ordinary).toBe(75);
    expect(rowMath(row({ state: { pinned: true, stunned: false, helpless: false } }), text).ordinary).toBe(75);
    const helpless = rowMath(row({ called: true, state: { pinned: false, stunned: false, helpless: true } }), text);
    expect(helpless).toMatchObject({ ordinary: 95, target: 90, calledPenalty: -5 });
    expect(rowMath(row({ called: true }), text)).toMatchObject({ ordinary: 65, target: 35 });
    expect(rowMath(row({ family: "melee", state: { pinned: false, stunned: false, helpless: true } }), text).automatic).toBe(true);
  });
  it("blocks a known melee distance beyond Reach and applies the Short-Range Penalty", () => {
    const reach = { type: "reach" as const, reach: 5, weaponReach: 4 };
    expect(rowMath(row({ family: "melee", bands: reach, distance: 6 }), text).blocked).toBe("reach");
    expect(rowMath(row({ family: "melee", bands: reach, distance: 1, shortRangePenalty: true }), text).ordinary).toBe(55);
    expect(rowMath(row({ family: "melee", bands: reach, distance: 2, shortRangePenalty: true }), text).ordinary).toBe(55);
    expect(rowMath(row({ family: "melee", bands: reach, distance: 4, shortRangePenalty: true }), text).ordinary).toBe(65);
  });
});
