import { beforeAll, describe, expect, it } from "vitest";
import {
  type EmbeddedConsequence,
  type EmbeddedDraft,
  type EmbeddedProvenance,
  type EmbeddedState,
  appliedEmbedded,
  draftProblems,
  embeddedField,
  embeddedKindFor,
  embeddedLanded,
  embeddedUpdate,
  emptyEmbedded,
  ingestConsequences,
  isDamageFormula,
  needleGroupKey,
  needleGroups,
  planEmbedded,
  supercombineCardRows,
} from "./embedded-objects.js";
import { FakeElementField, FakeSchemaField, fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

const LEFT_ARM = { sourceItemId: "race1", locationId: "leftArm", label: "Left Arm" };
const TORSO = { sourceItemId: "race1", locationId: "torso", label: "Torso" };
const RIGHT_LEG = { sourceItemId: "race1", locationId: "rightLeg", label: "Right Leg" };

const NEEDLER_A = { instance: "Actor.grunt.Item.needlerA", itemUuid: "Actor.grunt.Item.needlerA", label: "Type-33 Needler" };
// The same base Item on a second token of the same base Actor: a distinct
// firing instance with an identical name.
const NEEDLER_B = { instance: "Scene.s.Token.t2.Actor.grunt.Item.needlerA", itemUuid: "Scene.s.Token.t2.Actor.grunt.Item.needlerA", label: "Type-33 Needler" };
const GRUNT_A = { actorUuid: "Actor.grunt", tokenUuid: "Scene.s.Token.t1", label: "Grunt A" };
const GRUNT_B = { actorUuid: "Actor.grunt", tokenUuid: "Scene.s.Token.t2", label: "Grunt B" };

const NEEDLE5 = { needle: 5, spike: false, arrow: false, impaled: false };

function provenance(executionId: string, testIndex: number, hitIndex: number): EmbeddedProvenance {
  return { executionId, testIndex, hitIndex, roundId: null, messageId: null };
}

function needleHit(executionId: string, testIndex: number, hitIndex: number, overrides: Partial<EmbeddedConsequence> = {}): EmbeddedConsequence {
  return {
    provenance: provenance(executionId, testIndex, hitIndex),
    order: 1,
    status: "confirmed",
    hit: true,
    rules: NEEDLE5,
    quantity: 1,
    shieldIntercepted: false,
    woundDamage: null,
    damage: "",
    location: TORSO,
    source: NEEDLER_A,
    shooter: GRUNT_A,
    ...overrides,
  };
}

function apply(state: EmbeddedState, change: ReturnType<typeof ingestConsequences>): EmbeddedState {
  const objects = { ...state.objects, ...change.set };
  for (const id of change.remove) delete objects[id];
  return {
    objects,
    events: { ...state.events, ...change.events },
    ingested: [...state.ingested, ...change.ingested],
    sequence: change.sequence,
  };
}

const countOf = (state: EmbeddedState, source: { instance: string }) => needleGroups(state).find((g) => g.group === needleGroupKey(source.instance))?.count ?? 0;

// The 19.3 gate fixture: weapon A has 3 + 1 across two locations, the
// identical weapon B has 2.
function seeded(): EmbeddedState {
  const hits = [
    needleHit("e1", 0, 0, { quantity: 3, location: LEFT_ARM }),
    needleHit("e1", 1, 0, { location: TORSO }),
    needleHit("e2", 0, 0, { quantity: 2, location: RIGHT_LEG, source: NEEDLER_B, shooter: GRUNT_B, order: 2 }),
  ];
  return apply(emptyEmbedded(), ingestConsequences(emptyEmbedded(), hits));
}

const draft = (overrides: Partial<EmbeddedDraft> = {}): EmbeddedDraft => ({
  kind: "needle",
  group: null,
  weapon: "Needler",
  shooter: "",
  location: null,
  quantity: "1",
  threshold: "5",
  damage: "",
  notes: "",
  ...overrides,
});

describe("needle groups", () => {
  it("count a weapon instance across locations and keep identical weapons apart", () => {
    const groups = needleGroups(seeded());
    expect(groups.map((g) => [g.weapon, g.count, g.threshold, g.ready])).toEqual([
      ["Type-33 Needler", 4, 5, false],
      ["Type-33 Needler", 2, 5, false],
    ]);
    expect(groups[0]!.records.map((r) => r.object.location?.label)).toEqual(["Left Arm", "Torso"]);
    expect(groups[0]!.group).toBe(needleGroupKey(NEEDLER_A.instance));
    expect(groups[1]!.shooters).toEqual(["Grunt B"]);
  });
});

describe("ingestConsequences", () => {
  it("crosses once at the exact triggering hit, after a miss, and later hits still lodge", () => {
    const state = seeded();
    const change = ingestConsequences(state, [
      needleHit("e3", 2, 0, { hit: false, order: 3 }),
      needleHit("e3", 1, 1, { order: 3 }),
      needleHit("e3", 1, 0, { hit: false, order: 3 }),
      needleHit("e3", 2, 1, { order: 3, location: LEFT_ARM }),
    ]);
    // Original Test and hit order, whatever order they were given in.
    expect(change.outcomes.map((o) => [o.key, o.outcome])).toEqual([
      ["e3/1/0", "notLodged"],
      ["e3/1/1", "lodged"],
      ["e3/2/0", "notLodged"],
      ["e3/2/1", "lodged"],
    ]);
    const events = Object.values(change.events);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ dice: 5, blast: 1, ignoresArmor: true, threshold: 5, trigger: { executionId: "e3", testIndex: 1, hitIndex: 1 } });
    expect(events[0]!.consumed.reduce((sum, c) => sum + c.quantity, 0)).toBe(5);
    const after = apply(state, change);
    const groups = needleGroups(after);
    expect([countOf(after, NEEDLER_A), countOf(after, NEEDLER_B)]).toEqual([1, 2]);
    expect(groups.find((g) => g.group === needleGroupKey(NEEDLER_A.instance))!.records[0]!.object.provenance).toMatchObject({ testIndex: 2, hitIndex: 1 });
    // The card shows it beside its source hit, never the last one.
    expect(supercombineCardRows(after.events, "e3")).toEqual([expect.objectContaining({ testIndex: 1, hitIndex: 1, formula: "5d10", blast: 1, ignoresArmor: true, consumed: 5 })]);
    expect(supercombineCardRows(after.events, "other")).toEqual([]);

    // Retrying the same event changes nothing.
    const retry = ingestConsequences(after, [needleHit("e3", 1, 1, { order: 3 }), needleHit("e3", 2, 0, { hit: false, order: 3 })]);
    expect(retry.outcomes.map((o) => o.outcome)).toEqual(["duplicate", "duplicate"]);
    expect(retry.set).toEqual({});
    expect(retry.events).toEqual({});

    // Its dice are kept once (19.8): shown on the card; a second roll changes nothing.
    const eventId = Object.keys(change.events)[0]!;
    const rolled = planEmbedded(after, { kind: "detonate", eventId, dice: [3, 4, 5, 6, 7], struck: "Scene.a.Token.1" });
    expect(rolled.ok).toBe(true);
    const kept = apply(after, (rolled as { ok: true; change: ReturnType<typeof ingestConsequences> }).change);
    expect(embeddedLanded(kept, (rolled as { ok: true; change: ReturnType<typeof ingestConsequences> }).change)).toBe(true);
    expect(supercombineCardRows(kept.events, "e3")[0]!.roll).toEqual({ dice: [3, 4, 5, 6, 7], total: 25 });
    expect(kept.events[eventId]!.struck).toBe("Scene.a.Token.1");
    const again = planEmbedded(kept, { kind: "detonate", eventId, dice: [1, 1, 1, 1, 1], struck: "Scene.b.Token.2" });
    expect(again.ok && again.change.events).toEqual({});
    expect(planEmbedded(after, { kind: "detonate", eventId, dice: [3, 4], struck: null }).ok).toBe(false);
    expect(planEmbedded(after, { kind: "detonate", eventId: "missing", dice: [1], struck: null })).toEqual({ ok: false, reason: "notFound" });

    // What it caused, kept once beside the dice for the card.
    const caused = [{ name: "Grunt A", tokenUuid: null, key: "2.1", location: "Torso", severity: 6 }];
    const noted = planEmbedded(kept, { kind: "results", eventId, results: caused });
    const withResults = apply(kept, (noted as { ok: true; change: ReturnType<typeof ingestConsequences> }).change);
    expect(supercombineCardRows(withResults.events, "e3")[0]!.results).toEqual(caused);
    const later = planEmbedded(withResults, { kind: "results", eventId, results: [] });
    expect(later.ok && later.change.events).toEqual({});
    expect(embeddedUpdate(after, retry, () => null)).toBeNull();
  });

  it("carries excess forward and records every crossing of a batch", () => {
    const change = ingestConsequences(seeded(), [needleHit("e4", 0, 0, { quantity: 7 })]);
    expect(Object.values(change.events)).toHaveLength(2);
    expect(change.outcomes[0]!.events).toHaveLength(2);
    const after = apply(seeded(), change);
    // 4 + 7 = 11: two Supercombines of 5, one Needle left; B untouched.
    expect([countOf(after, NEEDLER_A), countOf(after, NEEDLER_B)]).toEqual([1, 2]);
  });

  it("keeps sources isolated: B's hits never complete A", () => {
    const change = ingestConsequences(seeded(), [needleHit("e5", 0, 0, { source: NEEDLER_B, shooter: GRUNT_B })]);
    expect(change.events).toEqual({});
    expect(needleGroups(apply(seeded(), change)).map((g) => g.count)).toEqual([4, 3]);
  });

  it("keys an area part on its own, in part order, without changing a direct hit's key", () => {
    const part = (n: number) => needleHit("e9", 1, 1, { provenance: { ...provenance("e9", 1, 1), partIndex: n } });
    const change = ingestConsequences(emptyEmbedded(), [part(2), needleHit("e9", 1, 1), part(1)]);
    expect(change.outcomes.map((o) => o.key)).toEqual(["e9/1/1", "e9/1/1/1", "e9/1/1/2"]);
  });

  it("does not lodge intercepted Needles and keeps unresolved ones pending", () => {
    const change = ingestConsequences(seeded(), [
      needleHit("e6", 0, 0, { shieldIntercepted: true }),
      needleHit("e6", 0, 1, { shieldIntercepted: null }),
      needleHit("e6", 0, 2, { status: "provisional" }),
    ]);
    expect(change.outcomes.map((o) => [o.outcome, o.reason])).toEqual([
      ["notLodged", "intercepted"],
      ["pending", "unconfirmed"],
      ["pending", "unconfirmed"],
    ]);
    // Pending hits can be confirmed later; the intercepted one is final.
    expect(change.ingested).toEqual(["e6/0/0"]);
    expect(change.set).toEqual({});
  });

  it("leaves a provisional miss free to be confirmed as a lodging hit, and keeps a confirmed miss final", () => {
    const provisional = ingestConsequences(seeded(), [needleHit("e7", 0, 0, { status: "provisional", hit: false })]);
    expect(provisional.outcomes.map((o) => [o.outcome, o.reason])).toEqual([["pending", "unconfirmed"]]);
    expect(provisional.ingested).toEqual([]);
    const pending = apply(seeded(), provisional);
    const confirmed = ingestConsequences(pending, [needleHit("e7", 0, 0)]);
    // 4 + 1: it lodges and crosses the threshold at this exact hit.
    expect(confirmed.outcomes.map((o) => [o.outcome, o.events.length])).toEqual([["lodged", 1]]);
    expect(Object.values(confirmed.events)[0]).toMatchObject({ trigger: { executionId: "e7", testIndex: 0, hitIndex: 0 } });

    // A confirmed miss is final: the same hit can't lodge on a retry.
    const missed = apply(seeded(), ingestConsequences(seeded(), [needleHit("e8", 0, 0, { hit: false })]));
    expect(missed.ingested).toContain("e8/0/0");
    expect(ingestConsequences(missed, [needleHit("e8", 0, 0)]).outcomes.map((o) => o.outcome)).toEqual(["duplicate"]);
  });

  it("lodges Spikes and Arrows only on at least 4 damage to Wounds, and tells them apart", () => {
    const base = { rules: { needle: null, spike: true, arrow: false, impaled: true }, damage: "8", shieldIntercepted: null };
    const change = ingestConsequences(emptyEmbedded(), [
      needleHit("s", 0, 0, { ...base, woundDamage: 3 }),
      needleHit("s", 0, 1, { ...base, woundDamage: 4 }),
      needleHit("s", 0, 2, { ...base, woundDamage: null }),
      needleHit("s", 0, 3, { ...base, rules: { needle: null, spike: false, arrow: true, impaled: false }, damage: "6", woundDamage: 5 }),
    ]);
    expect(change.outcomes.map((o) => [o.kind, o.outcome, o.reason])).toEqual([
      ["spike", "notLodged", "insufficientDamage"],
      ["spike", "lodged", null],
      ["spike", "pending", "unconfirmed"],
      ["arrow", "lodged", null],
    ]);
    // Spike suppresses the generic Impaled Object.
    expect(Object.values(change.set).map((o) => o.kind)).toEqual(["spike", "arrow"]);
  });

  it("chooses the kind from the rules", () => {
    expect(embeddedKindFor({ needle: 3, spike: true, arrow: true, impaled: true })).toBe("needle");
    expect(embeddedKindFor({ needle: null, spike: true, arrow: false, impaled: true })).toBe("spike");
    expect(embeddedKindFor({ needle: null, spike: false, arrow: false, impaled: true })).toBe("impaled");
    expect(embeddedKindFor({ needle: null, spike: false, arrow: false, impaled: false })).toBeNull();
  });

  it("copies the attack location when known and accepts none, keeping labels and shooter after deletion", () => {
    const change = ingestConsequences(emptyEmbedded(), [needleHit("n", 0, 0, { location: null, shooter: null })]);
    const object = Object.values(change.set)[0]!;
    expect(object.location).toBeNull();
    expect(object.shooter).toBeNull();
    const located = Object.values(ingestConsequences(emptyEmbedded(), [needleHit("n", 0, 0)]).set)[0]!;
    expect(located.location).toEqual(TORSO);
    expect(located.shooter?.label).toBe("Grunt A");
  });
});

describe("manual operations", () => {
  it("validates kind-dependent inputs", () => {
    const state = seeded();
    expect(draftProblems(state, draft({ weapon: " ", quantity: "0", threshold: "x" }))).toEqual(["weapon", "quantity", "threshold"]);
    expect(draftProblems(state, draft({ group: "missing" }))).toEqual(["group"]);
    expect(draftProblems(state, draft({ kind: "spike", damage: "-1" }))).toEqual(["damage"]);
    expect(draftProblems(state, draft({ kind: "arrow", damage: "6" }))).toEqual([]);
    expect(draftProblems(state, draft({ kind: "impaled", damage: "1D10 + 4" }))).toEqual([]);
    expect(draftProblems(state, draft({ kind: "impaled", damage: "" }))).toEqual(["damage"]);
    expect(isDamageFormula("(1d10")).toBe(false);
    expect(isDamageFormula("2d10+@str.mod")).toBe(true);
  });

  it("makes a fresh group for an unknown source and joins one only explicitly", () => {
    const state = emptyEmbedded();
    const first = planEmbedded(state, { kind: "add", id: "a1", draft: draft() });
    if (!first.ok) throw new Error("refused");
    const after = apply(state, first.change);
    const second = planEmbedded(after, { kind: "add", id: "a2", draft: draft() });
    if (!second.ok) throw new Error("refused");
    const both = apply(after, second.change);
    expect(needleGroups(both).map((g) => g.count)).toEqual([1, 1]);
    const joined = planEmbedded(both, { kind: "add", id: "a3", draft: draft({ group: needleGroups(both)[0]!.group, quantity: "4" }) });
    if (!joined.ok) throw new Error("refused");
    const grouped = needleGroups(apply(both, joined.change));
    expect(grouped.map((g) => [g.count, g.ready])).toEqual([
      [5, true],
      [1, false],
    ]);
    // Manual threshold entries never trigger an event: they stay concerns.
    expect(joined.change.events).toEqual({});
  });

  it("applies a threshold correction to the whole group, and refuses stale edits", () => {
    const state = seeded();
    const group = needleGroups(state)[0]!;
    const [first] = group.records;
    const result = planEmbedded(state, { kind: "edit", id: first!.id, expected: first!.object, draft: draft({ weapon: "Needler (A)", quantity: "3", threshold: "4", location: LEFT_ARM }) });
    if (!result.ok) throw new Error("refused");
    const after = apply(state, result.change);
    expect(needleGroups(after)[0]).toMatchObject({ weapon: "Needler (A)", threshold: 4, count: 4, ready: true });
    // The other group is untouched.
    expect(needleGroups(after)[1]).toMatchObject({ threshold: 5, count: 2 });
    const stale = planEmbedded(after, { kind: "edit", id: first!.id, expected: first!.object, draft: draft() });
    expect(stale).toEqual({ ok: false, reason: "stale" });
    const gone = planEmbedded(after, { kind: "remove", id: "nope", expected: first!.object });
    expect(gone).toEqual({ ok: false, reason: "notFound" });
  });

  it("removes one record or clears a group, checked against what was shown", () => {
    const state = seeded();
    const group = needleGroups(state)[0]!;
    const ids = group.records.map((r) => r.id);
    const cleared = planEmbedded(state, { kind: "clearGroup", group: group.group, expectedIds: ids });
    if (!cleared.ok) throw new Error("refused");
    expect(cleared.change.remove.sort()).toEqual([...ids].sort());
    expect(planEmbedded(state, { kind: "clearGroup", group: group.group, expectedIds: ids.slice(1) })).toEqual({ ok: false, reason: "stale" });
    const removed = planEmbedded(state, { kind: "remove", id: ids[0]!, expected: group.records[0]!.object });
    if (!removed.ok) throw new Error("refused");
    expect(needleGroups(apply(state, removed.change))[0]!.count).toBe(1);
  });

  it("builds the update and checks it landed", () => {
    const state = seeded();
    const change = ingestConsequences(state, [needleHit("e9", 0, 0)]);
    const update = embeddedUpdate(state, change, () => "DELETE")!;
    expect(Object.keys(update).some((key) => key.startsWith("system.embedded.events."))).toBe(true);
    expect(Object.values(update)).toContain("DELETE");
    expect(update["system.embedded.ingested"]).toEqual([...state.ingested, "e9/0/0"]);
    expect(embeddedLanded(state, change)).toBe(false);
    expect(embeddedLanded(apply(state, change), change)).toBe(true);
  });

  it("writes the whole state on an Actor that never held a record, and nothing for no change", () => {
    const empty = emptyEmbedded();
    const change = ingestConsequences(empty, [needleHit("e1", 0, 0)]);
    const update = embeddedUpdate(empty, change, () => "DELETE", true)!;
    expect(Object.keys(update)).toEqual(["system.embedded"]);
    const written = update["system.embedded"] as EmbeddedState;
    expect(written).toEqual(appliedEmbedded(empty, change));
    expect(embeddedLanded(written, change)).toBe(true);
    expect(embeddedUpdate(empty, ingestConsequences(empty, []), () => "DELETE", true)).toBeNull();
  });
});

describe("embeddedField", () => {
  beforeAll(installFakeFoundryFields);
  it("defaults to no objects, events or ingested consequences", () => {
    const field = fake<FakeSchemaField>(embeddedField());
    // Absent until first written, so an Actor without records exports as
    // it did before (the Sable-127 reference export has no such field).
    expect(field.options).toMatchObject({ required: false });
    expect(field.options.initial).toBeUndefined();
    expect(Object.keys(field.fields)).toEqual(["objects", "events", "ingested", "sequence"]);
    expect(fake<FakeElementField>(field.fields.objects).options.initial).toEqual({});
    expect(fake<FakeElementField>(field.fields.events).options.initial).toEqual({});
    expect(fake<FakeElementField>(field.fields.ingested).options.initial).toEqual([]);
    expect(field.fields.sequence!.options.initial).toBe(1);
    const object = fake<FakeSchemaField>(fake<FakeElementField>(field.fields.objects).element);
    expect(Object.keys(object.fields)).toEqual(["kind", "group", "order", "quantity", "threshold", "damage", "location", "source", "shooter", "provenance", "notes"]);
    expect(object.fields.location!.options).toMatchObject({ nullable: true, initial: null });
    expect(object.fields.threshold!.options).toMatchObject({ nullable: true, initial: null, min: 1 });
  });
});
