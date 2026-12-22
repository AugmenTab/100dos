import { describe, expect, it } from "vitest";
import { type DamageEvent, type DefenderState, applyEvent, leastArmored, resolveSequence, sameResult } from "./damage-engine.js";

// The integrated example: Integrity 10, Wounds 68, TOU 5 + Mythic 4,
// Torso 17, Arms 14 (each track already includes TOU and Mythic TOU).
const loc = (key: string, label: string, type: string, armor: number, tracks: Partial<Record<"piercing" | "slashing" | "bludgeoning", number>> = {}) => {
  const p = (tracks.piercing ?? armor) + 9;
  const s = (tracks.slashing ?? armor) + 9;
  const b = (tracks.bludgeoning ?? armor) + 9;
  return { key, label, type, universal: Math.min(p, s, b), piercing: p, slashing: s, bludgeoning: b, toughness: 5, mythic: 4 };
};

const sable = (integrity = 10, extra: Partial<DefenderState> = {}): DefenderState => ({
  shields: integrity === null ? [] : [{ id: "shield", name: "Shield", integrity, max: 60 }],
  wounds: 68,
  woundsMax: 68,
  temp: 0,
  locations: [loc("head", "Head", "head", 15), loc("torso", "Torso", "torso", 17), loc("leftArm", "Left Arm", "arm", 14), loc("rightArm", "Right Arm", "arm", 14), loc("leftLeg", "Left Leg", "leg", 14), loc("rightLeg", "Right Leg", "leg", 14)],
  ...extra,
});

const event = (key: string, damage: number, pierce: number, location: string | null, patch: Partial<DamageEvent> = {}): DamageEvent => ({
  key,
  test: Number(key),
  hit: 1,
  part: null,
  damage,
  dice: [4, 5, 3],
  faces: 10,
  pierce,
  types: ["universal"],
  rules: {},
  bonus: 0,
  kinetic: null,
  location,
  zone: null,
  ...patch,
});

describe("the integrated ordinary fixture", () => {
  const one = event("1", 18, 12, "torso");
  const two = event("2", 16, 16, "leftArm");
  const three = event("3", 21, 12, "leftArm");

  it("Attack 1 spends 10 shield, passes 8 without Pierce and loses no Wounds", () => {
    const { cost, state } = applyEvent(sable(), one);
    expect(cost).toMatchObject({ shieldLost: 10, bodyDamage: 8, bodyPierce: 0, effectiveDr: 26, woundsLost: 0, intercepted: true });
    expect(state.shields[0]!.integrity).toBe(0);
  });

  it("Attack 3 after Attack 1 costs 10 Wounds with shields down", () => {
    const { costs, end } = resolveSequence(sable(), [one, three]);
    expect(costs[1]).toMatchObject({ intercepted: false, bodyDamage: 21, bodyPierce: 12, dr: 23, effectiveDr: 11, woundsLost: 10 });
    expect(end.wounds).toBe(58);
  });

  it("only Attack 3 costs 10 shield and no Wounds", () => {
    const { costs } = resolveSequence(sable(), [three]);
    expect(costs[0]).toMatchObject({ shieldLost: 10, bodyDamage: 11, woundsLost: 0 });
  });

  it("a manually included miss 2 before 3 consumes the shield, and 3 again costs 10 Wounds", () => {
    const { costs, end } = resolveSequence(sable(), [two, three]);
    expect(costs[0]).toMatchObject({ shieldLost: 10, bodyDamage: 6, bodyPierce: 0, woundsLost: 0 });
    expect(costs[1]).toMatchObject({ woundsLost: 10 });
    expect(end).toMatchObject({ wounds: 58 });
  });

  it("never mutates the state it is given", () => {
    const start = sable();
    resolveSequence(start, [one, two, three]);
    expect(start.shields[0]!.integrity).toBe(10);
    expect(start.wounds).toBe(68);
  });
});

describe("Energy Shields", () => {
  it("discards shield-only Pierce the shields can't take and lets ordinary damage overflow", () => {
    // Penetrating: 20 Pierce to a 10-point shield is discarded past 0; the
    // ordinary 30 then all reaches the body, without Pierce.
    const { cost } = applyEvent(sable(), event("1", 30, 20, "torso", { rules: { penetrating: true } }));
    expect(cost).toMatchObject({ shieldPierce: 20, shieldLost: 10, bodyDamage: 30, bodyPierce: 0, effectiveDr: 26, woundsLost: 4 });
  });

  it("resolves EMP first, then Pierce, then damage", () => {
    const state = sable(120);
    const { cost } = applyEvent(state, event("1", 10, 5, "torso", { rules: { emp: 2, penetrating: true } }));
    expect(cost).toMatchObject({ emp: 100, shieldPierce: 5, shieldLost: 115, bodyDamage: 0 });
  });

  it("uses the highest multiplier once: an explosive triples Pierce against shields, never body damage", () => {
    const { cost } = applyEvent(sable(40), event("1", 24, 5, "leastArmored", { rules: { blast: 4, kill: 2, penetrating: true }, zone: "kill" }));
    expect(cost).toMatchObject({ multiplier: 3, shieldPierce: 15, shieldLost: 39, bodyDamage: 0, bodyPierce: 0 });
  });

  it("a source at 0 Integrity is unshielded", () => {
    const { cost } = applyEvent(sable(0), event("1", 21, 12, "leftArm"));
    expect(cost).toMatchObject({ intercepted: false, bodyPierce: 12, woundsLost: 10 });
  });

  it("drains several sources in their order, each kept apart", () => {
    const state = sable(5, { shields: [{ id: "over", name: "Overshield", integrity: 5, max: 5 }, { id: "primary", name: "Primary", integrity: 10, max: 60 }] });
    const { cost, state: after } = applyEvent(state, event("1", 12, 0, "torso"));
    expect(cost.shields).toEqual([{ id: "over", name: "Overshield", before: 5, after: 0 }, { id: "primary", name: "Primary", before: 10, after: 3 }]);
    expect(after.shields.map((s) => s.integrity)).toEqual([0, 3]);
  });

  it("Kinetic deals its full damage to the body without Pierce while shielded, and adds its die when unshielded", () => {
    const shielded = applyEvent(sable(), event("1", 30, 12, "torso", { rules: { kinetic: true }, kinetic: 6 })).cost;
    expect(shielded).toMatchObject({ kinetic: "shielded", shieldLost: 10, bodyDamage: 30, bodyPierce: 0, woundsLost: 4 });
    const bare = applyEvent(sable(0), event("1", 30, 12, "torso", { rules: { kinetic: true }, kinetic: 6 })).cost;
    expect(bare).toMatchObject({ kinetic: "bonus", bodyDamage: 36, bodyPierce: 12, woundsLost: 22 });
    expect(applyEvent(sable(0), event("1", 30, 0, "torso", { rules: { kinetic: true } })).cost.kinetic).toBe("missingDie");
  });
});

describe("Damage Resistance", () => {
  it("Headshot on the Head removes TOU Mod and keeps Mythic TOU", () => {
    const { cost } = applyEvent(sable(0), event("1", 30, 0, "head", { rules: { headshot: true } }));
    expect(cost).toMatchObject({ headshot: true, dr: 19, toughness: 0, mythic: 4, woundsLost: 11 });
    expect(applyEvent(sable(0), event("1", 30, 0, "torso", { rules: { headshot: true } })).cost.headshot).toBe(false);
  });

  it("floors effective DR at 0", () => {
    const { cost } = applyEvent(sable(0), event("1", 10, 99, "torso"));
    expect(cost).toMatchObject({ effectiveDr: 0, woundsLost: 10 });
  });

  it("reads the damage type's own track, Universal the weakest", () => {
    const state = sable(0, { locations: [loc("torso", "Torso", "torso", 0, { piercing: 20, slashing: 10, bludgeoning: 5 })] });
    expect(applyEvent(state, event("1", 40, 0, "torso", { types: ["piercing"] })).cost.dr).toBe(29);
    expect(applyEvent(state, event("1", 40, 0, "torso", { types: ["slashing"] })).cost.dr).toBe(19);
    expect(applyEvent(state, event("1", 40, 0, "torso", { types: ["universal"] })).cost.dr).toBe(14);
  });

  it("a bypass skips only Armor", () => {
    const { cost } = applyEvent(sable(0), event("1", 20, 0, "torso", { ignoresArmor: true }));
    expect(cost).toMatchObject({ armor: 0, dr: 9, woundsLost: 11 });
  });

  it("never guesses a location", () => {
    const { cost, state } = applyEvent(sable(), event("1", 20, 0, null));
    expect(cost.problem).toBe("location");
    expect(state.shields[0]!.integrity).toBe(10);
  });

  it("Blast strikes the least armored main location", () => {
    const state = sable(0, { locations: [loc("head", "Head", "head", 15), loc("torso", "Torso", "torso", 17), loc("leftArm", "Left Arm", "arm", 12)] });
    expect(leastArmored(state, ["universal"])?.key).toBe("leftArm");
    expect(applyEvent(state, event("1", 24, 0, "leastArmored", { zone: "blast" })).cost.location).toEqual({ key: "leftArm", label: "Left Arm", chosen: true });
  });

  it("takes Temporary Wounds first, and Nonlethal never below 0", () => {
    const { cost } = applyEvent(sable(0, { temp: 5 }), event("1", 40, 0, "torso"));
    expect(cost).toMatchObject({ woundsLost: 14, tempAfter: 0, woundsAfter: 59 });
    const knocked = applyEvent(sable(0, { wounds: 6 }), event("1", 40, 0, "torso", { rules: { nonlethal: true } })).cost;
    expect(knocked).toMatchObject({ woundsLost: 6, woundsAfter: 0 });
  });
});

describe("Special Damage", () => {
  it("needs Wounds lost, then a natural maximum or Wounds at or below 0", () => {
    expect(applyEvent(sable(0), event("1", 40, 0, "torso", { dice: [10, 2, 3] })).cost.special).toEqual({ severity: 40, natural: true, zero: false, bonus: 0, cauterize: 0 });
    // A natural 10 that costs no Wounds deals none.
    expect(applyEvent(sable(0), event("1", 20, 0, "torso", { dice: [10, 2, 3] })).cost.special).toBeNull();
    // Critical maximization isn't a natural maximum.
    expect(applyEvent(sable(0), event("1", 40, 0, "torso", { dice: [4, 2, 3] })).cost.special).toBeNull();
    expect(applyEvent(sable(0, { wounds: 5 }), event("1", 40, 0, "torso")).cost.special).toMatchObject({ zero: true, severity: 40 });
  });

  it("adds a stored bonus only when triggered, and never costs extra Wounds", () => {
    const { cost } = applyEvent(sable(0), event("1", 40, 4, "torso", { dice: [10, 9, 8], bonus: 6 }));
    expect(cost.special?.severity).toBe(46);
    expect(cost.woundsLost).toBe(40 - 22);
  });
});

describe("areas", () => {
  it("a 24-damage area deals 24 in Blast and 48 in Kill, never 72, and never doubles Pierce", () => {
    const blast = applyEvent(sable(0), event("1", 24, 6, "leastArmored", { zone: "blast", rules: { blast: 6, kill: 2 } })).cost;
    const kill = applyEvent(sable(0), event("1", 48, 6, "leastArmored", { zone: "kill", rules: { blast: 6, kill: 2 } })).cost;
    expect([blast.bodyDamage, blast.bodyPierce]).toEqual([24, 6]);
    expect([kill.bodyDamage, kill.bodyPierce]).toEqual([48, 6]);
  });
});

describe("sameResult", () => {
  it("tells a different hit or source apart even when totals match", () => {
    const a = resolveSequence(sable(), [event("1", 18, 12, "torso")]);
    const b = resolveSequence(sable(), [event("1", 18, 12, "leftArm")]);
    expect(sameResult(a, a)).toBe(true);
    expect(sameResult(a, b)).toBe(false);
    expect(sameResult(a, resolveSequence(sable(11), [event("1", 18, 12, "torso")]))).toBe(false);
  });
});
