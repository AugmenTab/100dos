import { describe, expect, it } from "vitest";
import { type Dice, type ExecutionOptions, type PlannedAttack, type PlannedRound, calledShots, executeAttacks } from "./attack-execution.js";
import { useLock } from "./attack-use-model.js";
import type { AttackOverrides } from "../items/overrides.js";
import { DEFAULT_CRITICAL } from "./attack-resolution.js";
import { type RowMath, NO_TARGET_STATE, rowMath, switchCounts } from "./attack-math.js";
import { firingPlan } from "./firing-plan.js";
import { chargesSpent } from "./spending.js";

const TEXT = new Proxy({}, { get: (_, key) => String(key) }) as Parameters<typeof rowMath>[1];

// Fixed dice, in order; damage dice from their own queue.
function scripted(d100: number[], damage: number[][] = []): Dice & { used: string[] } {
  const used: string[] = [];
  return {
    used,
    d100: async (purpose) => {
      used.push(purpose);
      const next = d100.shift();
      if (next === undefined) throw new Error(`no d100 left for ${purpose}`);
      return next;
    },
    damage: async (count) => {
      used.push("damage");
      return damage.shift() ?? Array.from({ length: count }, () => 5);
    },
  };
}

const round = (position: number | null, patch: Partial<PlannedRound> = {}): PlannedRound => ({
  position,
  name: "FMJ",
  standard: true,
  damage: { count: 3, die: "d10", base: 6, pierce: 12, specialDamage: 0, types: ["kinetic" as never] },
  homing: false,
  diceMinimum: null,
  outcomes: [],
  ...patch,
});

const math = (ordinary: number, patch: Partial<RowMath> = {}): RowMath => ({ contributions: [{ label: "WFR", value: ordinary }], ordinary, target: ordinary, calledPenalty: 0, blocked: null, damage: "full", automatic: false, ...patch });

const options = (patch: Partial<ExecutionOptions> = {}): ExecutionOptions => ({ critical: DEFAULT_CRITICAL, characteristicModifier: 4, rollOnMiss: true, earlyHalves: 0, drop: null, ...patch });

describe("executeAttacks", () => {
  it("rolls Kinetic's conditional die with the damage and keeps it out of the total", async () => {
    const planned: PlannedAttack[] = [0, 1].map((index) => ({ index, group: 0, target: null, distance: null, manualDistance: false, calledLocation: null, math: math(60), rounds: [round(index + 1, { kinetic: index === 0 })] }));
    const dice = scripted([20, 20], [[4, 4, 4], [7], [3, 3, 3]]);
    const result = await executeAttacks(planned, options(), dice);
    expect(result.rows[0]!.hits[0]).toMatchObject({ kinetic: 7, damage: { total: 18 } });
    expect(result.rows[1]!.hits[0]!.kinetic).toBeUndefined();
    expect(dice.used).toEqual(["test", "damage", "damage", "test", "damage"]);
  });

  it("plans Auto (9) against A/B/A in 4 + 5 groups with switches and per-half Called Shots", async () => {
    const plan = firingPlan({ type: "automatic", parameter: 9, length: "full", custom: 1, strengthModifier: 0, mythicStrength: 0, drawn: null }, { rounds: 24, pools: [] });
    const targets = ["a", "a", "b", "b", "a", "a", "b", "a", "a"];
    const switches = switchCounts(targets);
    expect(switches).toEqual([0, 0, 1, 1, 2, 2, 3, 4, 4]);
    const calls = calledShots(
      plan.tests.map((t, i) => ({ group: t.group, target: targets[i]! })),
      new Map([["0:a", "head"], ["1:b", "tail"]]),
      "leftArm",
      (t) => (t === "b" ? ["head", "torso", "leftArm"] : ["head", "torso", "leftArm", "tail"]),
    );
    // First half: A's own choice reused on return; B takes the global.
    expect(calls.slice(0, 4).map((c) => c.location)).toEqual(["head", "head", "leftArm", "leftArm"]);
    // Second half: A takes the global; B's Tail isn't on its anatomy → Random, warned.
    expect(calls.slice(4).map((c) => c.location)).toEqual(["leftArm", "leftArm", null, "leftArm", "leftArm"]);
    expect(calls[6]!.unavailable).toBe(true);
    const planned: PlannedAttack[] = plan.tests.map((t, i) => ({
      index: i,
      group: t.group,
      target: { id: targets[i]!, name: targets[i]!.toUpperCase(), img: null },
      distance: 30,
      manualDistance: false,
      calledLocation: calls[i]!.location,
      math: rowMath({ family: "ranged", prepared: [{ label: "WFR", value: 65 }], firingBonus: 0, situational: 0, attackModifier: 0, switches: switches[i]!, distance: 30, bands: { type: "optimal", min: 10, max: 100 }, perceptiveRange: 100, unbracedLongBarrel: false, shortRangePenalty: false, state: NO_TARGET_STATE, rounds: [], called: calls[i]!.location !== null }, TEXT),
      rounds: [round(i + 1)],
    }));
    const result = await executeAttacks(planned, options(), scripted([32, 87, 14, 35, 71, 27, 20, 83, 7]));
    expect(result.rows.map((r) => r.group)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1]);
    expect(result.rows.map((r) => r.index + 1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(result.roundsFired).toBe(9);
    // Test 7 against B with Random: ordinary TN 65 − 30 switches.
    expect(result.rows[6]!.tn).toBe(35);
  });

  it("fires one Burst (3) from five rounds at the least favourable round, three damage records", async () => {
    const plan = firingPlan({ type: "burst", parameter: 3, length: "full", custom: 1, strengthModifier: 0, mythicStrength: 0, drawn: null }, { rounds: 5, pools: [{ id: "action", available: 4, perTest: 1, perExecution: 0 }] });
    expect(plan.tests).toHaveLength(1);
    const rounds = [round(1, { name: "Sabot", standard: false }), round(2), round(3, { name: "Tracer", standard: false })];
    const row = rowMath({ family: "ranged", prepared: [{ label: "WFR", value: 60 }], firingBonus: plan.bonus, situational: 0, attackModifier: 0, switches: 0, distance: null, bands: { type: "none" }, perceptiveRange: null, unbracedLongBarrel: false, shortRangePenalty: false, state: NO_TARGET_STATE, rounds: [10, 0, 10], called: false }, TEXT);
    expect(row.ordinary).toBe(70);
    const result = await executeAttacks([{ index: 0, group: 0, target: null, distance: null, manualDistance: false, calledLocation: null, math: row, rounds }], options(), scripted([23]));
    expect(result.rows[0]!.hits).toHaveLength(3);
    expect(result.rows[0]!.hits.map((h) => h.round.name)).toEqual(["Sabot", "FMJ", "Tracer"]);
    expect(result.roundsFired).toBe(3);
    expect(5 - result.roundsFired).toBe(2);
    expect(chargesSpent({ amount: 1, perAttack: true }, { tests: result.rows.length, succeeded: 1 }, true)).toBe(1);
  });

  it("reads each hit's reversed digits against its own target's anatomy, by stable key", async () => {
    const at = (type: "head" | "torso" | "arm" | "leg", label: string, from: number, to: number) => ({ type, label, placement: "none" as const, order: 0, hit: { from, to } });
    const biped = { head: at("head", "Head", 1, 10), arms: at("arm", "Arms", 11, 30), legs: at("leg", "Legs", 31, 60), torso: at("torso", "Torso", 61, 100) };
    const centaur = { head: at("head", "Head", 1, 5), upper: at("torso", "Upper Torso", 6, 40), lower: at("torso", "Lower Torso", 41, 70), legs: at("leg", "Legs", 71, 100) };
    const test = (index: number, anatomy: PlannedAttack["anatomy"], called: string | null = null): PlannedAttack => ({ index, group: 0, target: { id: `t${index}`, name: "Same Name", img: null }, distance: null, manualDistance: false, calledLocation: called, anatomy, math: math(90, called ? { calledPenalty: -20, target: 70 } : {}), rounds: [round(index + 1)] });
    // 48 → 84 on both plans; 70 → "07", a leading zero; 40 → 04 without
    // ranges; a Called Shot keeps its own location; 95 misses.
    const result = await executeAttacks([test(0, biped), test(1, centaur), test(2, centaur), test(3, null), test(4, biped, "Head"), test(5, biped)], options(), scripted([48, 48, 70, 40, 12, 95]));
    expect(result.rows.map((r) => r.hitLocation)).toEqual([
      { kind: "resolved", key: "torso", label: "Torso" },
      { kind: "resolved", key: "legs", label: "Legs" },
      { kind: "resolved", key: "upper", label: "Upper Torso" },
      { kind: "manual", reason: "noRanges" },
      null,
      null,
    ]);
    expect(result.rows[2]!.result.location).toEqual({ kind: "reversed", digits: "07" });
  });

  it("gives Sustained (4) one Test and four separately addressable hits", async () => {
    const rounds = [1, 2, 3, 4].map((p) => round(p));
    const result = await executeAttacks([{ index: 0, group: 0, target: null, distance: null, manualDistance: false, calledLocation: null, math: math(70), rounds }], options(), scripted([24]));
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.hits.map((h) => h.round.position)).toEqual([1, 2, 3, 4]);
  });

  it("stops a Heavy Auto (9) when the Drop fails after Test 3: six skipped, three rounds, no later rolls", async () => {
    const planned: PlannedAttack[] = Array.from({ length: 9 }, (_, i) => ({ index: i, group: i < 4 ? 0 : 1, target: null, distance: null, manualDistance: false, calledLocation: null, math: math(45), rounds: [round(i + 1)] }));
    const dice = scripted([32, 1, 87, 8, 41, 91]);
    const result = await executeAttacks(planned, options({ drop: { target: 40, penalty: 0, mitigation: 0 } }), dice);
    expect(result.rows).toHaveLength(3);
    expect(result.skipped).toBe(6);
    expect(result.dropped).toEqual({ afterTest: 3 });
    expect(result.roundsFired).toBe(3);
    expect(result.rows[2]!.drop).toMatchObject({ roll: 91, passed: false, degrees: 5 });
    expect(dice.used.filter((u) => u === "test")).toHaveLength(3);
    // A failure after the final Test skips nothing.
    const last = await executeAttacks(planned.slice(0, 1), options({ drop: { target: 40, penalty: 0, mitigation: 0 } }), scripted([32, 99]));
    expect(last).toMatchObject({ skipped: 0, dropped: { afterTest: 1 } });
  });

  it("rolls damage on a miss by policy, maximizes a critical, and rerolls Homing once", async () => {
    const miss = await executeAttacks([{ index: 0, group: 0, target: null, distance: null, manualDistance: false, calledLocation: null, math: math(30), rounds: [round(1)] }], options({ rollOnMiss: false }), scripted([80]));
    expect(miss.rows[0]!.hits[0]!.damage).toBeNull();
    const crit = await executeAttacks([{ index: 0, group: 0, target: null, distance: null, manualDistance: false, calledLocation: null, math: math(30), rounds: [round(1)] }], options(), scripted([1], [[2, 3, 4]]));
    expect(crit.rows[0]!.hits[0]!.damage).toMatchObject({ dice: [2, 3, 4], total: 36 });
    const homing = await executeAttacks([{ index: 0, group: 0, target: null, distance: null, manualDistance: false, calledLocation: null, math: math(60), rounds: [round(1, { homing: true })] }], options({ critical: { success: 3, failure: 98 } }), scripted([83, 32]));
    expect(homing.rows[0]!).toMatchObject({ result: { roll: 32, hit: true }, homing: { roll: 83 } });
  });

  it("chooses a weighted Outcome per hit: the thrown axe's blunt impact zeroes Pierce", async () => {
    const blunt = { id: "blunt", label: "Blunt Impact", probability: 50, patch: { types: ["bludgeoning" as never], pierce: { type: "set" as const, value: 0 } } };
    const axe = round(null, { name: null, damage: { count: 2, die: "d10", base: 8, pierce: 4, specialDamage: 0, types: ["slashing" as never] }, outcomes: [blunt] });
    const result = await executeAttacks([{ index: 0, group: 0, target: null, distance: 18, manualDistance: false, calledLocation: null, math: math(30), rounds: [axe] }], options(), scripted([24, 37], [[7, 5]]));
    expect(result.rows[0]!.hits[0]).toMatchObject({ outcome: { label: "Blunt Impact", roll: 37 }, types: ["bludgeoning"], damage: { pierce: 0, total: 20 } });
    expect(result.roundsFired).toBe(0);
  });

  it("applies an Outcome to the fired child's own damage: special rounds, Spread dice and the roller's override survive", async () => {
    // A 100% type-only Outcome on a special round (4D10+9, Pierce 15).
    const sabot = { count: 4, die: "d10" as const, base: 9, pierce: 15, specialDamage: 2, types: ["kinetic" as never] };
    const typed = { id: "t", label: "Burning", probability: 100, patch: { types: ["fire" as never] } };
    const one = await executeAttacks([{ index: 0, group: 0, target: null, distance: 5, manualDistance: false, calledLocation: null, math: math(60, { diceDelta: 1 }), rounds: [round(1, { name: "Sabot", standard: false, damage: sabot, outcomes: [typed] })] }], options(), scripted([20, 50], [[1, 1, 1, 1, 1]]));
    // Spread's +1 die still applies: five dice, base 9, Pierce 15, fire.
    expect(one.rows[0]!.hits[0]).toMatchObject({ types: ["fire"], specialDamage: 2, damage: { dice: [1, 1, 1, 1, 1], pierce: 15, total: 14 } });

    // A nonzero Pierce change adds to the child's own Pierce.
    const harder = { id: "h", label: "Hard", probability: 100, patch: { pierce: { type: "add" as const, value: 3 } } };
    const two = await executeAttacks([{ index: 0, group: 0, target: null, distance: 5, manualDistance: false, calledLocation: null, math: math(60), rounds: [round(1, { damage: sabot, outcomes: [harder] })] }], options(), scripted([20, 50]));
    expect(two.rows[0]!.hits[0]!.damage).toMatchObject({ pierce: 18 });

    // The roller's one-use override (2D10+1, Pierce 4) is kept against an
    // Outcome that changes the dice and Pierce; its type still applies.
    const blunt = { id: "b", label: "Blunt", probability: 100, patch: { count: { type: "set" as const, value: 6 }, pierce: { type: "set" as const, value: 0 }, types: ["bludgeoning" as never] } };
    const overridden = { count: 2, die: "d10" as const, base: 1, pierce: 4, specialDamage: 0, types: ["kinetic" as never] };
    const three = await executeAttacks([{ index: 0, group: 0, target: null, distance: 5, manualDistance: false, calledLocation: null, math: math(60), rounds: [round(1, { damage: overridden, outcomes: [blunt], locked: { count: true, die: true, base: true, pierce: true, specialDamage: false } })] }], options(), scripted([20, 50], [[3, 3]]));
    expect(three.rows[0]!.hits[0]).toMatchObject({ types: ["bludgeoning"], damage: { dice: [3, 3], pierce: 4, total: 7 } });
  });

  it("keeps only the fields the roller set: an Outcome still changes the others", async () => {
    const figures = { count: 2, die: "d10" as const, base: 8, pierce: 4, specialDamage: 0, types: ["kinetic" as never] };
    const fire = async (overrides: AttackOverrides, patch: PlannedRound["outcomes"][number]["patch"], formula = "") => {
      const planned = round(1, { damage: figures, outcomes: [{ id: "o", label: "O", probability: 100, patch }], locked: useLock(overrides, formula, "") });
      const { rows } = await executeAttacks([{ index: 0, group: 0, target: null, distance: 5, manualDistance: false, calledLocation: null, math: math(60), rounds: [planned] }], options(), scripted([20, 50]));
      const { die, damage } = rows[0]!.hits[0]!;
      return [damage!.dice.length, die, damage!.total - damage!.dice.reduce((sum, n) => sum + n, 0)];
    };
    const set = (value: string) => ({ type: "set" as const, value });
    const patch = { count: { type: "add" as const, value: 1 }, die: "d5" as const, base: { type: "add" as const, value: 3 } };
    // A base Set to 8 leaves the dice to the Outcome; a count Set, the base.
    expect(await fire({ baseDamage: set("8") }, patch)).toEqual([3, "d5", 8]);
    expect(await fire({ dice: { count: set("2") } }, patch)).toEqual([2, "d5", 11]);
    expect(await fire({ dice: { die: "d10" } }, patch)).toEqual([3, "d10", 11]);
    // Add sets nothing, and a formula is the whole of the dice and base.
    expect(await fire({ baseDamage: { type: "add", value: "2" } }, patch)).toEqual([3, "d5", 11]);
    expect(await fire({}, patch, "2d10+8")).toEqual([2, "d10", 8]);
    // Special Damage alike, as the hit's snapshot keeps it.
    const special = async (overrides: AttackOverrides, specialDamage: number) => {
      const outcome = { id: "o", label: "O", probability: 100, patch: { count: { type: "add" as const, value: 1 }, specialDamage: { type: "set" as const, value: 1 } } };
      const planned = round(1, { damage: { ...figures, specialDamage }, outcomes: [outcome], locked: useLock(overrides, "", "") });
      const { rows } = await executeAttacks([{ index: 0, group: 0, target: null, distance: 5, manualDistance: false, calledLocation: null, math: math(60), rounds: [planned] }], options(), scripted([20, 50]));
      return [rows[0]!.hits[0]!.damage!.dice.length, rows[0]!.hits[0]!.specialDamage];
    };
    expect(await special({ specialDamage: set("8") }, 8)).toEqual([3, 8]);
    expect(await special({ specialDamage: { type: "add", value: "8" } }, 8)).toEqual([3, 1]);
    expect(await special({}, 0)).toEqual([3, 1]);
  });

  it("keeps both rolls for a helpless melee target and uses the better", async () => {
    const helpless = math(50, { automatic: true });
    const result = await executeAttacks([{ index: 0, group: 0, target: null, distance: 1, manualDistance: false, calledLocation: null, math: helpless, rounds: [round(null)] }], options(), scripted([77], [[1, 1, 1], [9, 9, 9]]));
    expect(result.rows[0]!.result.hit).toBe(true);
    expect(result.rows[0]!.hits[0]).toMatchObject({ damage: { total: 33 }, alternate: { total: 9 } });
  });
});
