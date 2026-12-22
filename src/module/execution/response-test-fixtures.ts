import type { DefenderState } from "./damage-engine.js";
import type { ResolutionSnapshot, ResolvedTest } from "./resolution.js";
import type { DefenderView, ResponseMethod } from "./responses.js";

// The integrated studies' example, for tests only (never imported by the
// system): an Insurrectionist's MA5C on Auto (9) at Sable-127 and a Marine,
// against Sable's Shield 10/60, Wounds 68, TOU 5 + Mythic 4, Head 15,
// Torso 17, limbs 14.

export const SABLE = "Scene.s.Token.sable";
export const MARINE = "Scene.s.Token.marine";

const loc = (key: string, label: string, type: string, armor: number) => ({ key, label, type, universal: armor + 9, piercing: armor + 9, slashing: armor + 9, bludgeoning: armor + 9, toughness: 5, mythic: 4 });

export const sableState = (): DefenderState => ({
  shields: [{ id: "shield", name: "Shield", integrity: 10, max: 60 }],
  wounds: 68,
  woundsMax: 68,
  temp: 0,
  locations: [loc("head", "Head", "head", 15), loc("torso", "Torso", "torso", 17), loc("leftArm", "Left Arm", "arm", 14), loc("rightArm", "Right Arm", "arm", 14), loc("leftLeg", "Left Leg", "leg", 14), loc("rightLeg", "Right Leg", "leg", 14)],
});

const range = (from: number, to: number) => ({ from, to });
export const humanAnatomy = {
  head: { type: "head" as const, label: "Head", placement: "none" as const, order: 0, hit: range(1, 10) },
  rightArm: { type: "arm" as const, label: "Right Arm", placement: "right" as const, order: 0, hit: range(11, 20) },
  leftArm: { type: "arm" as const, label: "Left Arm", placement: "left" as const, order: 0, hit: range(21, 30) },
  torso: { type: "torso" as const, label: "Torso", placement: "none" as const, order: 0, hit: range(31, 60) },
  rightLeg: { type: "leg" as const, label: "Right Leg", placement: "right" as const, order: 0, hit: range(61, 80) },
  leftLeg: { type: "leg" as const, label: "Left Leg", placement: "left" as const, order: 0, hit: range(81, 100) },
};

export const sable = (): DefenderView => ({ ref: { tokenUuid: SABLE, actorUuid: "Actor.sable", name: "Sable-127" }, state: sableState(), anatomy: humanAnatomy });

// [roll, TN, target, location key, dice, base, Pierce, round].
export type AutoRow = [number, number, string, string, number[], number, number, string];

export const AUTO: AutoRow[] = [
  [32, 65, SABLE, "torso", [5, 4, 3], 6, 12, "FMJ"],
  [72, 65, SABLE, "leftArm", [4, 3, 3], 6, 16, "Armor Piercing"],
  [53, 65, SABLE, "leftArm", [4, 5, 6], 6, 12, "Tracer"],
  [1, 65, SABLE, "head", [10, 6, 4], 6, 12, "FMJ"],
  [84, 55, MARINE, "torso", [6, 4, 5], 3, 20, "Saboted Light Armor Penetrator"],
  [21, 75, SABLE, "torso", [10, 7, 8], 1, 25, "Sabot"],
  [48, 55, MARINE, "leftLeg", [5, 4, 7], 6, 12, "Tracer"],
  [81, 65, SABLE, "rightArm", [7, 5, 4], 6, 16, "Armor Piercing"],
  [61, 65, SABLE, "head", [10, 9, 8], 12, 4, "Hollow Point"],
];

export function autoTest(n: number, [roll, tn, target, key, dice, base, pierce, round]: AutoRow): ResolvedTest {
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
    hits: [{ hit: 1, round: { position: n, name: round, key: null, standard: round === "FMJ" }, damage: { total: (critical ? 30 : dice.reduce((a, b) => a + b, 0)) + base, dice, base, pierce, types: ["universal"], specialDamage: 0 }, embedding: null, die: "d10", rules: [], kinetic: null }],
    ordinary: tn,
    called: false,
    automatic: false,
    digits: hit && !critical ? "00" : null,
  };
}

export const autoSnapshot = (tests: ResolvedTest[] = AUTO.map((row, i) => autoTest(i + 1, row))): ResolutionSnapshot => ({
  version: 2,
  execution: "exec",
  order: 1,
  kind: "attack",
  source: { actorUuid: "Actor.insurrectionist", itemUuid: "Actor.insurrectionist.Item.ma5c", actionId: "fire", itemName: "MA5C", actionName: "Fire Weapon", actionType: "rangedAttack" },
  shooter: { tokenUuid: "Scene.s.Token.insurrectionist", actorUuid: "Actor.insurrectionist", name: "Insurrectionist" },
  recipients: [{ tokenUuid: SABLE, actorUuid: "Actor.sable", name: "Sable-127" }, { tokenUuid: MARINE, actorUuid: "Actor.marine", name: "Marine" }],
  tests,
  areas: [],
  pending: [],
  responses: { evasion: { state: "default", characteristics: ["agi"], bonus: "" }, named: [] },
  use: { damageType: null, rules: [] },
  opposition: { critical: { success: 1, failure: 100 }, characteristicModifier: 5 },
});

export const method = (id: "evade" | "parry", value: number, modifier = 6): ResponseMethod => ({ id, kind: id, responseId: "evasion", resolution: "opposed", label: id === "evade" ? "Evade" : "Parry", value, contributions: [{ label: "Evasion", value }], characteristicModifier: modifier, critical: { success: 1, failure: 100 } });

export const scriptedDice = (d100: number[], d10: number[] = []) => ({ d100: async () => d100.shift()!, d10: async () => d10.shift()! });
