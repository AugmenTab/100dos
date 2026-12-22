import { describe, expect, it } from "vitest";
import { emptyEmbedded, needleGroupKey } from "../embedded-objects.js";
import { attackDamageRows, damageConsequences, damageEvents, damageWrites, initialDamageDrafts, planDamage, previewEmbedded, responseDamageRows, sameEmbedded, supercombineEvent, type DamageDraft } from "./apply-damage.js";
import { resolveSequence } from "./damage-engine.js";
import type { ResolvedTest } from "./resolution.js";
import { MARINE, SABLE, autoSnapshot, autoTest, method, sable as sableView, scriptedDice } from "./response-test-fixtures.js";
import { initialDrafts, rollResponses, rowFacts } from "./responses.js";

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
      const [preview] = previewEmbedded(emptyEmbedded(), damageConsequences(snap, plan, SABLE, null));
      expect(preview!.outcome).toMatchObject({ outcome: lodged, kind: "spike" });
    }
  });

  it("a Needle intercepted by a shield doesn't lodge; unshielded it lodges, and the hit reaching the threshold previews its Supercombine", () => {
    const needle = { needle: 2, spike: false, arrow: false, impaled: false };
    const snap = embedded(needle, [1, 1, 1], 0);
    const shielded = planDamage(sable.state, attackDamageRows(snap, sable), initialDamageDrafts(attackDamageRows(snap, sable)));
    expect(previewEmbedded(emptyEmbedded(), damageConsequences(snap, shielded, SABLE, null))[0]!.outcome).toMatchObject({ outcome: "notLodged", reason: "intercepted" });
    const rows = attackDamageRows(snap, noShield);
    const open = planDamage(noShield.state, rows, initialDamageDrafts(rows));
    const first = previewEmbedded(emptyEmbedded(), damageConsequences(snap, open, SABLE, null));
    expect(first[0]).toMatchObject({ outcome: { outcome: "lodged", kind: "needle" }, supercombines: [] });
    // One Needle from this weapon already lodged: this one crosses X = 2.
    const prior = { kind: "needle" as const, group: needleGroupKey(snap.source.itemUuid), order: 0, quantity: 1, threshold: 2, damage: "", location: null, source: { instance: snap.source.itemUuid, itemUuid: snap.source.itemUuid, label: "MA5C" }, shooter: null, provenance: null, notes: "" };
    const lodged = { ...emptyEmbedded(), objects: { prior } };
    const second = previewEmbedded(lodged, damageConsequences(snap, open, SABLE, null));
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
