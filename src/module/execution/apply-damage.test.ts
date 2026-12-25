import { describe, expect, it } from "vitest";
import { responseSnapshot } from "../chat/response-card-view.js";
import { consequenceKey, emptyEmbedded, ingestConsequences, needleGroupKey } from "../embedded-objects.js";
import { adjudications, attackDamageRows, damageConsequences, damageEvents, damageWrites, initialDamageDrafts, planDamage, previewEmbedded, responseDamageRows, sameEmbedded, supercombineEvent, type DamageDraft } from "./apply-damage.js";
import { resolveSequence } from "./damage-engine.js";
import { type ResolutionSnapshot, type ResolvedArea, type ResolvedTest, boundTo } from "./resolution.js";
import { MARINE, SABLE, autoSnapshot, autoTest, method, sable as sableView, scriptedDice } from "./response-test-fixtures.js";
import { type RespondedRow, type RowDraft, initialDrafts, project, rollResponses, rowFacts } from "./responses.js";

const sable = sableView();
const only = (drafts: DamageDraft[], keys: string[]) => drafts.map((d) => ({ ...d, selected: keys.includes(d.key) }));

describe("rows from the Attack card", () => {
  it("lists only this recipient's damage rows in firing order, its hits checked, a miss unchecked, a critical awaiting its location", () => {
    const rows = attackDamageRows(autoSnapshot(), sable);
    expect(rows.map((r) => [r.label, r.status, r.checked, r.location.key])).toEqual([
      ["1", "hit", true, "torso"],
      ["2", "miss", false, "leftArm"],
      ["3", "hit", true, "leftArm"],
      ["4", "hit", true, null],
      ["6", "hit", true, "torso"],
      ["8", "miss", false, "rightArm"],
      ["9", "hit", true, "head"],
    ]);
    // The Marine's #5 and #7 are never Sable's to apply.
    const plan = planDamage(sable.state, rows, initialDamageDrafts(rows));
    expect(plan.problems).toEqual(["4.1"]);
  });
});

describe("an Attack fired at nobody", () => {
  it("costs and answers whoever is chosen as the same Attack aimed at them would, locations read on their anatomy", async () => {
    // The same dice twice: at Sable, and at nobody. 5 hits per recorded row.
    const mine = autoSnapshot(autoSnapshot().tests.filter((t) => t.target === SABLE).map((t) => ({ ...t, digits: "42", location: t.location?.kind === "resolved" ? { ...t.location, key: "torso", label: "Torso" } : t.location })));
    const nobody: ResolutionSnapshot = { ...mine, recipients: [], tests: mine.tests.map((t) => ({ ...t, target: null, open: true, location: t.location?.kind === "resolved" ? { kind: "reversed", digits: "42" } : t.location })) };
    expect(attackDamageRows(nobody, sable)).toEqual([]);
    for (const ref of [sable.ref, { tokenUuid: "", actorUuid: "Actor.sable", name: "Sable-127" }]) {
      const view = { ...sable, ref };
      const bound = boundTo(nobody, ref);
      const brief = (rows: ReturnType<typeof attackDamageRows>) => rows.map((r) => [r.key, r.status, r.checked, r.event.damage, r.event.pierce, r.location.key]);
      const hits = (snapshot: ResolutionSnapshot, v: typeof view) => brief(attackDamageRows(snapshot, v)).filter((r) => r[2]);
      expect(hits(bound, view)).toEqual(hits(mine, sable));
      expect(hits(bound, view)).toHaveLength(5);
      const drafts = initialDrafts(bound, view, "evade");
      expect(drafts.map((d) => d.selected)).toEqual(initialDrafts(mine, sable, "evade").map((d) => d.selected));
      const rows = await rollResponses(bound, drafts.map((d) => rowFacts(bound, d, view)), drafts, new Map([["evade", method("evade", 90)]]), 0, scriptedDice([5, 99, 99, 99, 99]));
      const kept = responseSnapshot(bound, ref, rows);
      expect(kept.recipients).toEqual([ref]);
      expect(responseDamageRows(kept, rows).filter((r) => r.checked)).toHaveLength(4);
    }
  });

  it("answers and applies only the hits fired at nobody on a mixed card, leaving the chosen defender's own hits and areas to their own controls", () => {
    // #1 aimed at Sable; #3 at nobody; #6 at nobody, but a placed area
    // caught Sable; #9 at nobody with one hit an area decided, one not.
    const [one, three, six, nine] = [1, 3, 6, 9].map((n) => autoSnapshot().tests.find((t) => t.test === n)!) as [ResolvedTest, ResolvedTest, ResolvedTest, ResolvedTest];
    const open = (t: ResolvedTest): ResolvedTest => ({ ...t, target: null, open: true });
    const caught = (test: number): ResolvedArea => ({ test, hit: 1, part: 1, aim: { x: 0, y: 0 }, final: { x: 0, y: 0 }, direction: 0, scatter: null, moved: false, recipients: [{ target: SABLE, zone: "blast", amount: 12 }], regions: [] });
    const mixed: ResolutionSnapshot = { ...autoSnapshot([one, open(three), open(six), open({ ...nine, hits: [nine.hits[0]!, { ...nine.hits[0]!, hit: 2 }] })]), areas: [caught(6), caught(9)] };
    const chosen = boundTo(mixed, sable.ref);
    expect(initialDrafts(chosen, sable, "evade").map((d) => [d.test, d.selected])).toEqual([[3, true], [9, true]]);
    expect(attackDamageRows(chosen, sable).map((r) => [r.test, r.hit, r.part])).toEqual([[3, 1, null], [9, 2, null]]);
    // Sable's own controls are as they were: the aimed hit and both areas.
    expect(initialDrafts(mixed, sable, "evade").map((d) => [d.test, d.selected])).toEqual([[1, true], [3, false], [6, true], [9, true]]);
    expect(attackDamageRows(mixed, sable).map((r) => [r.test, r.hit, r.part])).toEqual([[1, 1, null], [6, 1, 1], [9, 1, 1]]);
  });
});

describe("the integrated example (Integrity 10, Wounds 68, TOU 5 + Mythic 4, Torso 17, Arm 14)", () => {
  const rows = attackDamageRows(autoSnapshot(), sable);
  const drafts = initialDamageDrafts(rows);
  const cost = (keys: string[], key: string) => planDamage(sable.state, rows, only(drafts, keys)).costs.get(key)!;

  it("#1 then #3: the shield takes 10 of #1 and 8 reaches the body for no Wounds; #3 costs 10 Wounds with shields down", () => {
    const plan = planDamage(sable.state, rows, only(drafts, ["1.1", "3.1"]));
    expect([plan.costs.get("1.1")!.shieldLost, plan.costs.get("1.1")!.bodyDamage, plan.costs.get("1.1")!.bodyPierce, plan.costs.get("1.1")!.woundsLost]).toEqual([10, 8, 0, 0]);
    expect([plan.costs.get("3.1")!.shieldLost, plan.costs.get("3.1")!.woundsLost]).toEqual([0, 10]);
    expect([plan.result.end.shields[0]!.integrity, plan.result.end.wounds]).toEqual([0, 58]);
  });

  it("#3 alone costs the 10 shield and no Wounds", () => {
    expect([cost(["3.1"], "3.1").shieldLost, cost(["3.1"], "3.1").woundsLost]).toEqual([10, 0]);
  });

  it("the miss #2 included before #3, #1 excluded: #2 takes the shield, so #3 again costs 10 Wounds", () => {
    const plan = planDamage(sable.state, rows, only(drafts, ["2.1", "3.1"]));
    expect(plan.selected.map((r) => r.key)).toEqual(["2.1", "3.1"]);
    expect([plan.costs.get("2.1")!.shieldLost, plan.costs.get("2.1")!.woundsLost, plan.costs.get("3.1")!.woundsLost]).toEqual([10, 0, 10]);
    expect(plan.costs.has("1.1")).toBe(false);
  });

  it("a corrected location recomputes; a critical's chosen location resolves it; the writes are the changed pools only", () => {
    const moved = planDamage(sable.state, rows, only(drafts, ["3.1"]).map((d) => (d.key === "3.1" ? { ...d, location: "torso" } : d)));
    expect(moved.costs.get("3.1")!.location!.key).toBe("torso");
    const chosen = planDamage(sable.state, rows, only(drafts, ["4.1"]).map((d) => (d.key === "4.1" ? { ...d, location: "head" } : d)));
    expect(chosen.problems).toEqual([]);
    expect(damageWrites(planDamage(sable.state, rows, only(drafts, ["1.1", "3.1"])).result)).toEqual({ shields: [{ itemId: "shield", from: 10, to: 0 }], wounds: { from: 68, to: 58 }, temp: null });
    expect(damageWrites(planDamage(sable.state, rows, only(drafts, [])).result)).toEqual({ shields: [], wounds: null, temp: null });
  });

  it("confirms a hit for every applied row and damage only for one that took Wounds", () => {
    const plan = planDamage(sable.state, rows, only(drafts, ["1.1", "3.1", "4.1"]));
    expect(damageEvents(plan, SABLE).map((e) => [e.kind, "test" in e ? e.test : null])).toEqual([["hit", 1], ["hit", 3], ["damage", 3]]);
  });
});

describe("rows from a response", () => {
  it("keeps attempted defenses, misses and unopposed hits; checks only what still lands", async () => {
    const snap = autoSnapshot();
    const drafts = initialDrafts(snap, sable, "evade");
    const facts = drafts.map((d) => rowFacts(snap, d, sable));
    // Evade #1 and #3 (won), #4 (lost on a critical), leave #6 and #9.
    const picked = drafts.map((d) => ({ ...d, selected: [1, 3, 4].includes(d.test) }));
    const responded = await rollResponses(snap, facts, picked, new Map([["evade", method("evade", 60)]]), 0, scriptedDice([5, 5, 50]));
    const rows = responseDamageRows(snap, responded);
    expect(rows.map((r) => [r.label, r.status, r.checked])).toEqual([
      ["1", "evaded", false],
      ["2", "miss", false],
      ["3", "evaded", false],
      ["4", "hit", true],
      ["6", "unopposed", true],
      ["8", "miss", false],
      ["9", "unopposed", true],
    ]);
  });
});

describe("areas", () => {
  const area = (zone: "kill" | "blast", amount: number, roll = 90) => {
    const t: ResolvedTest = autoTest(1, [roll, 65, MARINE, "torso", [5, 5, 4], 10, 6, "FMJ"]);
    t.hits[0]!.rules = [{ id: "blast", value: 6 }, { id: "kill", value: 2 }];
    return { ...autoSnapshot([t]), areas: [{ test: 1, hit: 1, part: 1, aim: { x: 0, y: 0 }, final: { x: 4, y: 0 }, direction: null, scatter: null, moved: false, recipients: [{ target: SABLE, zone, amount }], regions: [] }] };
  };

  it("a 24-damage area: Blast 24, Kill 48 once, Pierce never doubled; a missed aim's final recipient is still exposed and checked", () => {
    const blast = attackDamageRows(area("blast", 24), sable);
    const kill = attackDamageRows(area("kill", 48), sable);
    expect(blast.map((r) => [r.status, r.checked, r.event.damage, r.event.pierce, r.fixed])).toEqual([["area", true, 24, 6, true]]);
    expect(kill.map((r) => [r.event.damage, r.event.pierce])).toEqual([[48, 6]]);
    // A fixed row ignores a location correction: Blast strikes the least armored.
    const plan = planDamage(sable.state, kill, [{ key: kill[0]!.key, selected: true, location: "head" }]);
    expect(plan.costs.get(kill[0]!.key)!.location).toMatchObject({ chosen: true });
    expect(plan.costs.get(kill[0]!.key)!.location!.key).not.toBe("head");
  });
});

describe("embedded objects", () => {
  const embedded = (rules: { needle: number | null; spike: boolean; arrow: boolean; impaled: boolean }, dice: number[], base: number, pierce = 0) => {
    const t = autoTest(1, [32, 65, SABLE, "torso", dice, base, pierce, "Spike"]);
    t.hits[0]!.embedding = rules;
    return autoSnapshot([t]);
  };
  const noShield = { ...sable, state: { ...sable.state, shields: [] } };

  it("a Spike lodges at 4 Wounds lost, not at 3", () => {
    const spike = { needle: null, spike: true, arrow: false, impaled: false };
    // Torso DR 26, Pierce 0: 29 damage costs 3 Wounds, 30 costs 4.
    for (const [base, wounds, lodged] of [[13, 3, "notLodged"], [14, 4, "lodged"]] as const) {
      const snap = embedded(spike, [5, 5, 6], base);
      const rows = attackDamageRows(snap, noShield);
      const plan = planDamage(noShield.state, rows, initialDamageDrafts(rows));
      expect(plan.costs.get("1.1")!.woundsLost).toBe(wounds);
      const [preview] = previewEmbedded(emptyEmbedded(), damageConsequences(snap, plan, SABLE, null, null));
      expect(preview!.outcome).toMatchObject({ outcome: lodged, kind: "spike" });
    }
  });

  it("a Needle intercepted by a shield doesn't lodge; unshielded it lodges, and the hit reaching the threshold previews its Supercombine", () => {
    const needle = { needle: 2, spike: false, arrow: false, impaled: false };
    const snap = embedded(needle, [1, 1, 1], 0);
    const shielded = planDamage(sable.state, attackDamageRows(snap, sable), initialDamageDrafts(attackDamageRows(snap, sable)));
    expect(previewEmbedded(emptyEmbedded(), damageConsequences(snap, shielded, SABLE, null, null))[0]!.outcome).toMatchObject({ outcome: "notLodged", reason: "intercepted" });
    const rows = attackDamageRows(snap, noShield);
    const open = planDamage(noShield.state, rows, initialDamageDrafts(rows));
    const first = previewEmbedded(emptyEmbedded(), damageConsequences(snap, open, SABLE, null, null));
    expect(first[0]).toMatchObject({ outcome: { outcome: "lodged", kind: "needle" }, supercombines: [] });
    // One Needle from this weapon already lodged: this one crosses X = 2.
    const prior = { kind: "needle" as const, group: needleGroupKey(snap.source.itemUuid), order: 0, quantity: 1, threshold: 2, damage: "", location: null, source: { instance: snap.source.itemUuid, itemUuid: snap.source.itemUuid, label: "MA5C" }, shooter: null, provenance: null, notes: "" };
    const lodged = { ...emptyEmbedded(), objects: { prior } };
    const second = previewEmbedded(lodged, damageConsequences(snap, open, SABLE, null, null));
    expect(second[0]!.supercombines).toEqual([{ dice: 2, weapon: "MA5C" }]);
    expect(sameEmbedded(first, second)).toBe(false);
    expect(sameEmbedded(second, second)).toBe(true);
  });

  it("a Supercombine detonation ignores Armor, strikes the least armored location, and carries no Pierce", () => {
    const event = supercombineEvent({ test: 1, hit: 1 }, 0, [6, 4]);
    const result = resolveSequence({ ...sable.state, shields: [] }, [event]);
    // Least armored: an arm or leg (14 + 9 = 23); without Armor only TOU 5 + Mythic 4.
    expect(result.costs[0]).toMatchObject({ damage: 10, armor: 0, effectiveDr: 9, woundsLost: 1 });
  });
});

// ── Review of 6e9b771 ───────────────────────────────────────────────────

const areaOf = (test: number, hit: number, part: number, recipients: ResolvedArea["recipients"]): ResolvedArea => ({ test, hit, part, aim: { x: 0, y: 0 }, final: { x: 0, y: 0 }, direction: null, scatter: null, moved: false, recipients, regions: [] });
const spike = { needle: null, spike: true, arrow: false, impaled: false };
const noShield = { ...sable, state: { ...sable.state, shields: [] } };
const draftFor = (test: number, target: string | null, patch: Partial<RowDraft> = {}): RowDraft => ({ test, selected: false, method: "evade", target, location: null, attackModifier: 0, responseModifier: 0, ...patch });
const unopposed = (facts: NonNullable<ReturnType<typeof rowFacts>>): RespondedRow => ({ test: facts.test.test, facts, attempt: null, outcome: "unopposed", lands: true });

// A Burst aimed at `target`: child 1 an area round whose Blast caught
// `caught`, child 2 a direct round.
function mixedBurst(target: string, caught: ResolvedArea["recipients"] | null): ResolutionSnapshot {
  const t = autoTest(1, [32, 65, target, "torso", [5, 4, 3], 6, 12, "Frag"]);
  t.hits = [
    { ...t.hits[0]!, hit: 1, area: true, rules: [{ id: "blast", value: 2 }] },
    { ...t.hits[0]!, hit: 2, round: { position: 2, name: "FMJ", key: null, standard: true } },
  ];
  return { ...autoSnapshot([t]), areas: caught ? [areaOf(1, 1, 1, caught)] : [] };
}

describe("direct and area children, per child and recipient (review 1)", () => {
  it("a bystander the Blast of child 1 caught gets child 1 only, on both card paths and in the projections", async () => {
    const snap = mixedBurst(MARINE, [{ target: SABLE, zone: "blast", amount: 24 }]);
    // The Attack card.
    expect(attackDamageRows(snap, sable).map((r) => [r.key, r.checked])).toEqual([["1.1.1", true]]);
    // The response dialog: the row starts selected for its area exposure,
    // and that doesn't take on the Marine's direct child.
    const drafts = initialDrafts(snap, sable, "evade");
    expect(drafts[0]!.selected).toBe(true);
    const facts = rowFacts(snap, drafts[0]!, sable)!;
    expect(facts.events.map((e) => e.key)).toEqual(["1.1.1"]);
    const projection = project(sable.state, [facts], drafts);
    expect(projection.fail.shields[0]!.integrity).toBe(resolveSequence(sable.state, facts.events).end.shields[0]!.integrity);
    // The response card, the Evade failed.
    const responded = await rollResponses(snap, [facts], drafts, new Map([["evade", method("evade", 60)]]), 0, scriptedDice([99]));
    expect(responseDamageRows(snap, responded).map((r) => [r.key, r.checked])).toEqual([["1.1.1", true]]);
  });

  it("a shielded primary target caught by both takes them in original child order: the area part meets the shield first", () => {
    const snap = mixedBurst(SABLE, [{ target: SABLE, zone: "kill", amount: 48 }]);
    const rows = attackDamageRows(snap, sable);
    expect(rows.map((r) => r.key)).toEqual(["1.1.1", "1.2"]);
    const plan = planDamage(sable.state, rows, initialDamageDrafts(rows));
    expect([plan.costs.get("1.1.1")!.intercepted, plan.costs.get("1.2")!.intercepted]).toEqual([true, false]);
  });

  it("an area round never placed reaches nobody automatically; an older card's children stay direct", () => {
    const unplaced = mixedBurst(SABLE, null);
    expect(attackDamageRows(unplaced, sable).map((r) => r.key)).toEqual(["1.2"]);
    expect(rowFacts(unplaced, draftFor(1, SABLE), sable)!.unplaced).toEqual([1]);
    const older = { ...unplaced, tests: unplaced.tests.map((t) => ({ ...t, hits: t.hits.map(({ area: _area, ...h }) => h) })) };
    expect(attackDamageRows(older, sable).map((r) => r.key)).toEqual(["1.1", "1.2"]);
  });

  it("a row aimed at someone else is taken on only when deliberately selected or redirected", () => {
    const snap = autoSnapshot([autoTest(1, [32, 65, MARINE, "torso", [5, 4, 3], 6, 12, "FMJ"])]);
    expect(rowFacts(snap, draftFor(1, MARINE), sable)!.events).toEqual([]);
    expect(rowFacts(snap, draftFor(1, MARINE, { selected: true }), sable)!.events.map((e) => e.key)).toEqual(["1.1"]);
    expect(rowFacts(snap, draftFor(1, SABLE), sable)!).toMatchObject({ exposure: "direct", own: true, redirected: true });
  });
});

// A Called Shot at the Head: roll 49 (digits "94", Left Leg on Sable).
function calledShot(calledTn: number, ordinary: number, recorded: ResolvedTest["location"], hit: boolean, degrees: number): ResolutionSnapshot {
  const t = autoTest(1, [49, calledTn, SABLE, "torso", [5, 4, 3], 6, 12, "FMJ"]);
  Object.assign(t, { hit, outcome: hit ? "success" : "failure", critical: false, degrees, ordinary, called: true, location: recorded, digits: "94", calledAt: { label: "Head", key: "head", anatomy: "race" } });
  t.hits[0]!.embedding = spike;
  return autoSnapshot([t]);
}

describe("a corrected Called Shot keeps its outcome and location together (review 3)", () => {
  it("called Head 50 / ordinary 80, −10: the fallback (2 DoS against 70) lands at the digits, not Head, and lodges there", () => {
    const snap = calledShot(50, 80, { kind: "called", label: "Head", key: "head", anatomy: "race" }, true, 0);
    const facts = rowFacts(snap, draftFor(1, SABLE, { attackModifier: -10 }), sable)!;
    expect(facts.corrected).toMatchObject({ hit: true, fallback: true, degrees: 2, tn: 70, location: "reversed" });
    expect(facts.location.key).toBe("leftLeg");
    // Through application to the lodged object.
    const rows = responseDamageRows(snap, [unopposed(facts)]);
    expect(rows[0]!.event.location).toBe("leftLeg");
    const plan = planDamage(noShield.state, rows, initialDamageDrafts(rows));
    expect(damageConsequences(snap, plan, SABLE, "race", "msg")[0]!.consequence.location).toEqual({ sourceItemId: "race", locationId: "leftLeg", label: "Left Leg" });
    // Uncorrected, the called result and its Head stand.
    expect(rowFacts(snap, draftFor(1, SABLE), sable)!.location.key).toBe("head");
  });

  it("called Head 40 (a fallback at Left Leg) corrected +10: now a called success at the Head", () => {
    const snap = calledShot(40, 80, { kind: "resolved", key: "leftLeg", label: "Left Leg", anatomy: "race" }, true, 3);
    const uncorrected = rowFacts(snap, draftFor(1, SABLE), sable)!;
    expect(uncorrected.corrected).toMatchObject({ fallback: true, tn: 80 });
    expect(uncorrected.location.key).toBe("leftLeg");
    const corrected = rowFacts(snap, draftFor(1, SABLE, { attackModifier: 10 }), sable)!;
    expect(corrected.corrected).toMatchObject({ hit: true, fallback: false, tn: 50, location: "called" });
    expect(corrected.location).toMatchObject({ key: "head", source: "called" });
    // A location chosen by hand still wins.
    expect(rowFacts(snap, draftFor(1, SABLE, { attackModifier: 10, location: "torso" }), sable)!.location.key).toBe("torso");
  });
});

describe("lodging carries the effective recipient, location and part (review 4)", () => {
  it("a direct hit redirected to Sable lodges on Sable, where it struck", () => {
    const t = autoTest(1, [32, 65, MARINE, "torso", [10, 10, 10], 14, 0, "Spike"]);
    t.hits[0]!.embedding = spike;
    const snap = autoSnapshot([t]);
    const facts = rowFacts(snap, draftFor(1, SABLE), noShield)!;
    const rows = responseDamageRows(snap, [unopposed(facts)]);
    const plan = planDamage(noShield.state, rows, initialDamageDrafts(rows));
    const [only] = damageConsequences(snap, plan, SABLE, "race", "msg");
    expect(only!.consequence.location?.locationId).toBe(plan.costs.get("1.1")!.location!.key);
    expect(previewEmbedded(emptyEmbedded(), [only!])[0]!.outcome.outcome).toBe("lodged");
  });

  it("a location corrected in the form is where the object lodges", () => {
    const t = autoTest(1, [32, 65, SABLE, "torso", [10, 10, 10], 14, 0, "Spike"]);
    t.hits[0]!.embedding = spike;
    const snap = autoSnapshot([t]);
    const rows = attackDamageRows(snap, noShield);
    const plan = planDamage(noShield.state, rows, [{ key: "1.1", selected: true, location: "leftArm" }]);
    expect(damageConsequences(snap, plan, SABLE, "race", "msg")[0]!.consequence.location).toEqual({ sourceItemId: "race", locationId: "leftArm", label: "Left Arm" });
  });

  it("two parts of one projectile are two contributions, each with its own Wounds: 2 + 2 never meets a Spike's 4", () => {
    const t = autoTest(1, [32, 65, SABLE, "torso", [5, 5, 5], 10, 0, "Spike"]);
    t.hits[0]!.embedding = spike;
    t.hits[0]!.rules = [{ id: "blast", value: 3 }];
    const snap = { ...autoSnapshot([t]), areas: [areaOf(1, 1, 1, [{ target: SABLE, zone: "blast", amount: 25 }]), areaOf(1, 1, 2, [{ target: SABLE, zone: "blast", amount: 25 }])] };
    const rows = attackDamageRows(snap, noShield);
    expect(rows.map((r) => r.key)).toEqual(["1.1.1", "1.1.2"]);
    const plan = planDamage(noShield.state, rows, initialDamageDrafts(rows));
    const consequences = damageConsequences(snap, plan, SABLE, "race", "msg");
    expect(consequences.map((c) => [consequenceKey(c.consequence.provenance), c.consequence.woundDamage])).toEqual([["exec/1/1/1", 2], ["exec/1/1/2", 2]]);
    expect(ingestConsequences(emptyEmbedded(), consequences.map((c) => c.consequence)).outcomes.map((o) => [o.outcome, o.reason])).toEqual([["notLodged", "insufficientDamage"], ["notLodged", "insufficientDamage"]]);
  });
});

describe("a response card applies on its own (review 7)", () => {
  it("keeps only its Tests and its defender, and its rows apply and lodge from that alone", () => {
    const tests = AUTO_SPIKES();
    const snap = autoSnapshot(tests);
    const facts = rowFacts(snap, draftFor(1, SABLE), noShield)!;
    const frozen = responseSnapshot(snap, sable.ref, [unopposed(facts)]);
    expect(frozen.recipients.map((r) => r.tokenUuid)).toEqual([SABLE]);
    expect(frozen.tests.map((t) => t.test)).toEqual([1]);
    const rows = responseDamageRows(frozen, [unopposed(facts)]);
    const plan = planDamage(noShield.state, rows, initialDamageDrafts(rows));
    expect(damageConsequences(frozen, plan, SABLE, "race", "msg")).toHaveLength(1);
  });

  it("a covered Test aimed at someone else keeps no trace of where it struck them", () => {
    const snap = autoSnapshot(AUTO_SPIKES());
    const facts = rowFacts(snap, draftFor(2, SABLE), noShield)!;
    const frozen = responseSnapshot(snap, sable.ref, [unopposed(facts)]);
    expect(frozen.tests[0]).toMatchObject({ test: 2, target: null, location: null });
    expect(frozen.recipients.some((r) => r.tokenUuid === MARINE)).toBe(false);
  });
});

function AUTO_SPIKES(): ResolvedTest[] {
  const tests = [autoTest(1, [32, 65, SABLE, "torso", [10, 10, 10], 14, 0, "Spike"]), autoTest(2, [40, 65, MARINE, "torso", [5, 4, 3], 6, 12, "FMJ"])];
  tests[0]!.hits[0]!.embedding = spike;
  return tests;
}

describe("rules the GM adjudicates, only where they apply (review 8)", () => {
  const head = (rules: Record<string, number | true>, dice: number[]) => ({ ...supercombineEvent({ test: 1, hit: 1 }, 0, dice), ignoresArmor: false, location: "head", zone: null, rules });
  const state = { ...sable.state, shields: [], hardHead: true, locations: sable.state.locations.map((l) => (l.key === "head" ? { ...l, natural: 4 } : l)) };

  it("Hardlight only on a die at its maximum", () => {
    expect(adjudications(head({ hardlight: true }, [10, 3]), null, state)).toEqual([{ kind: "hardlight", dice: 1 }]);
    expect(adjudications(head({ hardlight: true }, [9, 3]), null, state)).toEqual([]);
  });

  it("Natural Armor and Hard-Head only for a Headshot that struck the Head", () => {
    const [cost] = resolveSequence(state, [head({ headshot: true }, [9, 3])]).costs;
    expect(adjudications(head({ headshot: true }, [9, 3]), cost!, state)).toEqual([{ kind: "naturalArmor", natural: 4 }, { kind: "hardHead", toughness: 5 }]);
    const torso = { ...head({ headshot: true }, [9, 3]), location: "torso" };
    expect(adjudications(torso, resolveSequence(state, [torso]).costs[0]!, state)).toEqual([]);
    expect(adjudications(head({}, [9, 3]), resolveSequence(state, [head({}, [9, 3])]).costs[0]!, state)).toEqual([]);
  });
});
