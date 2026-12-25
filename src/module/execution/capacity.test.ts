import { describe, expect, it } from "vitest";
import { meleeAttacksPerHalf, meleePlan } from "./melee-plan.js";
import { throwDistance, weightSteps } from "./thrown.js";
import { type Arm, type WieldInput, effectiveWielding, wield } from "./wielding.js";

describe("meleePlan", () => {
  it("spends six Melee Attacks for three cost-2 Tests at WFM 6; Test 2 crosses into the second half", () => {
    const perHalf = meleeAttacksPerHalf(6);
    expect(perHalf).toBe(3);
    const plan = meleePlan({ perHalf, length: "full", custom: 1, cost: { type: "attacks", attacks: 2 }, slow: false });
    expect(plan.tests.map((t) => [t.slots, t.group])).toEqual([[[1, 2], 0], [[3, 4], 1], [[5, 6], 1]]);
    expect(plan.spent).toBe(6);
  });
  it("halves capacity for Slow: cost 1 allows three Tests on a Full Action", () => {
    const plan = meleePlan({ perHalf: 3, length: "full", custom: 1, cost: { type: "attacks", attacks: 1 }, slow: true });
    expect(plan.tests).toHaveLength(3);
    expect(plan.spent).toBe(3);
  });
  it("caps at 4 per half, keeps a minimum of 1, and spends a fixed Half per Test", () => {
    expect(meleeAttacksPerHalf(12)).toBe(4);
    expect(meleeAttacksPerHalf(1)).toBe(1);
    expect(meleePlan({ perHalf: 4, length: "full", custom: 1, cost: { type: "half" }, slow: false }).tests).toHaveLength(2);
    expect(meleePlan({ perHalf: 1, length: "half", custom: 1, cost: { type: "attacks", attacks: 2 }, slow: false }).refusal).toBe("noCapacity");
    expect(meleePlan({ perHalf: 4, length: "half", custom: 1, cost: { type: "full" }, slow: false }).refusal).toBe("requiresFull");
  });
});

describe("throwDistance", () => {
  const knife = { strengthModifier: 5, mythicStrength: 1, kilograms: 0.4, grip: "solid" as const, oneHandHeavy: false, degreesOfFailure: 0, carryWeight: 100 };
  it("throws the sample knife 78 m, and 72 m at 1 DoF", () => {
    expect(throwDistance(knife)).toMatchObject({ ok: true, metres: 78, multiplier: 13 });
    expect(throwDistance({ ...knife, degreesOfFailure: 1 })).toMatchObject({ ok: true, metres: 72 });
  });
  it("applies grips, one hand, negative multipliers and limits without float drift", () => {
    expect(weightSteps(5, 0.6)).toBe(3);
    expect(weightSteps(3, 0.3)).toBe(3);
    expect(weightSteps(30, 1)).toBeNull();
    expect(throwDistance({ ...knife, grip: "sloppy" })).toMatchObject({ metres: 33 });
    expect(throwDistance({ ...knife, grip: "aerodynamic" })).toMatchObject({ metres: 102 });
    expect(throwDistance({ ...knife, kilograms: 2, oneHandHeavy: true })).toMatchObject({ metres: 15 });
    expect(throwDistance({ ...knife, kilograms: 3.4 })).toMatchObject({ ok: true, metres: 2, multiplier: -2 });
    expect(throwDistance({ ...knife, kilograms: 5 })).toMatchObject({ ok: false, reason: "tooHeavy" });
    expect(throwDistance({ ...knife, carryWeight: 0.1 })).toMatchObject({ ok: false, reason: "tooHeavy" });
  });
});

const arm = (id: string, condition: Arm["condition"], splinted = false): Arm => ({ id, label: id, condition, splinted });
const input = (patch: Partial<WieldInput>): WieldInput => ({
  wielding: "twoHanded",
  weight: 4.4,
  strengthModifier: 4,
  mythicStrength: 0,
  arms: [arm("left", "healthy"), arm("right", "healthy")],
  hands: 2,
  requiresTwo: false,
  dual: false,
  braced: false,
  melee: false,
  chosen: [],
  ...patch,
});

describe("wield", () => {
  it("reduces OH to DW strictly below T and TH to OH strictly below 3T, never HW", () => {
    expect(effectiveWielding("oneHanded", 1.19, 4, 0)).toBe("dualWield");
    expect(effectiveWielding("oneHanded", 1.2, 4, 0)).toBe("oneHanded");
    expect(effectiveWielding("twoHanded", 3.5, 4, 0)).toBe("oneHanded");
    expect(effectiveWielding("twoHanded", 3.6, 4, 0)).toBe("twoHanded");
    expect(effectiveWielding("heavy", 0.1, 20, 5)).toBe("heavy");
  });
  it("takes −20 To Hit and a −20 Drop one-handed TH; Dual adds −10 and −20; bracing halves", () => {
    const one = wield(input({ hands: 1 }));
    expect(one).toMatchObject({ toHit: -20, drop: { penalty: 20 } });
    expect(wield(input({ hands: 1, dual: true }))).toMatchObject({ toHit: -30, drop: { penalty: 40 } });
    expect(wield(input({ hands: 1, braced: true }))).toMatchObject({ toHit: -10, drop: { penalty: 10 } });
    expect(wield(input({}))).toMatchObject({ toHit: 0, drop: null });
  });
  it("lets Mythic STR reduce a penalty to 10, or 0 for original OH melee, and offset the Drop check", () => {
    expect(wield(input({ hands: 1, mythicStrength: 1, weight: 7 }))).toMatchObject({ toHit: -15, drop: { penalty: 20, mitigated: 10 } });
    expect(wield(input({ hands: 1, mythicStrength: 5, weight: 30 })).toHit).toBe(-10);
    expect(wield(input({ wielding: "oneHanded", weight: 2, hands: 1, mythicStrength: 2, melee: true })).toHit).toBe(0);
  });
  it("adds unbraced Heavy and checks Drop even with two hands", () => {
    expect(wield(input({ wielding: "heavy", weight: 16 }))).toMatchObject({ toHit: -20, drop: { penalty: 0, mitigated: 0 } });
    expect(wield(input({ wielding: "heavy", weight: 16, braced: true }))).toMatchObject({ toHit: 0, drop: null });
  });
  it("uses healthy arms first and blocks Lost, Destroyed and too few arms", () => {
    const broken = wield(input({ hands: 1, wielding: "dualWield", arms: [arm("left", "broken"), arm("right", "healthy")] }));
    expect(broken.using.map((a) => a.id)).toEqual(["right"]);
    expect(wield(input({ hands: 1, wielding: "dualWield", chosen: ["left"], arms: [arm("left", "broken"), arm("right", "healthy")] })).toHit).toBe(-20);
    expect(wield(input({ arms: [arm("left", "lost"), arm("right", "destroyed")] })).blocked).toBe("noArms");
    expect(wield(input({ requiresTwo: true, hands: 1, arms: [arm("left", "lost"), arm("right", "healthy")] })).blocked).toBe("needsTwo");
    // One remaining arm may still hold [TH] one-handed, at its penalty.
    expect(wield(input({ hands: 1, arms: [arm("left", "lost"), arm("right", "healthy")] }))).toMatchObject({ blocked: null, toHit: -20 });
    expect(wield(input({ hands: 1, wielding: "dualWield", arms: [arm("left", "useless"), arm("right", "healthy")] })).toHit).toBe(-10);
    expect(wield(input({ hands: 1, dual: true, arms: [arm("left", "lost"), arm("right", "healthy")] })).blocked).toBe("dualNeedsArm");
  });
});
