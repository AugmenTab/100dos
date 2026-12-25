import { describe, expect, it } from "vitest";
import type { RowText } from "./attack-math.js";
import { NO_TARGET_STATE } from "./attack-math.js";
import { type AttackUseInput, type AttackUseState, type UseRound, assignRange, attackUseModel, defaultRow, overriddenDamage, plannedAttacks, resizeRows } from "./attack-use-model.js";
import { overrideDuration, reapplication } from "./effect-application.js";
import { otherPlan, otherTest, payloadFormula, usePayload } from "./other-use.js";
import { type TestOption, needsResolution } from "../items/action-authoring.js";

const text = new Proxy({}, { get: (_t, key) => String(key) }) as RowText;
const damage = { count: 3, die: "d10" as const, base: 6, pierce: 12, specialDamage: 0, types: [] };
const round = (position: number, name: string, toHit = 0): UseRound => ({ key: name, position, name, standard: name === "FMJ", toHit, damage, homing: false, diceMinimum: null });

function input(patch: Partial<AttackUseInput> = {}): AttackUseInput {
  return {
    family: "ranged",
    base: { value: 65, contributions: [{ label: "WFR", value: 65 }] },
    adjustments: [],
    firing: [
      { id: "auto", type: "automatic", label: "Auto (9)", parameter: 9 },
      { id: "burst", type: "burst", label: "Burst (3)", parameter: 3 },
    ],
    roundsAvailable: 24,
    rounds: Array.from({ length: 24 }, (_, i) => round(i + 1, (i + 1) % 3 ? "FMJ" : "Tracer")),
    attackRound: { key: null, position: null, name: null, standard: true, toHit: 0, damage, homing: false, diceMinimum: null },
    outcomes: [],
    capacity: [],
    bands: { type: "optimal", min: 65, max: 390 },
    perceptiveRange: 100,
    longBarrel: false,
    shortRangePenalty: false,
    melee: null,
    drawback: { strengthModifier: 0, mythicStrength: 0 },
    targets: [
      { id: "human", name: "Human", img: null, measured: 32, state: NO_TARGET_STATE, locations: ["Head", "Torso", "Left Arm"] },
      { id: "centaur", name: "Centaur", img: null, measured: 58, state: NO_TARGET_STATE, locations: ["Head", "Upper Torso", "Front Left Leg"] },
    ],
    genericLocations: ["Head", "Torso"],
    ...patch,
  };
}

function state(patch: Partial<AttackUseState> = {}): AttackUseState {
  return { modeId: "auto", length: "full", custom: 1, situational: 0, braced: false, rows: [], calledGlobal: null, calls: new Map(), drawn: null, damageOverride: "", pierceOverride: "", damageType: null, overrides: {}, ...patch };
}

describe("attackUseModel", () => {
  it("plans Auto (9) as 4 + 5 with A/B/A targets, switches and per-target Called Shots per half", () => {
    const rows = assignRange(assignRange(resizeRows([], 9, input().targets), 0, 8, "human"), 2, 4, "centaur");
    const calls = new Map<string, string | null>([["0:human", "Head"], ["1:centaur", "Upper Torso"]]);
    const model = attackUseModel(input(), state({ rows, calls, calledGlobal: "Torso" }), text);
    expect(model.ready).toBe(true);
    expect(model.rows.map((r) => r.group)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1]);
    expect(model.rows.map((r) => r.called)).toEqual(["Head", "Head", null, null, "Upper Torso", "Torso", "Torso", "Torso", "Torso"]);
    // Centaur has no Torso: the global default falls back to Random in
    // the first half; its own second-half choice stands.
    expect(model.rows[2]!.calledUnavailable).toBe(true);
    expect(model.rows[4]!.calledUnavailable).toBe(false);
    // Original numbering, the first nine rounds, and the measured distance.
    expect(model.rows.map((r) => r.rounds[0]!.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(model.rows[0]!.distance).toBe(32);
    expect(model.rows[0]!.manual).toBe(false);
    const switches = model.rows.map((r) => r.math!.contributions.find((c) => c.label === "switches")?.value ?? 0);
    expect(switches).toEqual([0, 0, -10, -10, -10, -20, -20, -20, -20]);
  });

  it("caps melee and thrown Tests by their charge pools as a firing plan does, and refuses an empty pool", () => {
    const melee = input({ family: "melee", firing: [], roundsAvailable: null, melee: { perHalf: 3, cost: { type: "attacks", attacks: 1 }, slow: false }, bands: { type: "reach", reach: 2, weaponReach: 2 } as AttackUseInput["bands"], targets: [] });
    // Six Melee Attacks on a Full Action, but only four per-Test charges.
    const four = attackUseModel({ ...melee, capacity: [{ id: "action", available: 4, perTest: 1, perExecution: 0 }] }, state({ modeId: null }), text);
    expect([four.rows.length, four.requested, four.limitedBy, four.ready]).toEqual([4, 6, "action", true]);
    // A fixed per-use cost with nothing left: no Test at all.
    const none = attackUseModel({ ...melee, capacity: [{ id: "item", available: 0, perTest: 0, perExecution: 1 }] }, state({ modeId: null }), text);
    expect([none.rows.length, none.limitedBy, none.ready, none.problems]).toEqual([0, "item", false, ["noCapacity"]]);
    // A throw is one Test, refused the same way.
    const thrown = input({ family: "thrown", firing: [], roundsAvailable: null, capacity: [{ id: "action", available: 0, perTest: 1, perExecution: 0 }] });
    const refused = attackUseModel(thrown, state({ modeId: null }), text);
    expect([refused.rows.length, refused.limitedBy, refused.ready]).toEqual([0, "action", false]);
    expect(attackUseModel({ ...thrown, capacity: [{ id: "action", available: 1, perTest: 1, perExecution: 0 }] }, state({ modeId: null }), text).rows).toHaveLength(1);
  });

  it("keeps Custom 5 in one group and Custom 1 as one Test", () => {
    expect(attackUseModel(input(), state({ length: "custom", custom: 5 }), text).rows.map((r) => r.group)).toEqual([0, 0, 0, 0, 0]);
    expect(attackUseModel(input(), state({ length: "custom", custom: 1 }), text).rows).toHaveLength(1);
  });

  it("offers only a Full Action when nothing less will do, and keeps the choice for a mode that allows it", () => {
    const firing: AttackUseInput["firing"] = [
      { id: "auto", type: "automatic", label: "Auto (9)", parameter: 9 },
      { id: "flint", type: "flintlock", label: "Flintlock", parameter: null },
      { id: "one", type: "automatic", label: "Auto (1)", parameter: 1 },
    ];
    const shown = (modeId: string, length: AttackUseState["length"]) => {
      const m = attackUseModel(input({ firing }), state({ modeId, length, custom: 3 }), text);
      return [m.lengths, m.length, m.rows.length, m.ready];
    };
    for (const length of ["half", "full", "custom"] as const) {
      expect(shown("flint", length)).toEqual([["full"], "full", 1, true]);
      expect(shown("one", length)).toEqual([["full"], "full", 1, true]);
    }
    expect(shown("auto", "half")).toEqual([["half", "full", "custom"], "half", 4, true]);
    // An empty Flintlock is still a Full Action, refused for its rounds.
    const empty = attackUseModel(input({ firing, roundsAvailable: 0, rounds: [] }), state({ modeId: "flint", length: "half" }), text);
    expect([empty.lengths, empty.problems]).toEqual([["full"], ["noCapacity"]]);

    const melee = (cost: NonNullable<AttackUseInput["melee"]>["cost"]) =>
      attackUseModel(input({ family: "melee", firing: [], roundsAvailable: null, melee: { perHalf: 3, cost, slow: false } }), state({ modeId: null, length: "half" }), text);
    const full = melee({ type: "full" });
    expect([full.lengths, full.length, full.rows.length, full.ready]).toEqual([["full"], "full", 1, true]);
    expect(melee({ type: "half" }).lengths).toEqual(["half", "full", "custom"]);
  });

  it("caps Burst by complete bursts and uses the least favourable round", () => {
    const rounds = [round(1, "Sabot", 10), round(2, "FMJ", 0), round(3, "Sabot", 10), round(4, "Sabot", 10), round(5, "Sabot", 10)];
    const model = attackUseModel(input({ roundsAvailable: 5, rounds }), state({ modeId: "burst", length: "half" }), text);
    expect(model.rows).toHaveLength(1);
    expect(model.roundsFired).toBe(3);
    expect(model.rows[0]!.math!.contributions.find((c) => c.label === "round")).toBeUndefined();
  });

  it("adds a chosen Conditional once to every Test: not per round of a Burst, not per switch, and a zero visibly", () => {
    const eye = { label: "Eagle Eye", value: 10, key: "eye:a", itemId: "eye" };
    const calm = { label: "Calm", value: 0, key: "calm:a", itemId: "calm" };
    for (const [modeId, tests] of [["auto", 9], ["burst", 2]] as const) {
      const targets = (conditionals: AttackUseInput["conditionals"]) => attackUseModel(input({ conditionals }), state({ modeId, situational: -5 }), text).rows.map((r) => r.math!);
      const plain = targets([]);
      const chosen = targets([eye, calm]);
      expect(plain).toHaveLength(tests);
      expect(chosen.map((m) => m.target)).toEqual(plain.map((m) => m.target + 10));
      expect(chosen.every((m) => m.contributions.filter((c) => c.key).length === 2)).toBe(true);
    }
  });

  it("refuses an empty weapon and reports a vanished target without redirecting it", () => {
    expect(attackUseModel(input({ roundsAvailable: 0, rounds: [] }), state(), text).problems).toContain("noCapacity");
    const gone = attackUseModel(input(), state({ length: "custom", custom: 1, rows: [{ target: "ghost", distance: "", modifier: 0 }] }), text);
    expect(gone.rows[0]!.target).toBe("ghost");
    expect(gone.problems).toContain("missingTarget");
    expect(gone.ready).toBe(false);
  });

  it("marks a corrected distance as manual and grants no range bonus for an unknown one", () => {
    const manual = attackUseModel(input(), state({ length: "custom", custom: 1, rows: [{ target: "human", distance: "2", modifier: 0 }] }), text);
    expect(manual.rows[0]!.manual).toBe(true);
    expect(manual.rows[0]!.math!.contributions.some((c) => c.label === "pointBlank")).toBe(true);
    const unknown = attackUseModel(input(), state({ length: "custom", custom: 1, rows: [{ target: null, distance: "", modifier: 0 }] }), text);
    expect(unknown.rows[0]!.distance).toBeNull();
    expect(unknown.rows[0]!.math!.contributions.some((c) => c.label === "close" || c.label === "pointBlank")).toBe(false);
  });

  it("keeps each row's choices when the count changes", () => {
    const rows = [{ target: "centaur", distance: "40", modifier: -5 }];
    const grown = resizeRows(rows, 3, input().targets);
    expect(grown[0]).toEqual(rows[0]);
    expect(grown[2]!.target).toBe("centaur");
    expect(grown[2]!.modifier).toBe(0);
    expect(defaultRow([]).target).toBeNull();
  });

  it("hands the plan to execution with the per-use overrides", () => {
    const model = attackUseModel(input(), state({ length: "custom", custom: 1 }), text);
    const planned = plannedAttacks(model, input(), (d) => (d ? { ...d, pierce: 0 } : d));
    expect(planned[0]!.target?.name).toBe("Human");
    expect(planned[0]!.rounds[0]!.damage!.pierce).toBe(0);
  });
});

describe("overriddenDamage", () => {
  it("reads dice, a flat amount, a deliberate zero and refuses nonsense", () => {
    expect(overriddenDamage(damage, "2d5+1", "")).toMatchObject({ count: 2, die: "d5", base: 1, pierce: 12 });
    expect(overriddenDamage(damage, "0", "0")).toMatchObject({ count: 0, base: 0, pierce: 0 });
    expect(overriddenDamage(damage, "", "")).toEqual(damage);
    expect(overriddenDamage(damage, "lots", "")).toBe("invalid");
    expect(overriddenDamage(damage, "", "-3")).toBe("invalid");
  });

  it("deals one chosen type when several are allowed, and the first when none is chosen", () => {
    const mixed = { ...damage, types: ["piercing", "slashing"] } as typeof damage;
    expect([overriddenDamage(mixed, "", "", "slashing"), overriddenDamage(mixed, "", "", null), overriddenDamage(mixed, "", "", "bludgeoning")]).toMatchObject([{ types: ["slashing"] }, { types: ["piercing"] }, { types: ["piercing"] }]);
    // One allowed type (or none) is never narrowed.
    expect(overriddenDamage(damage, "", "", "slashing")).toEqual(damage);
  });
});

describe("Healing and Other", () => {
  it("adds chosen Conditionals to the initiating Test beside the Situational Modifier", () => {
    const option: TestOption = { id: "int", basis: { type: "characteristic", characteristic: "int" }, bonus: "", critical: { success: 1, failure: 100 } };
    const base = { value: 50, contributions: [{ label: "INT", value: 50 }] };
    const chosen = [{ label: "Steady Hands", value: 10, key: "s:a", itemId: "s" }];
    const test = (conditionals: typeof chosen) => otherTest(option, base, {} as Parameters<typeof otherTest>[2], -5, { bonus: "Bonus", situational: "Situational" }, conditionals);
    expect(test([]).value).toBe(45);
    expect(test(chosen)).toEqual({ value: 55, contributions: [...base.contributions, { label: "Situational", value: -5 }, ...chosen] });
    expect(base.contributions).toHaveLength(1);
  });

  it("honours the two failure flags independently and accepts a manual payload", () => {
    const kit = otherPlan(null, { formula: "", pierce: "" }, { consume: true, roll: false });
    expect(kit).toMatchObject({ payload: null, rollOn: { failure: false }, consumeOnFailure: true });
    const force = otherPlan(damage, { formula: "", pierce: "" }, { consume: false, roll: true });
    expect(force).toMatchObject({ rollOn: { failure: true }, consumeOnFailure: false });
    const biofoam = otherPlan(null, { formula: "1d10+5", pierce: "" }, { consume: true, roll: false });
    expect(biofoam.payload).toMatchObject({ count: 1, die: "d10", base: 5 });
    expect(payloadFormula(damage)).toBe("3D10 + 6");
    expect(payloadFormula({ ...damage, count: 0 })).toBe("6");
  });

  it("rolls nothing for an Action that deals no damage, stored or entered", () => {
    const stored = { dice: { count: "2", die: "d10" as const }, base: "3", pierce: "1", types: [], specialDamageBonus: "" };
    const entered = { formula: "1d10+5", pierce: "" };
    const scope = new Map<string, number>();
    const off = usePayload({ type: "other", damage: stored, dealsDamage: false }, scope, entered);
    expect(otherPlan(off.authored, off.entered, { consume: true, roll: true }).payload).toBeNull();
    const on = usePayload({ type: "other", damage: stored }, scope, { formula: "", pierce: "" });
    expect(on.authored).toMatchObject({ count: 2, base: 3 });
    // Healing always has a payload.
    expect(usePayload({ type: "healing", damage: stored, dealsDamage: false }, scope, entered)).toMatchObject({ authored: { count: 2 }, entered });
  });

  it("sends only Actions with something to resolve through the dialog", () => {
    expect(needsResolution({ type: "rangedAttack" })).toBe(true);
    expect(needsResolution({ type: "healing", damage: { dice: { count: "0" }, base: "" } })).toBe(false);
    expect(needsResolution({ type: "healing", damage: { dice: { count: "1" }, base: "" } })).toBe(true);
    expect(needsResolution({ type: "other", tests: [{ id: "t", basis: { type: "characteristic", characteristic: "cha" }, bonus: "", critical: { success: 1, failure: 100 } }] })).toBe(true);
    // A response its card can offer (19.9): Resistance alone, but nothing
    // to oppose, and no Test to resist with, leaves a use that only spends.
    const responses = (resolution: "opposed" | "resistance", options: TestOption[]) => ({ type: "other" as const, responses: [{ id: "r", name: "Endure", resolution, options }] });
    const tou: TestOption = { id: "tou", basis: { type: "characteristic", characteristic: "tou" }, bonus: "", critical: { success: 1, failure: 100 } };
    expect([responses("resistance", [tou]), responses("opposed", [tou]), responses("resistance", [])].map((a) => needsResolution(a))).toEqual([true, false, false]);
  });
});

describe("a target's inbound Attack Changes", () => {
  it("count on the Tests aimed at that target only, and join its breakdown", () => {
    const [human, centaur] = input().targets;
    const traced = { label: "Traced", value: 5 };
    const model = attackUseModel(input({ targets: [{ ...human!, inbound: [traced] }, centaur!] }), state({ rows: assignRange(resizeRows([], 9, input().targets), 4, 8, "centaur") }), text);
    const plain = attackUseModel(input(), state({ rows: assignRange(resizeRows([], 9, input().targets), 4, 8, "centaur") }), text);
    expect(model.rows.map((r, i) => r.math!.target - plain.rows[i]!.math!.target)).toEqual([5, 5, 5, 5, 0, 0, 0, 0, 0]);
    expect(model.rows[0]!.math!.contributions).toContainEqual(traced);
    expect(model.rows[4]!.math!.contributions).not.toContainEqual(traced);
  });
});

describe("delivered Effect reapplication", () => {
  const own = { kind: "counted" as const, formula: "", value: 3, unit: "round" as const, expiration: null, event: null, remaining: 3 };
  it("overrides the duration and follows Replace or Extend", () => {
    expect(overrideDuration(own, { choice: "minute", amount: "2", expiration: null, anchor: null })).toMatchObject({ unit: "minute", value: 2, remaining: 2 });
    expect(overrideDuration(own, { choice: "indefinite", amount: "", expiration: null, anchor: null }).kind).toBe("indefinite");
    expect(reapplication(null, own, "replace")).toEqual({ type: "create" });
    expect(reapplication({ ...own, remaining: 1 }, own, "replace")).toEqual({ type: "update", duration: own });
    expect(reapplication({ ...own, remaining: 1 }, own, "extend")).toMatchObject({ type: "update", duration: { remaining: 4, value: 6 } });
  });

  it("delivers a formula as authored, and extends by what it comes to on the recipient", () => {
    const tou = (mod: number) => new Map([["tou.mod", mod]]);
    const formula = { ...own, formula: "@tou.mod", value: null, remaining: null };
    expect(overrideDuration(formula, { choice: "default", amount: "", expiration: null, anchor: null })).toEqual(formula);
    expect(overrideDuration(own, { choice: "minute", amount: "@tou.mod + 1", expiration: null, anchor: null })).toMatchObject({ unit: "minute", formula: "@tou.mod + 1", value: null, remaining: null });
    const extend = (existing: typeof own | typeof formula, incoming: typeof own | typeof formula, mod: number) => reapplication(existing, incoming, "extend", tou(mod));
    expect(extend(formula, formula, 5)).toEqual({ type: "update", duration: { ...formula, remaining: 10 } });
    expect(extend({ ...formula, remaining: 1 } as unknown as typeof own, formula, 2)).toEqual({ type: "update", duration: { ...formula, remaining: 3 } });
    expect(extend(own, formula, 5)).toEqual({ type: "update", duration: { ...own, value: 8, remaining: 8 } });
    expect(extend(formula, own, 5)).toEqual({ type: "update", duration: { ...formula, remaining: 8 } });
    expect(reapplication(formula, formula, "replace", tou(5))).toEqual({ type: "update", duration: formula });
    // Dice come to no count: the new occurrence replaces the old, on either
    // side, unless time is recorded as remaining to add to.
    const dice = { ...formula, formula: "max(1, 1D5 - @tou.mod)" };
    const plus = overrideDuration(dice, { choice: "round", amount: "@tou.mod + 2", expiration: null, anchor: null }) as typeof formula;
    expect(extend(dice, plus, 7)).toEqual({ type: "update", duration: plus });
    expect(extend({ ...dice, formula: "" }, own, 7)).toEqual({ type: "update", duration: own });
    expect(extend({ ...dice, remaining: 3 } as unknown as typeof own, plus, 7)).toEqual({ type: "update", duration: { ...dice, remaining: 12 } });
    expect(extend({ ...dice, remaining: 0 } as unknown as typeof own, plus, 7)).toEqual({ type: "update", duration: { ...dice, remaining: 9 } });
    expect(extend({ ...dice, remaining: 1 } as unknown as typeof own, dice, 5)).toEqual({ type: "update", duration: dice });
  });
});
