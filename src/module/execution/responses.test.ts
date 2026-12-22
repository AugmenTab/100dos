import { describe, expect, it } from "vitest";
import type { DefenderState } from "./damage-engine.js";
import type { ResolutionSnapshot, ResolvedTest } from "./resolution.js";
import {
  type DefenderView,
  type ResponseMethod,
  type RowDraft,
  correctedFacts,
  initialDrafts,
  oppose,
  planResponses,
  project,
  responsePenalty,
  rollResponses,
  rowFacts,
} from "./responses.js";

const SABLE = "Scene.s.Token.sable";
const MARINE = "Scene.s.Token.marine";

const loc = (key: string, label: string, type: string, armor: number) => ({ key, label, type, universal: armor + 9, piercing: armor + 9, slashing: armor + 9, bludgeoning: armor + 9, toughness: 5, mythic: 4 });

const state = (): DefenderState => ({
  shields: [{ id: "shield", name: "Shield", integrity: 10, max: 60 }],
  wounds: 68,
  woundsMax: 68,
  temp: 0,
  locations: [loc("head", "Head", "head", 15), loc("torso", "Torso", "torso", 17), loc("leftArm", "Left Arm", "arm", 14), loc("rightArm", "Right Arm", "arm", 14), loc("leftLeg", "Left Leg", "leg", 14), loc("rightLeg", "Right Leg", "leg", 14)],
});

const range = (from: number, to: number) => ({ from, to });
const anatomy = {
  head: { type: "head" as const, label: "Head", placement: "none" as const, order: 0, hit: range(1, 10) },
  rightArm: { type: "arm" as const, label: "Right Arm", placement: "right" as const, order: 0, hit: range(11, 20) },
  leftArm: { type: "arm" as const, label: "Left Arm", placement: "left" as const, order: 0, hit: range(21, 30) },
  torso: { type: "torso" as const, label: "Torso", placement: "none" as const, order: 0, hit: range(31, 60) },
  rightLeg: { type: "leg" as const, label: "Right Leg", placement: "right" as const, order: 0, hit: range(61, 80) },
  leftLeg: { type: "leg" as const, label: "Left Leg", placement: "left" as const, order: 0, hit: range(81, 100) },
};

const sable: DefenderView = { ref: { tokenUuid: SABLE, actorUuid: "Actor.sable", name: "Sable-127" }, state: state(), anatomy };

// The Auto (9) example: [roll, TN, target, location key, dice, base, Pierce].
const AUTO: [number, number, string, string, number[], number, number][] = [
  [32, 65, SABLE, "torso", [5, 4, 3], 6, 12],
  [72, 65, SABLE, "leftArm", [4, 3, 3], 6, 16],
  [53, 65, SABLE, "leftArm", [4, 5, 6], 6, 12],
  [1, 65, SABLE, "head", [10, 6, 4], 6, 12],
  [84, 55, MARINE, "torso", [6, 4, 5], 3, 20],
  [21, 75, SABLE, "torso", [10, 7, 8], 1, 25],
  [48, 55, MARINE, "leftLeg", [5, 4, 7], 6, 12],
  [81, 65, SABLE, "rightArm", [7, 5, 4], 6, 16],
  [61, 65, SABLE, "head", [10, 9, 8], 12, 4],
];

function test(n: number, [roll, tn, target, key, dice, base, pierce]: (typeof AUTO)[number]): ResolvedTest {
  const hit = roll <= tn;
  const critical = roll === 1;
  return {
    test: n,
    outcome: hit ? "success" : "failure",
    critical,
    hit,
    degrees: critical ? 5 : Math.floor(Math.abs(tn - roll) / 10),
    roll,
    tn,
    target,
    location: !hit ? null : critical ? { kind: "choose" } : { kind: "resolved", key, label: key, anatomy: "race" },
    hits: [{ hit: 1, round: { position: n, name: null, key: null, standard: true }, damage: { total: (critical ? 30 : dice.reduce((a, b) => a + b, 0)) + base, dice, base, pierce, types: ["universal"], specialDamage: 0 }, embedding: null, die: "d10", rules: [], kinetic: null }],
    ordinary: tn,
    called: false,
    automatic: false,
    digits: hit && !critical ? "00" : null,
  };
}

const snapshot = (tests: ResolvedTest[] = AUTO.map((row, i) => test(i + 1, row))): ResolutionSnapshot => ({
  version: 2,
  execution: "exec",
  order: 1,
  kind: "attack",
  source: { actorUuid: "Actor.insurrectionist", itemUuid: "Actor.insurrectionist.Item.ma5c", actionId: "fire", itemName: "MA5C", actionName: "Fire Weapon", actionType: "rangedAttack" },
  shooter: null,
  recipients: [{ tokenUuid: SABLE, actorUuid: "Actor.sable", name: "Sable-127" }, { tokenUuid: MARINE, actorUuid: "Actor.marine", name: "Marine" }],
  tests,
  areas: [],
  pending: [],
  responses: { evasion: { state: "default", characteristics: ["agi"], bonus: "" }, named: [] },
  use: { damageType: null, rules: [] },
  opposition: { critical: { success: 1, failure: 100 }, characteristicModifier: 5 },
});

const method = (id: "evade" | "parry", value: number, modifier = 6): ResponseMethod => ({ id, kind: id, responseId: "evasion", resolution: "opposed", label: id, value, contributions: [], characteristicModifier: modifier, critical: { success: 1, failure: 100 } });

const dice = (d100: number[], d10: number[] = []) => ({ d100: async () => d100.shift()!, d10: async () => d10.shift()! });

describe("response penalties", () => {
  it("Evade, won Parry, lost Parry, Parry, Evade take 0, −10, −10, −20, −40", async () => {
    // Attacks that hit: #2 with 0 DoS (won by a 4-DoS Parry), #3 with 6 DoS
    // (a passed 0-DoS Parry loses).
    const tests = [test(1, [50, 65, SABLE, "torso", [1], 0, 0]), test(2, [61, 65, SABLE, "torso", [1], 0, 0]), test(3, [5, 65, SABLE, "torso", [1], 0, 0]), test(4, [50, 65, SABLE, "torso", [1], 0, 0]), test(5, [50, 65, SABLE, "torso", [1], 0, 0])];
    const snap = snapshot(tests);
    const methods = new Map([["evade", method("evade", 70)], ["parry", method("parry", 70)]]);
    const drafts: RowDraft[] = ["evade", "parry", "parry", "parry", "evade"].map((m, i) => ({ test: i + 1, selected: true, method: m, target: SABLE, location: null, attackModifier: 0, responseModifier: 0 }));
    const rows = drafts.map((d) => rowFacts(snap, d, sable));
    const rolled = await rollResponses(snap, rows, drafts, methods, 0, dice([99, 20, 60, 99, 99]));
    expect(rolled.map((r) => r.attempt?.penalty)).toEqual([0, -10, -10, -20, -40]);
    expect(rolled.map((r) => r.attempt?.tn)).toEqual([70, 60, 60, 50, 30]);
    expect(rolled[1]).toMatchObject({ outcome: "parried", lands: false });
    expect(rolled[2]!.attempt).toMatchObject({ success: true, opposition: { won: false, reason: "degrees" } });
    expect(rolled[2]).toMatchObject({ outcome: "hit", lands: true });
  });

  it("shows a Parry's range while earlier Parries are unresolved", () => {
    expect(responsePenalty("parry", [{ kind: "evade", won: null }, { kind: "parry", won: null }])).toEqual({ low: -20, high: -10 });
    expect(responsePenalty("evade", [{ kind: "parry", won: true }, { kind: "named", won: null }])).toEqual({ low: -20, high: -20 });
    expect(responsePenalty("named", [{ kind: "evade", won: null }])).toEqual({ low: 0, high: 0 });
    const methods = new Map([["evade", method("evade", 70)], ["parry", method("parry", 65)]]);
    const drafts = ["parry", "evade", "parry"].map((m, i) => ({ test: i + 1, selected: true, method: m, target: SABLE, location: null, attackModifier: 0, responseModifier: 0 }));
    expect(planResponses(drafts, methods, 0).map((p) => [p.low, p.high])).toEqual([[65, 65], [60, 60], [45, 55]]);
  });

  it("charges nothing for unselected rows", () => {
    const methods = new Map([["evade", method("evade", 70)]]);
    const drafts = [true, false, true].map((selected, i) => ({ test: i + 1, selected, method: "evade", target: SABLE, location: null, attackModifier: 0, responseModifier: 0 }));
    expect(planResponses(drafts, methods, 5).map((p) => p.low)).toEqual([75, 65]);
  });
});

describe("opposition", () => {
  const hit = { success: true, hit: true, critical: false, degrees: 2, modifier: 5 };
  const d10 = (values: number[]) => async () => values.shift()!;

  it("a failed response loses; a passed one beats a standing miss without making it a hit", async () => {
    expect(await oppose(hit, { success: false, critical: false, degrees: 4, modifier: 6 }, d10([]))).toMatchObject({ won: false, reason: "failed" });
    expect(await oppose({ ...hit, hit: false, success: false }, { success: true, critical: false, degrees: 0, modifier: 6 }, d10([]))).toMatchObject({ won: true, reason: "miss" });
  });

  it("critical precedence: an ordinary success never beats a critical hit", async () => {
    expect(await oppose({ ...hit, critical: true, degrees: 0 }, { success: true, critical: false, degrees: 6, modifier: 6 }, d10([]))).toMatchObject({ won: false, reason: "criticalHit" });
    expect(await oppose(hit, { success: true, critical: true, degrees: 0, modifier: 6 }, d10([]))).toMatchObject({ won: true, reason: "critical" });
  });

  it("then Degrees of Success, then modifiers, then a repeated D10 roll-off", async () => {
    expect(await oppose(hit, { success: true, critical: false, degrees: 1, modifier: 9 }, d10([]))).toMatchObject({ won: false, reason: "degrees" });
    expect(await oppose(hit, { success: true, critical: false, degrees: 2, modifier: 6 }, d10([]))).toMatchObject({ won: true, reason: "modifier" });
    expect(await oppose(hit, { success: true, critical: false, degrees: 2, modifier: 5 }, d10([4, 4, 3, 7]))).toEqual({ won: true, reason: "rolloff", rolloff: [{ attack: 4, defense: 4 }, { attack: 3, defense: 7 }] });
  });

  it("respects authored critical bands on the response", async () => {
    const snap = snapshot([test(1, [50, 65, SABLE, "torso", [1], 0, 0])]);
    const banded: ResponseMethod = { ...method("evade", 40), critical: { success: 5, failure: 96 } };
    const drafts = [{ test: 1, selected: true, method: "evade", target: SABLE, location: null, attackModifier: 0, responseModifier: 0 }];
    const rolled = await rollResponses(snap, drafts.map((d) => rowFacts(snap, d, sable)), drafts, new Map([["evade", banded]]), 0, dice([4]));
    expect(rolled[0]!.attempt).toMatchObject({ critical: true, success: true, opposition: { won: true, reason: "critical" } });
  });
});

describe("the Sable Auto (9) scenario", () => {
  const snap = snapshot();

  it("starts with Sable's hits selected and the Marine's on its own path", () => {
    const drafts = initialDrafts(snap, sable, "evade");
    expect(drafts.filter((d) => d.selected).map((d) => d.test)).toEqual([1, 3, 4, 6, 9]);
  });

  it("an unopposed hit still counts in the success projection; a selected miss changes the failure projection", () => {
    const drafts = initialDrafts(snap, sable, "evade").map((d) => (d.test === 3 ? { ...d, selected: false } : d.test === 4 ? { ...d, location: "head" } : d));
    const rows = drafts.map((d) => rowFacts(snap, d, sable));
    const base = project(sable.state, rows, drafts);
    expect(base.succeedRows).toEqual([3]);
    expect(base.succeed.shields[0]!.integrity).toBe(0);
    expect(base.failRows).toEqual([1, 3, 4, 6, 9]);
    // Miss 2 reads its reversed digits (27) on Sable: Left Arm.
    const withMiss = drafts.map((d) => (d.test === 2 ? { ...d, selected: true } : d));
    const rows2 = withMiss.map((d) => rowFacts(snap, d, sable));
    expect(rows2[1]!.location).toMatchObject({ key: "leftArm", source: "digits" });
    const projected = project(sable.state, rows2, withMiss);
    expect(projected.failRows).toEqual([1, 2, 3, 4, 6, 9]);
    expect(projected.fail.wounds).not.toBe(base.fail.wounds);
    // A miss's Taken is hypothetical.
    expect(projected.taken[1]!.possible).toBe(true);
    expect(projected.taken[0]!.possible).toBe(false);
  });

  it("a switched target and a corrected TN re-judge the original roll", () => {
    const toSable = rowFacts(snap, { test: 7, selected: true, method: "evade", target: SABLE, location: null, attackModifier: 0, responseModifier: 0 }, sable)!;
    expect(toSable).toMatchObject({ redirected: true, exposure: "direct", own: true });
    const missed = rowFacts(snap, { test: 7, selected: true, method: "evade", target: SABLE, location: null, attackModifier: -10, responseModifier: 0 }, sable)!;
    expect(missed.corrected).toMatchObject({ hit: false, tn: 45 });
    const hitNow = correctedFacts(snap, snap.tests[1]!, 10);
    expect(hitNow).toMatchObject({ hit: true, tn: 75 });
    // The critical hit keeps its critical whatever the TN.
    expect(correctedFacts(snap, snap.tests[3]!, -60)).toMatchObject({ hit: true, critical: true });
  });

  it("all misses stay reviewable and nothing is selected by default", () => {
    const misses = snapshot([2, 5, 8].map((n, i) => test(i + 1, AUTO[n - 1]!)));
    const drafts = initialDrafts(misses, sable, "evade");
    expect(drafts.map((d) => d.selected)).toEqual([false, false, false]);
    expect(drafts.map((d) => rowFacts(misses, d, sable)?.own)).toEqual([false, false, false]);
  });

  it("a critical hit's location waits for a choice and never guesses", () => {
    const facts = rowFacts(snap, { test: 4, selected: true, method: "evade", target: SABLE, location: null, attackModifier: 0, responseModifier: 0 }, sable)!;
    expect(facts.location).toEqual({ key: null, label: null, source: "choose" });
  });
});

describe("areas", () => {
  it("reaches only who the final coverage caught, at the zone's amount, least armored location, even after a missed aim", () => {
    const miss = test(1, [90, 65, MARINE, "torso", [5, 5, 4], 10, 6]);
    miss.hits[0]!.rules = [{ id: "blast", value: 6 }, { id: "kill", value: 2 }];
    const snap = { ...snapshot([miss]), areas: [{ test: 1, hit: 1, part: 1, aim: { x: 0, y: 0 }, final: { x: 4, y: 0 }, direction: null, scatter: null, moved: false, recipients: [{ target: SABLE, zone: "kill" as const, amount: 48 }], regions: [] }] };
    const facts = rowFacts(snap, initialDrafts(snap, sable, "evade")[0]!, sable)!;
    expect(facts).toMatchObject({ exposure: "area", own: true, zone: "kill" });
    expect(facts.events[0]).toMatchObject({ damage: 48, pierce: 6, location: "leastArmored", key: "1.1.1" });
    const marine: DefenderView = { ...sable, ref: { tokenUuid: MARINE, actorUuid: "Actor.marine", name: "Marine" } };
    // The Marine was the target, but the scattered blast missed them.
    expect(rowFacts(snap, initialDrafts(snap, marine, "evade")[0]!, marine)).toMatchObject({ exposure: null, own: false, events: [] });
  });
});
