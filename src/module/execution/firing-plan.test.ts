import { describe, expect, it } from "vitest";
import { type FiringCapacity, type FiringInput, drawbackHalves, firingPlan, plannedRounds } from "./firing-plan.js";

const input = (patch: Partial<FiringInput>): FiringInput => ({
  type: "automatic",
  parameter: 9,
  length: "full",
  custom: 1,
  strengthModifier: 0,
  mythicStrength: 0,
  drawn: null,
  ...patch,
});
const unlimited: FiringCapacity = { rounds: null, pools: [] };
const rounds = (n: number): FiringCapacity => ({ rounds: n, pools: [] });
const groups = (plan: ReturnType<typeof firingPlan>) => plan.tests.map((t) => t.group);

describe("firingPlan", () => {
  it("splits Auto (9) Full 4 then 5; Half fires 4; Auto (1) requires Full", () => {
    const full = firingPlan(input({}), unlimited);
    expect(full.tests).toHaveLength(9);
    expect(groups(full)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1]);
    expect(full.bonus).toBe(0);
    expect(firingPlan(input({ length: "half" }), unlimited).tests).toHaveLength(4);
    expect(firingPlan(input({ parameter: 1, length: "half" }), unlimited).refusal).toBe("requiresFull");
    expect(firingPlan(input({ parameter: 1 }), unlimited).tests).toHaveLength(1);
  });

  it("keeps Custom 1 and 5 in one group, splits Custom 6 as a Full Action", () => {
    expect(groups(firingPlan(input({ length: "custom", custom: 1 }), unlimited))).toEqual([0]);
    const five = firingPlan(input({ length: "custom", custom: 5 }), unlimited);
    expect(groups(five)).toEqual([0, 0, 0, 0, 0]);
    expect(five.spends).toBe("half");
    const six = firingPlan(input({ length: "custom", custom: 6 }), unlimited);
    expect(groups(six)).toEqual([0, 0, 0, 0, 1, 1]);
    expect(six.spends).toBe("full");
    // Custom never exceeds the Full count.
    expect(firingPlan(input({ length: "custom", custom: 40 }), unlimited).tests).toHaveLength(9);
  });

  it("gives Semi-Auto X Tests per Half at +10, Pump X per Half without", () => {
    const semi = firingPlan(input({ type: "semiAutomatic", parameter: 3 }), unlimited);
    expect(semi.tests).toHaveLength(6);
    expect(groups(semi)).toEqual([0, 0, 0, 1, 1, 1]);
    expect(semi.bonus).toBe(10);
    const pump = firingPlan(input({ type: "pumpAction", parameter: 2, length: "half" }), unlimited);
    expect(pump.tests).toHaveLength(2);
    expect(pump.bonus).toBe(0);
  });

  it("fires only complete Bursts: five rounds afford one Burst (3), limited by rounds", () => {
    const plan = firingPlan(input({ type: "burst", parameter: 3 }), rounds(5));
    expect(plan.requested).toBe(2);
    expect(plan.tests).toEqual([{ index: 0, group: 0, rounds: 3 }]);
    expect(plan.hitsPerTest).toBe(3);
    expect(plan.bonus).toBe(10);
    expect(plan.limitedBy).toBe("rounds");
    expect(plannedRounds(plan)).toBe(3);
    expect(firingPlan(input({ type: "burst", parameter: 3 }), rounds(2)).refusal).toBe("noCapacity");
  });

  it("makes Sustained (4) one Test with four separate hits and four rounds", () => {
    const plan = firingPlan(input({ type: "sustained", parameter: 4 }), rounds(12));
    expect(plan.tests).toEqual([{ index: 0, group: 0, rounds: 4 }]);
    expect(plan.hitsPerTest).toBe(4);
    expect(plannedRounds(plan)).toBe(4);
    expect(firingPlan(input({ type: "sustained", parameter: 4, length: "half" }), rounds(12)).tests[0]!.rounds).toBe(2);
    expect(firingPlan(input({ type: "sustained", parameter: 4 }), rounds(3)).tests[0]!.rounds).toBe(3);
  });

  it("caps by complete affordable charges and names the limiting pool", () => {
    const capacity: FiringCapacity = { rounds: 24, pools: [{ id: "item", available: 3, perTest: 1, perExecution: 0 }] };
    const plan = firingPlan(input({}), capacity);
    expect(plan.tests).toHaveLength(3);
    expect(plan.limitedBy).toBe("item");
    // A capped Full Action keeps its split.
    expect(groups(plan)).toEqual([0, 0, 0]);
    const perUse: FiringCapacity = { rounds: 24, pools: [{ id: "action", available: 0, perTest: 0, perExecution: 1 }] };
    expect(firingPlan(input({}), perUse)).toMatchObject({ refusal: "noCapacity", limitedBy: "action" });
    expect(firingPlan(input({}), rounds(0)).refusal).toBe("noCapacity");
  });

  it("fires a Flintlock once per Full Action and refuses it as a Half", () => {
    expect(firingPlan(input({ type: "flintlock", parameter: null }), unlimited).tests).toHaveLength(1);
    expect(firingPlan(input({ type: "flintlock", parameter: null, length: "half" }), unlimited).refusal).toBe("requiresFull");
  });

  it("draws a Drawback in max(1, X − floor(STR / 2) − Mythic) halves; early halves are counted", () => {
    expect(drawbackHalves(4, 3, 1)).toBe(2);
    expect(drawbackHalves(2, 6, 2)).toBe(1);
    const plan = firingPlan(input({ type: "drawback", parameter: 4, strengthModifier: 2, drawn: 1 }), unlimited);
    expect(plan.draw).toEqual({ required: 3, early: 2 });
    expect(plan.tests).toHaveLength(1);
  });

  it("refuses a rate that doesn't resolve", () => {
    expect(firingPlan(input({ parameter: null }), unlimited).refusal).toBe("invalidRate");
    expect(firingPlan(input({ parameter: 0 }), unlimited).refusal).toBe("invalidRate");
  });
});
