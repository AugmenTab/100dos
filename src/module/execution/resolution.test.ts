import { describe, expect, it } from "vitest";
import { appliedEmbedded, emptyEmbedded, ingestConsequences } from "../embedded-objects.js";
import { type Dice, type PlannedAttack, type PlannedRound, executeAttacks } from "./attack-execution.js";
import { DEFAULT_CRITICAL, type DamageResult } from "./attack-resolution.js";
import { resolvedPayload } from "./other-use.js";
import type { RowMath } from "./attack-math.js";
import type { FinalArea, Landing } from "./area-use.js";
import type { PendingDelivery } from "./deliveries.js";
import { type RecipientRef, attackResolution, audienceResolution, boundTo, hitConsequence, openSupercombine, openTests, openToAnyone, otherResolution, recordedRecipient, struckToken, supercombineProjection } from "./resolution.js";

const scripted = (d100: number[]): Dice => ({ d100: async () => d100.shift()!, damage: async (count) => Array.from({ length: count }, () => 5) });
const math = (target: number): RowMath => ({ contributions: [{ label: "WFR", value: target }], ordinary: target, target, calledPenalty: 0, blocked: null, damage: "full", automatic: false });
const round = (position: number, name = "Needle"): PlannedRound => ({ position, name, standard: true, damage: { count: 2, die: "d10", base: 4, pierce: 2, specialDamage: 0, types: [] }, homing: false, diceMinimum: null, outcomes: [] });

// Two Grunts with one name: distinct tokens of one base Actor.
const refs = new Map<string, RecipientRef>([
  ["t1", { tokenUuid: "Scene.s.Token.t1", actorUuid: "Actor.grunt", name: "Grunt" }],
  ["t2", { tokenUuid: "Scene.s.Token.t2", actorUuid: "Actor.grunt", name: "Grunt" }],
  ["spy", { tokenUuid: "Scene.s.Token.spy", actorUuid: "Actor.spy", name: "Spy" }],
]);
const anatomy = { head: { type: "head" as const, label: "Head", placement: "none" as const, order: 0, hit: { from: 1, to: 50 } }, torso: { type: "torso" as const, label: "Torso", placement: "none" as const, order: 0, hit: { from: 51, to: 100 } } };
const test = (index: number, target: string): PlannedAttack => ({ index, group: 0, target: { id: target, name: "Grunt", img: null }, distance: 10, manualDistance: false, calledLocation: null, anatomy, math: math(90), rounds: [round(index + 1)] });
const needles = { needle: 5, spike: false, arrow: false, impaled: false };
const input = (execution: string) => ({
  execution,
  order: 7,
  kind: "attack" as const,
  source: { actorUuid: "Actor.elite", itemUuid: "Actor.elite.Item.needler", actionId: "fire", itemName: "Type-33 Needler", actionName: "Fire", actionType: "rangedAttack" },
  shooter: { tokenUuid: "Scene.s.Token.elite", actorUuid: "Actor.elite", name: "Elite" },
  refs,
  pending: [] as PendingDelivery[],
  responses: {
    evasion: { state: "default" as const, characteristics: ["agi" as const], bonus: "" },
    named: [{ id: "courage", name: "Courage", resolution: "resistance" as const, options: [{ id: "tou", basis: { type: "characteristic" as const, characteristic: "tou" as const }, bonus: "20", critical: { success: 5, failure: 96 } }] }],
  },
});
// A Needle round's Effect, waiting on its hit: the target receives it for
// one Turn anchored on the user.
const pendingNeedle: PendingDelivery = {
  reason: "hit",
  delivery: { id: "d1", effect: { uuid: "Item.bleed", name: "Bleeding", img: "icons/bleed.svg" }, recipient: "target", trigger: "hit", responseId: null, duration: { choice: "turn", amount: "1", expiration: "endOfTurn", anchor: "user" }, origin: "round", source: "Needle", round: 2 },
};

async function volley() {
  // 21 → "12" Head on Grunt 1; 48 → "84" Torso on Grunt 2.
  return executeAttacks([test(0, "t1"), test(1, "t2")], { critical: DEFAULT_CRITICAL, characteristicModifier: 4, rollOnMiss: true, earlyHalves: 0, drop: null }, scripted([21, 48]));
}

describe("an Attack's resolution snapshot", () => {
  it("keeps a harmless hit as 0 only where something waits on the hit itself", async () => {
    const none = { ...test(0, "t1"), rounds: [{ ...round(1), damage: null }] };
    const fired = await executeAttacks([none], { critical: DEFAULT_CRITICAL, characteristicModifier: 4, rollOnMiss: true, earlyHalves: 0, drop: null }, { d100: async () => 21, damage: async () => { throw new Error("rolled damage"); } });
    const kept = (patch: Partial<Parameters<typeof attackResolution>[0]>, embedding: typeof needles | null = null) =>
      attackResolution({ ...input("exec0"), ...patch }, fired, () => ({ key: null, embedding }), null, () => null).tests[0]!.hits[0]!.damage;
    const zero = { total: 0, dice: [], base: 0, pierce: 0, types: [], specialDamage: 0 };
    const response: PendingDelivery = { ...pendingNeedle, reason: "response" };
    expect([kept({ harmless: true }), kept({ harmless: true, pending: [response] }), kept({ pending: [pendingNeedle] })]).toEqual([null, null, null]);
    expect([kept({ harmless: true, pending: [pendingNeedle] }), kept({ harmless: true }, needles)]).toEqual([zero, zero]);
  });

  it("keeps every Test, hit, round, location and recipient by token, so same-named tokens stay apart", async () => {
    const rules = [{ id: "needle", value: 5 }, { id: "penetrating", value: null }];
    const snapshot = attackResolution({ ...input("exec1"), opposition: { critical: { success: 3, failure: 98 }, characteristicModifier: 4 } }, await volley(), (_t, _h) => ({ key: "needleRound", embedding: needles, rules }), null, () => "race1");
    expect(snapshot.recipients.map((r) => [r.tokenUuid, r.name])).toEqual([["Scene.s.Token.t1", "Grunt"], ["Scene.s.Token.t2", "Grunt"]]);
    expect(snapshot.tests.map((t) => [t.test, t.target, t.location])).toEqual([
      [1, "Scene.s.Token.t1", { kind: "resolved", key: "head", label: "Head", anatomy: "race1" }],
      [2, "Scene.s.Token.t2", { kind: "resolved", key: "torso", label: "Torso", anatomy: "race1" }],
    ]);
    expect(snapshot.tests[1]!.hits[0]).toEqual({ hit: 1, round: { position: 2, name: "Needle", key: "needleRound", standard: true }, damage: { total: 14, dice: [5, 5], base: 4, pierce: 2, types: [], specialDamage: 0 }, embedding: needles, die: "d10", rules, kinetic: null });
    // 19.7: what re-judges the roll and opposes it, frozen with the card.
    expect(snapshot.tests[1]).toMatchObject({ ordinary: 90, called: false, automatic: false, digits: "84" });
    expect(snapshot.opposition).toEqual({ critical: { success: 3, failure: 98 }, characteristicModifier: 4 });
    expect(snapshot.responses.named.map((r) => r.id)).toEqual(["courage"]);
    // What the use chose for itself is kept; nothing chosen reads as none.
    expect(snapshot.use).toEqual({ damageType: null, rules: [] });
    const chosen = { damageType: "slashing", rules: [{ id: "nonlethal", change: "enable" as const }] };
    expect(attackResolution({ ...input("exec1b"), use: chosen }, await volley(), () => ({ key: null, embedding: null }), null, () => null).use).toEqual(chosen);
    // It survives the trip through a message flag.
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
    // The Conditionals applied, by row, source name and value; none reads
    // as an older card does.
    const conditionals = [{ key: "eye:a", itemId: "eye", label: "Eagle Eye", value: 10 }];
    expect(attackResolution({ ...input("exec1d"), conditionals }, await volley(), () => ({ key: null, embedding: null }), null, () => null).conditionals).toEqual(conditionals);
    expect(otherResolution({ ...input("exec1e"), kind: "other", conditionals }, null, []).conditionals).toEqual(conditionals);
    expect(attackResolution({ ...input("exec1f"), conditionals: [] }, await volley(), () => ({ key: null, embedding: null }), null, () => null)).not.toHaveProperty("conditionals");
  });

  it("records each round's authored Abbreviation as fired, and nothing for a round without one", async () => {
    const snapshot = attackResolution(input("exec1"), await volley(), (t) => ({ key: "k", embedding: null, ...(t === 0 ? { abbreviation: "AP" } : {}) }), null, () => null);
    expect(snapshot.tests.map((t) => t.hits[0]!.round.abbreviation)).toEqual(["AP", undefined]);
    expect("abbreviation" in snapshot.tests[1]!.hits[0]!.round).toBe(false);
  });

  it("records which children's rounds had an area, and a Called Shot's choice apart from where it fell", async () => {
    const called = { ...test(0, "t1"), calledLocation: "Head", calledKey: "head" } as PlannedAttack;
    const execution = await executeAttacks([called], { critical: DEFAULT_CRITICAL, characteristicModifier: 4, rollOnMiss: true, earlyHalves: 0, drop: null }, scripted([21]));
    const snapshot = attackResolution(input("exec1c"), execution, (_t, h) => ({ key: null, embedding: null, area: h === 0 }), null, () => "race1");
    expect(snapshot.tests[0]!.hits.map((h) => h.area)).toEqual([true]);
    // The label is what a re-judged called success reads on the recipient.
    expect(snapshot.tests[0]!.calledAt).toMatchObject({ label: "Head" });
    // A withheld target keeps none of it.
    expect(audienceResolution(snapshot, new Set(["Scene.s.Token.t1"])).tests[0]!.calledAt).toBeNull();
  });

  it("leaves a hidden token out of the public copy, everywhere, and keeps the whole for the GMs", async () => {
    const landing = { test: 1, hit: 1, succeeded: true, area: { kind: "radii", blast: 6, kill: 2, sector: null }, damage: 14, aim: { x: 1, y: 1 }, final: { x: 1, y: 1 }, scatter: null, moved: false, limit: null, limited: null } as unknown as Landing;
    const area: FinalArea = { landing, placement: { origin: { x: 1, y: 1 }, direction: 0 }, recipients: [{ id: "t1", zone: "kill", distance: 0, amount: 28 }, { id: "spy", zone: "blast", distance: 3, amount: 14 }] };
    const full = attackResolution(input("exec2"), await volley(), () => ({ key: null, embedding: null }), [area], () => null, () => ["region1"]);
    expect(full.areas[0]!.recipients.map((r) => r.target)).toEqual(["Scene.s.Token.t1", "Scene.s.Token.spy"]);
    expect(full.areas[0]!.regions).toEqual(["region1"]);
    const safe = audienceResolution(full, new Set(["Scene.s.Token.spy"]));
    expect(JSON.stringify(safe)).not.toContain("spy");
    expect(safe.areas[0]!.recipients.map((r) => r.target)).toEqual(["Scene.s.Token.t1"]);
    expect(audienceResolution(full, new Set())).toBe(full);
    // A hidden target's Test keeps its roll, but not where the hit fell on
    // it: no location key, label or anatomy Item.
    const withLocation = attackResolution(input("exec2b"), await volley(), () => ({ key: null, embedding: null }), null, () => "spyRace");
    const hiddenTarget = audienceResolution(withLocation, new Set(["Scene.s.Token.t1"]));
    expect(hiddenTarget.tests.map((t) => [t.roll, t.target, t.location])).toEqual([
      [21, null, null],
      [48, "Scene.s.Token.t2", { kind: "resolved", key: "torso", label: "Torso", anatomy: "spyRace" }],
    ]);
    expect(JSON.stringify(hiddenTarget.tests[0])).not.toMatch(/head|Head|spyRace|t1/);
  });

  it("marks a Test fired at nobody as open, never one whose target is only withheld, and aims just those at whoever is chosen", async () => {
    const nobody = { ...test(1, "t2"), target: null } as PlannedAttack;
    const execution = await executeAttacks([test(0, "t1"), nobody], { critical: DEFAULT_CRITICAL, characteristicModifier: 4, rollOnMiss: true, earlyHalves: 0, drop: null }, scripted([21, 48]));
    const snapshot = attackResolution(input("exec2b"), execution, () => ({ key: null, embedding: null }), null, () => null);
    expect(snapshot.tests.map((t) => [t.target, t.open])).toEqual([["Scene.s.Token.t1", undefined], [null, true]]);
    const shown = audienceResolution(snapshot, new Set(["Scene.s.Token.t1"]));
    expect([shown.tests.map((t) => t.target), openTests(shown).map((t) => t.test)]).toEqual([[null, null], [2]]);
    // An assigned Character has no token: its Actor stands for it.
    const chosen = { tokenUuid: "", actorUuid: "Actor.vale", name: "Vale" };
    const bound = boundTo(snapshot, chosen);
    // The Test aimed at Grunt stays Grunt's to answer.
    expect(bound.tests.map((t) => [t.test, t.target])).toEqual([[2, "Actor.vale"]]);
    expect(bound.recipients.map((r) => r.name)).toEqual(["Grunt", "Vale"]);
    expect([bound.tests[0]!.roll, bound.tests[0]!.hits]).toEqual([snapshot.tests[1]!.roll, snapshot.tests[1]!.hits]);
    expect(boundTo(snapshot, refs.get("t1")!).recipients).toHaveLength(1);
    expect(snapshot.tests[1]!.target).toBeNull();
    // Every hit decided by a placed area: its own recipients answer, not
    // whoever clicks; one never placed is still resolved from the card.
    const area = { test: 2, hit: 1, part: 1, recipients: [] } as unknown as (typeof snapshot.areas)[number];
    expect([openTests({ ...snapshot, areas: [area] }), openTests({ ...snapshot, kind: "other" })]).toEqual([[], []]);
    expect(boundTo({ ...snapshot, areas: [area] }, chosen).tests).toEqual([]);
    // A detonation is this row's only from this execution's open Tests.
    const from = (executionId: string, testIndex: number) => openSupercombine(snapshot, { e: { trigger: { executionId, testIndex } } } as unknown as Parameters<typeof openSupercombine>[1]);
    expect([from("exec2b", 2), from("exec2b", 1), from("other", 2)]).toEqual([true, false, false]);
    // One Actor's linked tokens under two names, in either Scene order: the
    // one struck or none, never whichever is left, whatever its results say.
    const ridge = { uuid: "Scene.a.Token.1", name: "Ridge" };
    const shade = { uuid: "Scene.b.Token.2", name: "Shade" };
    const event = (tokenUuid?: string | null, testIndex = 2) => ({ trigger: { executionId: "exec2b", testIndex }, struck: tokenUuid, results: [{ tokenUuid: shade.uuid }] });
    const struck = (placed: (typeof ridge)[], ...events: ReturnType<typeof event>[]) => struckToken(snapshot, { ...events } as unknown as Parameters<typeof struckToken>[1], placed)?.name ?? null;
    for (const placed of [[ridge, shade], [shade, ridge]])
      expect([struck(placed, event(ridge.uuid)), struck(placed, event(shade.uuid)), struck(placed, event(ridge.uuid), event(shade.uuid)), struck(placed, event(ridge.uuid, 1))]).toEqual(["Ridge", "Shade", null, null]);
    expect([struck([shade], event(ridge.uuid)), struck([shade], event(null)), struck([shade], event()), struck([], event(ridge.uuid))]).toEqual([null, null, null, null]);
  });

  it("projects a confirmed Supercombine onto the exact Test and hit, its damage separate, from the snapshot alone", async () => {
    const snapshot = attackResolution(input("exec3"), await volley(), () => ({ key: "needleRound", embedding: needles }), null, () => "race1");
    // The source is deleted: everything comes from the card's snapshot.
    const card = JSON.parse(JSON.stringify(snapshot)) as typeof snapshot;
    // Grunt 2 already carries four Needles from this Needler.
    const four = [1, 2, 3, 4].map((n) => hitConsequence({ ...card, execution: `old${n}` }, { test: 2, hit: 1, recipient: "Scene.s.Token.t2", status: "confirmed", hitConfirmed: true, shieldIntercepted: false, woundDamage: null, messageId: null })!);
    let state = appliedEmbedded(emptyEmbedded(), ingestConsequences(emptyEmbedded(), four));
    const fifth = hitConsequence(card, { test: 2, hit: 1, recipient: "Scene.s.Token.t2", status: "confirmed", hitConfirmed: true, shieldIntercepted: false, woundDamage: null, messageId: "msg1" })!;
    expect(fifth).toMatchObject({ provenance: { executionId: "exec3", testIndex: 2, hitIndex: 1, roundId: "needleRound", messageId: "msg1" }, location: { sourceItemId: "race1", locationId: "torso", label: "Torso" }, source: { label: "Type-33 Needler" }, shooter: { label: "Elite" } });
    state = appliedEmbedded(state, ingestConsequences(state, [fifth]));
    expect(supercombineProjection(card, "Scene.s.Token.t2", state.events)).toEqual([
      expect.objectContaining({ executionId: "exec3", testIndex: 2, hitIndex: 1, formula: "5d10", blast: 1, ignoresArmor: true, consumed: 5, hitDamage: 14, round: "Needle", recipient: expect.objectContaining({ tokenUuid: "Scene.s.Token.t2" }) }),
    ]);
    // A recipient the snapshot never named, or a hit it never had, projects nothing.
    expect(hitConsequence(card, { test: 2, hit: 1, recipient: "Scene.s.Token.other", status: "confirmed", hitConfirmed: true, shieldIntercepted: false, woundDamage: null, messageId: null })).toBeNull();
    expect(hitConsequence(card, { test: 2, hit: 9, recipient: "Scene.s.Token.t2", status: "confirmed", hitConfirmed: true, shieldIntercepted: false, woundDamage: null, messageId: null })).toBeNull();
  });

  it("ingests a hit only for that Test's own recipients, and keeps a Called Shot's location on its anatomy", async () => {
    // Test 1 is a Called Shot to Grunt 1's Head; Test 2 hits Grunt 2. Test
    // 1's area also catches the Spy beside Grunt 1.
    const called: PlannedAttack = { ...test(0, "t1"), calledLocation: "Head", math: { ...math(90), calledPenalty: -20, target: 70 } };
    const execution = await executeAttacks([called, test(1, "t2")], { critical: DEFAULT_CRITICAL, characteristicModifier: 4, rollOnMiss: true, earlyHalves: 0, drop: null }, scripted([21, 48]));
    const landing = { test: 1, hit: 1, succeeded: true, area: { kind: "radii", blast: 6, kill: 2, sector: null }, damage: 14, aim: { x: 1, y: 1 }, final: { x: 1, y: 1 }, facing: 0, scatter: null, moved: false, limit: null, limited: null } as unknown as Landing;
    const area: FinalArea = { landing, placement: { origin: { x: 1, y: 1 }, direction: 0 }, recipients: [{ id: "t1", zone: "kill", distance: 0, amount: 28 }, { id: "spy", zone: "blast", distance: 3, amount: 14 }] };
    const snapshot = attackResolution(input("exec5"), execution, () => ({ key: "needleRound", embedding: needles }), [area], () => "race1");
    expect(snapshot.tests[0]!.location).toEqual({ kind: "called", label: "Head", key: "head", anatomy: "race1" });
    const confirm = (t: number, recipient: string) => hitConsequence(snapshot, { test: t, hit: 1, recipient, status: "confirmed", hitConfirmed: true, shieldIntercepted: false, woundDamage: null, messageId: null });
    // Grunt 2 is in the execution, but Test 1 never reached it.
    expect(confirm(1, "Scene.s.Token.t2")).toBeNull();
    expect(confirm(1, "Scene.s.Token.t1")?.location).toEqual({ sourceItemId: "race1", locationId: "head", label: "Head" });
    expect(confirm(2, "Scene.s.Token.t2")?.location).toEqual({ sourceItemId: "race1", locationId: "torso", label: "Torso" });
    // The Spy was caught by Test 1's area (no location of its own), not Test 2's.
    expect([confirm(1, "Scene.s.Token.spy")?.location, confirm(2, "Scene.s.Token.spy")]).toEqual([null, null]);
  });

  it("keeps each response's authored Tests and each pending delivery's instructions, after the source is gone", async () => {
    const snapshot = attackResolution({ ...input("exec6"), pending: [pendingNeedle] }, await volley(), () => ({ key: null, embedding: null }), null, () => null);
    // Through a message flag: nothing is read from the (deleted) Action.
    const card = JSON.parse(JSON.stringify(snapshot)) as typeof snapshot;
    expect(card.responses.named[0]).toEqual({ id: "courage", name: "Courage", resolution: "resistance", options: [{ id: "tou", basis: { type: "characteristic", characteristic: "tou" }, bonus: "20", critical: { success: 5, failure: 96 } }] });
    expect(card.pending).toEqual([
      { deliveryId: "d1", effect: { uuid: "Item.bleed", name: "Bleeding" }, reason: "hit", trigger: "hit", round: 2, responseId: null, recipient: "target", duration: { choice: "turn", amount: "1", expiration: "endOfTurn", anchor: "user" }, origin: "round", source: "Needle" },
    ]);
  });

  it("finds a recorded recipient by its own token on its own Scene, and says when it is gone", () => {
    // Two Scenes each hold a token "t1"; the use recorded Scene a's.
    const ref: RecipientRef = { tokenUuid: "Scene.a.Token.t1", actorUuid: "Scene.a.Token.t1.Actor.grunt", name: "Grunt" };
    const synthetic = { uuid: "Scene.a.Token.t1.Actor.grunt", name: "Grunt" };
    const tokens: Record<string, { name: string; actor: { uuid: string; name: string } | null }> = {
      "Scene.a.Token.t1": { name: "Grunt A", actor: synthetic },
      "Scene.b.Token.t1": { name: "Bystander", actor: { uuid: "Scene.b.Token.t1.Actor.civ", name: "Civilian" } },
    };
    const lookup = (uuid: string) => tokens[uuid] ?? null;
    expect(recordedRecipient(ref, lookup)).toEqual({ actor: synthetic, name: "Grunt A" });
    // Its Actor replaced, or its token deleted: gone, never the other Scene's t1.
    expect(recordedRecipient(ref, (uuid) => (uuid === ref.tokenUuid ? { name: "Grunt A", actor: { uuid: "Actor.other" } } : lookup(uuid)))).toBe("gone");
    expect(recordedRecipient(ref, (uuid) => (uuid === ref.tokenUuid ? null : lookup(uuid)))).toBe("gone");
    expect(recordedRecipient(undefined, lookup)).toBe("gone");
  });

  it("gives a Healing or Other use its execution id and recipients too", () => {
    const snapshot = otherResolution({ ...input("exec4"), kind: "other" }, { outcome: "success", critical: false, degrees: 2, roll: 30, tn: 55 }, ["t1", "t2"]);
    expect([snapshot.execution, snapshot.recipients.map((r) => r.tokenUuid), snapshot.tests[0]!.target]).toEqual(["exec4", ["Scene.s.Token.t1", "Scene.s.Token.t2"], null]);
    // A use kept before its payload was: absent, never a guessed one.
    expect("payload" in snapshot || "self" in snapshot || "opposition" in snapshot).toBe(false);
  });

  it("keeps whether anyone was targeted when its audience may see none of them, and never who", () => {
    const hidden = new Set(["Scene.s.Token.spy"]);
    const of = (targets: string[]) => otherResolution({ ...input("exec8"), kind: "other" }, { outcome: "success", critical: false, degrees: 2, roll: 30, tn: 55 }, targets);
    const alone = audienceResolution(of(["spy"]), hidden);
    expect([alone.recipients, alone.tests[0]!.target, openToAnyone(alone)]).toEqual([[], null, false]);
    expect(JSON.stringify(alone)).not.toContain("spy");
    // Nobody targeted is open to whoever answers, whatever is hidden; one
    // still listed isn't. A card from before this was kept goes by its list.
    expect([of([]), audienceResolution(of([]), hidden), audienceResolution(of(["t1", "spy"]), hidden)].map(openToAnyone)).toEqual([true, true, false]);
    const older = of([]);
    delete older.targeted;
    expect(openToAnyone(older)).toBe(true);
  });

  it("freezes a Healing or Other use's payload, Self and Test bands, whole for every audience, telling none from withheld from a rolled zero", () => {
    const kit = { count: 1, die: "d10" as const, base: 2, pierce: 0, specialDamage: 0, types: [] };
    const roll = (dice: number[], base: number) => ({ dice, base, total: dice.reduce((a, b) => a + b, base), pierce: 0 }) as unknown as DamageResult;
    const payloads = [
      resolvedPayload(null, null, "healing", null),
      resolvedPayload(kit, null, "healing", null),
      resolvedPayload({ ...kit, count: 0, base: 0 }, roll([], 0), "healing", "1D10 + 2"),
      resolvedPayload(kit, roll([10], 2), "healing", null),
    ];
    expect(payloads).toEqual([
      null,
      { state: "withheld", kind: "healing" },
      { state: "rolled", kind: "healing", formula: "0", original: "1D10 + 2", total: 0, dice: [], die: "d10", base: 0, pierce: 0, types: [], specialDamage: 0 },
      { state: "rolled", kind: "healing", formula: "1D10 + 2", original: null, total: 12, dice: [10], die: "d10", base: 2, pierce: 0, types: [], specialDamage: 0 },
    ]);
    // Damage keeps its Action's Special Rules as they were, copied.
    const rule = { id: "kinetic", value: 2 };
    const ruled = resolvedPayload(kit, roll([10], 2), "damage", null, [rule]);
    rule.value = 9;
    expect(ruled).toMatchObject({ kind: "damage", rules: [{ id: "kinetic", value: 2 }] });
    const opposition = { critical: { success: 5, failure: 96 }, characteristicModifier: 5 };
    for (const payload of [...payloads, ruled]) {
      const snapshot = otherResolution({ ...input("exec7"), kind: "other", payload, self: true, opposition, testLabel: "Medicine (INT)" }, null, ["t1", "spy"]);
      expect(snapshot).toMatchObject({ payload, self: true, opposition, testLabel: "Medicine (INT)" });
      const posted = JSON.parse(JSON.stringify(audienceResolution(snapshot, new Set(["Scene.s.Token.spy"])))) as typeof snapshot;
      expect(posted).toMatchObject({ payload, self: true, opposition, recipients: [{ tokenUuid: "Scene.s.Token.t1" }] });
      expect(JSON.stringify(posted)).not.toContain("spy");
    }
  });
});
