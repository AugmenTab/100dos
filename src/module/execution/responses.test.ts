import { describe, expect, it } from "vitest";
import type { ResolvedTest } from "./resolution.js";
import { AUTO, MARINE, SABLE, autoSnapshot as snapshot, autoTest, method, sable as sableView, scriptedDice as dice } from "./response-test-fixtures.js";
import {
  type DefenderView,
  type ResponseMethod,
  type RowDraft,
  correctedFacts,
  initialDrafts,
  legalMethods,
  oppose,
  planResponses,
  project,
  responsePenalty,
  rollResponses,
  rowFacts,
} from "./responses.js";

const sable = sableView();
const test = (n: number, [r, t, g, k, d, b, p]: [number, number, string, string, number[], number, number]): ResolvedTest => autoTest(n, [r, t, g, k, d, b, p, "FMJ"]);
const draft = (test: number, patch: Partial<RowDraft> = {}): RowDraft => ({ test, selected: true, method: "evade", target: SABLE, location: null, attackModifier: 0, responseModifier: 0, ...patch });

describe("legal methods", () => {
  const evasion = (state: "default" | "override" | "disabled" | "none", characteristics: ("agi" | "wfm")[] = ["agi"]) =>
    state === "disabled" || state === "none" ? { state } : { state, characteristics, bonus: "" };
  const named = { id: "courage", name: "Courage", resolution: "resistance" as const, options: [{ id: "tou", basis: { type: "characteristic" as const, characteristic: "tou" as const }, bonus: "", critical: { success: 1, failure: 100 } }] };

  it("Evade for AGI, Parry for WFM, then named responses; a disabled Evasion offers neither", () => {
    expect(legalMethods({ responses: { evasion: evasion("default", ["agi", "wfm"]), named: [] } }).map((m) => m.id)).toEqual(["evade", "parry"]);
    // A Natural Attack restricted to AGI: Evade only.
    expect(legalMethods({ responses: { evasion: evasion("override", ["agi"]), named: [] } }).map((m) => m.id)).toEqual(["evade"]);
    expect(legalMethods({ responses: { evasion: evasion("disabled"), named: [named] } }).map((m) => [m.id, m.kind, m.responseId])).toEqual([["named:courage", "named", "courage"]]);
    // A named response without any Test option can't be rolled.
    expect(legalMethods({ responses: { evasion: evasion("none"), named: [{ ...named, options: [] }] } })).toEqual([]);
  });
});

describe("response penalties", () => {
  it("Evade, won Parry, lost Parry, Parry, Evade take 0, −10, −10, −20, −40", async () => {
    // Attacks that hit: #2 with 0 DoS (won by a 4-DoS Parry), #3 with 6 DoS
    // (a passed 0-DoS Parry loses).
    const tests = [test(1, [50, 65, SABLE, "torso", [1], 0, 0]), test(2, [61, 65, SABLE, "torso", [1], 0, 0]), test(3, [5, 65, SABLE, "torso", [1], 0, 0]), test(4, [50, 65, SABLE, "torso", [1], 0, 0]), test(5, [50, 65, SABLE, "torso", [1], 0, 0])];
    const snap = snapshot(tests);
    const methods = new Map([["evade", method("evade", 70)], ["parry", method("parry", 70)]]);
    const drafts = ["evade", "parry", "parry", "parry", "evade"].map((m, i) => draft(i + 1, { method: m }));
    const rows = drafts.map((d) => rowFacts(snap, d, sable));
    const rolled = await rollResponses(snap, rows, drafts, methods, 0, dice([99, 20, 60, 99, 99]));
    expect(rolled.map((r) => r.attempt?.penalty)).toEqual([0, -10, -10, -20, -40]);
    expect(rolled.map((r) => r.attempt?.tn)).toEqual([70, 60, 60, 50, 30]);
    expect(rolled[1]).toMatchObject({ outcome: "parried", lands: false });
    expect(rolled[2]!.attempt).toMatchObject({ success: true, opposition: { won: false, reason: "degrees" } });
    expect(rolled[2]).toMatchObject({ outcome: "hit", lands: true });
  });

  it("adds a method's own chosen Conditionals once to each Test made with it, on top of its penalties", async () => {
    const quick = { label: "Quick", value: 10, key: "quick:a", itemId: "quick" };
    const calm = { label: "Calm", value: 0, key: "calm:a", itemId: "calm" };
    const snap = snapshot([1, 2, 3].map((n) => test(n, [50, 65, SABLE, "torso", [1], 0, 0])));
    const drafts = ["evade", "parry", "evade"].map((m, i) => draft(i + 1, { method: m, responseModifier: i === 2 ? 5 : 0 }));
    const rows = drafts.map((d) => rowFacts(snap, d, sable));
    const methods = new Map([["evade", { ...method("evade", 70), conditionals: [quick, calm] }], ["parry", method("parry", 65)]]);
    expect(planResponses(drafts, methods, 0).map((p) => p.high)).toEqual([80, 55, 65]);
    const rolled = await rollResponses(snap, rows, drafts, methods, 0, dice([99, 99, 99]));
    expect(rolled.map((r) => [r.attempt?.base, r.attempt?.tn, r.attempt?.conditionals])).toEqual([[70, 80, [quick, calm]], [65, 55, undefined], [70, 65, [quick, calm]]]);
  });

  it("shows a Parry's range while earlier Parries are unresolved", () => {
    expect(responsePenalty("parry", [{ kind: "evade", won: null }, { kind: "parry", won: null }])).toEqual({ low: -20, high: -10 });
    expect(responsePenalty("evade", [{ kind: "parry", won: true }, { kind: "named", won: null }])).toEqual({ low: -20, high: -20 });
    expect(responsePenalty("named", [{ kind: "evade", won: null }])).toEqual({ low: 0, high: 0 });
    const methods = new Map([["evade", method("evade", 70)], ["parry", method("parry", 65)]]);
    const drafts = ["parry", "evade", "parry"].map((m, i) => draft(i + 1, { method: m }));
    expect(planResponses(drafts, methods, 0).map((p) => [p.low, p.high])).toEqual([[65, 65], [60, 60], [45, 55]]);
  });

  it("charges nothing for unselected rows", () => {
    const methods = new Map([["evade", method("evade", 70)]]);
    const drafts = [true, false, true].map((selected, i) => draft(i + 1, { selected }));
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
    // Tied modifiers: a roll-off, repeated while the dice tie.
    expect(await oppose(hit, { success: true, critical: false, degrees: 2, modifier: 5 }, d10([4, 4, 3, 7]))).toEqual({ won: true, reason: "rolloff", rolloff: [{ attack: 4, defense: 4 }, { attack: 3, defense: 7 }] });
  });

  it("respects authored critical bands on the response", async () => {
    const snap = snapshot([test(1, [50, 65, SABLE, "torso", [1], 0, 0])]);
    const banded: ResponseMethod = { ...method("evade", 40), critical: { success: 5, failure: 96 } };
    const drafts = [draft(1)];
    const rolled = await rollResponses(snap, drafts.map((d) => rowFacts(snap, d, sable)), drafts, new Map([["evade", banded]]), 0, dice([4]));
    expect(rolled[0]!.attempt).toMatchObject({ critical: true, success: true, opposition: { won: true, reason: "critical" } });
  });

  it("a Resistance response is decided by its own Test and never negates the hit", async () => {
    const snap = snapshot([test(1, [20, 65, SABLE, "torso", [1], 0, 0])]);
    const courage: ResponseMethod = { ...method("evade", 50), id: "named:courage", kind: "named", responseId: "courage", resolution: "resistance", label: "Courage" };
    const drafts = [draft(1, { method: "named:courage" })];
    const rolled = await rollResponses(snap, drafts.map((d) => rowFacts(snap, d, sable)), drafts, new Map([["named:courage", courage]]), 0, dice([30]));
    expect(rolled[0]).toMatchObject({ outcome: "resisted", lands: true, attempt: { penalty: 0, opposition: { won: true, reason: "resisted" } } });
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

  it("a switched target and a corrected TN re-judge the original roll, both ways", () => {
    const toSable = rowFacts(snap, draft(7), sable)!;
    expect(toSable).toMatchObject({ redirected: true, exposure: "direct", own: true });
    const missed = rowFacts(snap, draft(7, { attackModifier: -10 }), sable)!;
    expect(missed.corrected).toMatchObject({ hit: false, tn: 45 });
    expect(correctedFacts(snap, snap.tests[1]!, 10)).toMatchObject({ hit: true, tn: 75 });
    // The critical hit keeps its critical whatever the TN.
    expect(correctedFacts(snap, snap.tests[3]!, -60)).toMatchObject({ hit: true, critical: true });
    // The snapshot itself is never changed.
    expect(snap.tests[6]!.target).toBe(MARINE);
  });

  it("responding to a Test aimed at another target takes it on if the response fails", async () => {
    const drafts = initialDrafts(snap, sable, "evade").map((d) => (d.test === 7 ? { ...d, selected: true } : { ...d, selected: false }));
    const rows = drafts.map((d) => rowFacts(snap, d, sable));
    const rolled = await rollResponses(snap, rows, drafts, new Map([["evade", method("evade", 70)]]), 0, dice([99]));
    expect(rolled.find((r) => r.test === 7)).toMatchObject({ outcome: "hit", lands: true });
  });

  it("all misses stay reviewable and nothing is selected by default", () => {
    const misses = snapshot([2, 5, 8].map((n, i) => autoTest(i + 1, AUTO[n - 1]!)));
    const drafts = initialDrafts(misses, sable, "evade");
    expect(drafts.map((d) => d.selected)).toEqual([false, false, false]);
    expect(drafts.map((d) => rowFacts(misses, d, sable)?.own)).toEqual([false, false, false]);
  });

  it("an interrupted sequence shows only the Tests that were executed", () => {
    const dropped = snapshot(AUTO.slice(0, 4).map((row, i) => autoTest(i + 1, row)));
    expect(initialDrafts(dropped, sable, "evade").map((d) => d.test)).toEqual([1, 2, 3, 4]);
  });

  it("a critical hit's location waits for a choice and never guesses", () => {
    const facts = rowFacts(snap, draft(4), sable)!;
    expect(facts.location).toEqual({ key: null, label: null, source: "choose" });
  });

  it("a Burst's children stay one response but keep each round's damage", () => {
    const burst = test(1, [30, 65, SABLE, "torso", [5, 5, 5], 6, 12]);
    burst.hits.push({ ...burst.hits[0]!, hit: 2, round: { position: 2, name: "Armor Piercing", key: null, standard: false }, damage: { ...burst.hits[0]!.damage!, total: 17, pierce: 16 } });
    const facts = rowFacts(snapshot([burst]), draft(1), sable)!;
    expect(facts.events.map((e) => [e.key, e.damage, e.pierce])).toEqual([["1.1", 21, 12], ["1.2", 17, 16]]);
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
