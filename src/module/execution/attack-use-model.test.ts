import { describe, expect, it } from "vitest";
import type { RowText } from "./attack-math.js";
import { NO_TARGET_STATE } from "./attack-math.js";
import { type AttackUseInput, type AttackUseState, type UseRound, assignRange, attackUseModel, defaultRow, overriddenDamage, plannedAttacks, resizeRows, useLock } from "./attack-use-model.js";
import { applyOutcome } from "./attack-execution.js";
import { overrideDuration, reapplication, sameDelivery } from "./effect-application.js";
import { effectEnded } from "../items/effect-duration.js";
import { otherPlan, otherTest, payloadFormula } from "./other-use.js";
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

describe("useLock", () => {
  const strike = { pierce: { type: "set" as const, value: 0 }, base: { type: "add" as const, value: 1 }, types: ["bludgeoning" as const] };

  it("keeps what a use replaced from a weighted Outcome, and lets the Outcome change what it only added to", () => {
    const free = useLock(state());
    expect(applyOutcome(damage, strike, free)).toMatchObject({ base: 7, pierce: 0, types: ["bludgeoning"] });
    const set = useLock(state({ overrides: { pierce: { type: "set", value: "9" }, damageTypes: ["piercing"] } }));
    expect(applyOutcome({ ...damage, pierce: 9, types: ["piercing"] }, strike, set)).toMatchObject({ base: 7, pierce: 9, types: ["piercing"] });
    expect(useLock(state({ overrides: { pierce: { type: "add", value: "2" } } })).pierce).toBe(false);
    // The typed damage formula replaces dice and Base together.
    expect(applyOutcome(damage, strike, useLock(state({ damageOverride: "1d10" })))).toMatchObject({ count: 3, base: 6, pierce: 0 });
  });
});

describe("inbound attack modifiers", () => {
  it("add to the Tests aimed at their target alone", () => {
    const traced = { label: "Traced (Human)", value: 5 };
    const [human, centaur] = input().targets;
    const targets = [{ ...human!, inbound: [traced] }, centaur!];
    const rows = assignRange(assignRange(resizeRows([], 3, targets), 0, 2, "human"), 1, 1, "centaur");
    const burst = state({ modeId: "burst", length: "half", rows });
    const plain = attackUseModel(input(), burst, text).rows;
    const marked = attackUseModel(input({ targets }), burst, text).rows;
    // One burst Test at the human, then at the centaur.
    const at = (target: string) => ({ ...burst, rows: assignRange(rows, 0, 2, target) });
    const delta = (s: AttackUseState) => attackUseModel(input({ targets }), s, text).rows.map((r, i) => r.math!.target - attackUseModel(input(), s, text).rows[i]!.math!.target);
    expect(new Set(delta(at("human")))).toEqual(new Set([5]));
    expect(new Set(delta(at("centaur")))).toEqual(new Set([0]));
    // And mixed within one Attack, by each row's own target.
    expect(marked.map((r, i) => r.math!.target - plain[i]!.math!.target)).toEqual(marked.map((r) => (r.target === "human" ? 5 : 0)));
    for (const row of marked) expect(row.math!.contributions.filter((c) => c.label === traced.label)).toHaveLength(row.target === "human" ? 1 : 0);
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

describe("delivered Effect reapplication", () => {
  const own = { kind: "counted" as const, formula: "", value: 3, unit: "round" as const, expiration: null, event: null, remaining: 3 };
  it("overrides the duration and follows Replace or Extend", () => {
    expect(overrideDuration(own, { choice: "minute", amount: "2", expiration: null, anchor: null })).toMatchObject({ unit: "minute", value: 2, remaining: 2 });
    expect(overrideDuration(own, { choice: "indefinite", amount: "", expiration: null, anchor: null }).kind).toBe("indefinite");
    expect(reapplication(null, own, "replace")).toEqual({ type: "create" });
    expect(reapplication({ ...own, remaining: 1 }, own, "replace")).toEqual({ type: "update", duration: own });
    expect(reapplication({ ...own, remaining: 1 }, own, "extend")).toMatchObject({ type: "update", duration: { remaining: 4, value: 6 } });
  });

  it("finds the same Effect whoever delivered it, and no other", () => {
    const mark = { key: "rifle.a.d", effect: "Item.traced" };
    expect(sameDelivery(mark, "rifle.a.d", "Item.traced")).toBe(true);
    expect(sameDelivery(mark, "pistol.b.e", "Item.traced")).toBe(true);
    expect(sameDelivery(mark, "pistol.b.e", "Item.stunned")).toBe(false);
    // One delivered before the Effect was recorded: by its delivery alone.
    expect(sameDelivery({ key: "rifle.a.d" }, "pistol.b.e", "Item.traced")).toBe(false);
    expect(sameDelivery(undefined, "rifle.a.d", "Item.traced")).toBe(false);
  });

  it("ends a Temporary Effect at no time left, never a kept one or an unknown", () => {
    const ended = (remaining: number | null, deleteOnExpire = true, kind: "counted" | "indefinite" = "counted") => effectEnded({ duration: { ...own, kind, remaining }, deleteOnExpire });
    expect([ended(0), ended(1), ended(null), ended(0, false), ended(0, true, "indefinite")]).toEqual([true, false, false, false, false]);
  });
});
