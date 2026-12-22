import { describe, expect, it } from "vitest";
import { namedCardView, namedFormView, untriggeredLines } from "../chat/named-response-view.js";
import { confirmedDeliveries } from "./deliveries.js";
import { type NamedAttempt, damageAfter, initiatorSide, namedEvent, namedMethods, namedSnapshot, namedTarget, rollNamed } from "./named-response.js";
import { type ResolutionSnapshot, pendingSources } from "./resolution.js";
import { scriptedDice } from "./response-test-fixtures.js";
import type { ResponseMethod } from "./responses.js";

const option = { id: "crg", basis: { type: "characteristic" as const, characteristic: "crg" as const }, bonus: "", critical: { success: 1, failure: 100 } };
const responses = [
  { id: "courage", name: "Courage", resolution: "opposed" as const, options: [option] },
  { id: "endure", name: "Endure", resolution: "resistance" as const, options: [option] },
  { id: "empty", name: "No Options", resolution: "resistance" as const, options: [] },
];
const pending = (id: string, trigger: string, responseId: string) => ({ deliveryId: id, effect: { uuid: `Item.${id}`, name: "Poisoned" }, reason: "response" as const, trigger, round: null, responseId, recipient: "target" as const, duration: {} as never, origin: "action" as const, source: "Dread" });

function snapshot(test: { roll: number; tn: number; critical?: boolean } | null, modifier: number | null = 4): ResolutionSnapshot {
  const success = test !== null && test.roll <= test.tn;
  return {
    version: 2,
    execution: "exec",
    order: 1,
    kind: "other",
    source: { actorUuid: "Actor.hayes", itemUuid: "Actor.hayes.Item.dread", actionId: "dread", itemName: "Dread", actionName: "Dread Voice", actionType: "other" },
    shooter: { tokenUuid: "", actorUuid: "Actor.hayes", name: "Corporal Hayes" },
    recipients: [{ tokenUuid: "T.sable", actorUuid: "Actor.sable", name: "Sable-127" }, { tokenUuid: "T.spy", actorUuid: "Actor.spy", name: "Spy" }],
    tests: test ? [{ test: 1, outcome: success ? "success" : "failure", critical: !!test.critical, hit: success, degrees: Math.floor(Math.abs(test.tn - test.roll) / 10), roll: test.roll, tn: test.tn, target: "T.spy", location: null, hits: [] }] : [],
    areas: [],
    pending: [pending("won", "responseSuccess", "courage"), pending("lost", "responseFailure", "courage"), pending("endured", "responseFailure", "endure")],
    responses: { evasion: { state: "none" } as never, named: responses },
    use: { damageType: null, rules: [] },
    ...(test ? { opposition: { critical: { success: 1, failure: 100 }, characteristicModifier: modifier } } : {}),
    payload: { state: "rolled", kind: "damage", formula: "2D10", original: null, total: 17, dice: [9, 8], die: "d10", base: 0, pierce: 3, types: [], specialDamage: 0 },
    self: false,
  };
}

const courage = (modifier: number | null, resolution: "opposed" | "resistance" = "opposed"): ResponseMethod => ({ id: "named:courage", kind: "named", responseId: "courage", resolution, label: "Courage", value: 60, contributions: [{ label: "CRG", value: 60 }], characteristicModifier: modifier, critical: { success: 1, failure: 100 } });
const respond = (test: Parameters<typeof snapshot>[0], roll: number, options: { mine?: number | null; theirs?: number | null; tn?: number; d10?: number[]; resolution?: "opposed" | "resistance"; name?: string } = {}) =>
  rollNamed(snapshot(test, options.theirs ?? 4), courage(options.mine ?? 5, options.resolution), { name: options.name ?? "Sable-127", test: "Courage", tn: options.tn ?? 60, contributions: [{ label: "CRG", value: options.tn ?? 60 }] }, scriptedDice([roll], [...(options.d10 ?? [])]));
const text = { localize: (key: string) => key.split(".").at(-1)!, format: (key: string, data: Record<string, unknown> = {}) => `${key.split(".").at(-1)}:${Object.values(data).join(" ")}`, number: String };
const card = (attempt: NamedAttempt, test: Parameters<typeof snapshot>[0] = { roll: 41, tn: 70 }) => namedCardView({ attempt, snapshot: snapshot(test) }, null, [], text);

describe("the responses a non-Attack card allows", () => {
  it("offers each authored one with a Test in order, an Opposed one only against an initiating Test, and nothing inherited", () => {
    expect(namedMethods(snapshot({ roll: 41, tn: 70 })).map((m) => m.name)).toEqual(["Courage", "Endure"]);
    expect(namedMethods(snapshot(null)).map((m) => m.name)).toEqual(["Endure"]);
    expect([initiatorSide(snapshot(null)), initiatorSide(snapshot({ roll: 41, tn: 70 }))]).toEqual([null, { name: "Corporal Hayes", tn: 70, roll: 41, success: true, critical: false, degrees: 2, margin: 29, modifier: 4 }]);
  });

  it("adds the Situational Modifier once, and leaves an unresolved Test without a target number", () => {
    expect(namedTarget(courage(5), -10, "Situational")).toEqual({ tn: 50, contributions: [{ label: "CRG", value: 60 }, { label: "Situational", value: -10 }] });
    expect(namedTarget({ value: null, contributions: [] }, 10, "Situational").tn).toBeNull();
    // A chosen Conditional is its own line, kept with its row.
    const nerve = { label: "Iron Nerve", value: 10, key: "nerve:a", itemId: "nerve" };
    expect(namedTarget({ ...courage(5), conditionals: [nerve] }, -10, "Situational")).toEqual({ tn: 60, contributions: [{ label: "CRG", value: 60 }, { label: "Situational", value: -10 }, nerve] });
  });
});

describe("judging an Opposed response", () => {
  it("compares whole Degrees, never margins, then the Characteristic modifiers", async () => {
    // 29 and 21 over their Tests: 2 DoS each.
    const tied = await respond({ roll: 41, tn: 70 }, 39);
    expect([tied.initiator!.degrees, tied.responder.degrees, tied.initiator!.margin, tied.responder.margin]).toEqual([2, 2, 29, 21]);
    expect([tied.outcome, tied.reason]).toEqual(["won", "modifier"]);
    expect((await respond({ roll: 41, tn: 70 }, 39, { mine: 3 })).outcome).toBe("lost");
    expect(await respond({ roll: 41, tn: 70 }, 25)).toMatchObject({ outcome: "won", reason: "degrees" });
    expect(await respond({ roll: 41, tn: 70 }, 55)).toMatchObject({ outcome: "lost", reason: "degrees" });
    expect(card(tied)).toMatchObject({ columns: { modifier: "modifier" }, rows: [{ name: "Corporal Hayes", modifier: "4", decisive: null }, { name: "Sable-127", modifier: "5", decisive: "modifier" }], rolloff: null, result: "won:Sable-127" });
  });

  it("rolls D10s off until they differ, and marks only the die that decided", async () => {
    const attempt = await respond({ roll: 41, tn: 70 }, 39, { mine: 4, d10: [6, 6, 4, 8] });
    expect(attempt).toMatchObject({ outcome: "won", reason: "rolloff", rolloff: [{ initiator: 6, responder: 6 }, { initiator: 4, responder: 8 }] });
    const view = card(attempt);
    expect(view.rows.map((r) => r.decisive)).toEqual([null, null]);
    expect(view.rolloff!.rounds.map((r) => r.dice.map((d) => d.decisive))).toEqual([[false, false], [false, true]]);
  });

  it("never lets a failed Test win by failing less, and names no winner when both fail", async () => {
    const both = await respond({ roll: 95, tn: 50 }, 61);
    expect([both.outcome, both.responder.degrees, both.initiator!.degrees]).toEqual(["neither", 0, 4]);
    expect(card(both, { roll: 95, tn: 50 })).toMatchObject({ result: "neither:Sable-127", rows: [{ outcome: "failure", decisive: null }, { outcome: "failure", decisive: null }] });
    expect(await respond({ roll: 41, tn: 70 }, 61)).toMatchObject({ outcome: "lost", reason: "failed" });
    expect(await respond({ roll: 95, tn: 50 }, 60)).toMatchObject({ outcome: "won", reason: "miss" });
  });

  it("keeps critical precedence over any Degrees, either way", async () => {
    expect(await respond({ roll: 1, tn: 70, critical: true }, 5)).toMatchObject({ outcome: "lost", reason: "criticalHit" });
    const critical = await respond({ roll: 5, tn: 90 }, 1, { tn: 30 });
    expect(critical).toMatchObject({ outcome: "won", reason: "critical" });
    expect(card(critical).rows.map((r) => r.decisive)).toEqual([null, "roll"]);
  });

  it("tells two sides with one name apart", async () => {
    const view = card(await respond({ roll: 41, tn: 70 }, 39, { name: "Corporal Hayes" }));
    expect(view.rows.map((r) => r.name)).toEqual(["initiating:Corporal Hayes", "responding:Corporal Hayes"]);
  });
});

describe("a Resistance response", () => {
  it("stands alone, needs no initiating Test, and leaves damage as it was", async () => {
    const passed = await respond(null, 40, { resolution: "resistance" });
    const failed = await respond(null, 80, { resolution: "resistance" });
    expect([passed.outcome, failed.outcome, passed.initiator]).toEqual(["resisted", "unresisted", null]);
    expect(card(passed, null).rows).toHaveLength(1);
    const won = await respond({ roll: 41, tn: 70 }, 25);
    const lost = await respond({ roll: 41, tn: 70 }, 55);
    expect([passed, failed, won, lost].map(damageAfter)).toEqual([true, true, false, true]);
  });
});

describe("what a response leaves behind", () => {
  it("delivers only its own response's Effects, to its responder, once per attempt", async () => {
    const source = snapshot({ roll: 41, tn: 70 });
    const events = [await respond({ roll: 41, tn: 70 }, 25), await respond({ roll: 41, tn: 70 }, 99)].map((a) => namedEvent(a, { tokenUuid: "", actorUuid: "Actor.sable", name: "Sable-127" }, "card"));
    expect(events.map((e) => confirmedDeliveries(pendingSources(source), e).map((a) => [a.delivery.id, a.recipient, a.event]))).toEqual([
      [["won", "Actor.sable", "response:courage:card"]],
      [["lost", "Actor.sable", "response:courage:card"]],
    ]);
    // What the other result would have done is said, not applied.
    expect(untriggeredLines(source, await respond({ roll: 41, tn: 70 }, 25), text)).toEqual([{ name: "Poisoned", detail: "responseFailure", state: "notApplied", stateLabel: "notApplied" }]);
  });

  it("keeps enough to apply its damage alone, naming nobody else", () => {
    const kept = namedSnapshot(snapshot({ roll: 41, tn: 70 }), { tokenUuid: "T.sable", actorUuid: "Actor.sable", name: "Sable-127" });
    expect(kept).toMatchObject({ payload: { total: 17 }, pending: [{}, {}, {}], recipients: [{ name: "Sable-127" }] });
    expect(JSON.stringify(kept)).not.toMatch(/spy/i);
  });
});

describe("the response form", () => {
  const sable = { key: "T.sable", ref: { tokenUuid: "T.sable", actorUuid: "Actor.sable", name: "Sable-127" } };
  const other = { key: "T.vale", ref: { tokenUuid: "T.vale", actorUuid: "Actor.vale", name: "Vale" } };
  const one = (value: string) => ({ value, label: value, selected: true });
  const test = { tn: 60, tip: "tip", using: [one("a")], characteristics: [one("crg"), { ...one("int"), selected: false }], educations: [], notes: [] };
  const form = (patch: object = {}) => {
    const source = { ...snapshot({ roll: 41, tn: 70 }), testLabel: "Spellcasting (INT)" };
    return namedFormView({ snapshot: source, response: { id: "courage", name: "Courage", resolution: "opposed" }, candidates: [sable], chosen: "T.sable", test, situational: 0, modes: [], initiator: initiatorSide(source), rolled: false, busy: false, ...patch }, text);
  };

  it("shows the saved result, the damage and this response's Effects, and a choice only where there is one", () => {
    expect(form()).toMatchObject({
      subtitle: "Dread Voice · Corporal Hayes",
      hint: "Spellcasting (INT) · 41 / 70 · dos:2 · damage:17 · onSuccess:Poisoned · onFailure:Poisoned",
      using: null,
      characteristics: [{}, {}],
      educations: null,
      tn: { value: "60" },
      problem: null,
      canRoll: true,
    });
  });

  it("never assumes one of several responders, and explains a Test that can't be made", () => {
    expect(form({ candidates: [sable, other], chosen: null, test: null })).toMatchObject({ responders: [{ value: "", selected: true }, { label: "Sable-127", selected: false }, { label: "Vale", selected: false }], problem: "chooseResponder", canRoll: false });
    expect(form({ test: { ...test, tn: null } })).toMatchObject({ problem: "noTest:Sable-127 Courage", canRoll: false, tn: null });
    // Rolled but not posted: only posting is left.
    expect(form({ rolled: true })).toMatchObject({ locked: true, canRoll: true, rollLabel: "post" });
  });
});
