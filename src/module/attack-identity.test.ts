import { describe, expect, it } from "vitest";
import { type AttackIdentityInput, attackIdentity } from "./attack-identity.js";

const plated = { materials: ["Silver"], attackProperties: ["Blessed"] };
const silverRounds = { materials: ["Silver"], attackProperties: [] };
const ordinaryRounds = { materials: [], attackProperties: [] };

function input(type: AttackIdentityInput["action"]["type"], overrides: Partial<AttackIdentityInput> = {}): AttackIdentityInput {
  return { action: { type }, weapon: { ...plated, feedsAmmunition: true }, fired: null, ...overrides };
}

describe("attackIdentity", () => {
  it("takes a melee or thrown attack's identity from its Weapon", () => {
    for (const type of ["meleeAttack", "thrownAttack"] as const) {
      expect(attackIdentity(input(type))).toEqual({ materials: ["Silver"], properties: ["Blessed"], sources: { materials: "weapon", properties: "weapon" } });
    }
  });

  it("takes an ammunition-fed ranged attack's from the round fired, not the Weapon", () => {
    expect(attackIdentity(input("rangedAttack", { fired: ordinaryRounds })).materials).toEqual([]);
    const silver = attackIdentity(input("rangedAttack", { weapon: { materials: [], attackProperties: [], feedsAmmunition: true }, fired: silverRounds }));
    expect(silver).toMatchObject({ materials: ["Silver"], sources: { materials: "ammunition" } });
    // An empty Weapon fires nothing known.
    expect(attackIdentity(input("rangedAttack")).sources.materials).toBe("none");
    // A ranged Weapon without ammunition (an energy beam): its body's
    // Materials don't hit, its Attack Properties still describe the shot.
    const beam = attackIdentity(input("rangedAttack", { weapon: { ...plated, feedsAmmunition: false } }));
    expect(beam).toEqual({ materials: [], properties: ["Blessed"], sources: { materials: "none", properties: "weapon" } });
    // …unless the Action authors what its projectile is made of.
    const bolt = attackIdentity(input("rangedAttack", { weapon: { ...plated, feedsAmmunition: false }, action: { type: "rangedAttack", attack: { materials: ["Silver"] } } }));
    expect(bolt.sources.materials).toBe("action");
  });

  it("gives natural and other attacks only what the Action authors, and an Action's own replaces each inherited set separately", () => {
    expect(attackIdentity(input("naturalAttack")).materials).toEqual([]);
    const claws = attackIdentity(input("naturalAttack", { action: { type: "naturalAttack", attack: { materials: ["Bone"] } } }));
    expect(claws).toMatchObject({ materials: ["Bone"], properties: [], sources: { materials: "action", properties: "none" } });
    const override = attackIdentity(input("meleeAttack", { action: { type: "meleeAttack", attack: { materials: [], properties: null } } }));
    expect(override).toMatchObject({ materials: [], properties: ["Blessed"], sources: { materials: "action", properties: "weapon" } });
    // An Ability's attack has no Weapon to inherit from.
    expect(attackIdentity({ action: { type: "meleeAttack" }, weapon: null, fired: null }).sources).toEqual({ materials: "none", properties: "none" });
  });
});
