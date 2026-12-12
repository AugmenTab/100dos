import type { ActionAttack, ActionType } from "./items/action.js";
import { normalizeIdentities } from "./identity.js";

// ── What an attack is made of ───────────────────────────────────────────
//
// The Materials and Attack Properties of one attack, the projection
// Defenses will be matched against (defense.ts). Materials are substances
// that matter to the attack (a steel sword's wooden handle doesn't make it
// a wooden attack); Attack Properties are other open identities (Magical,
// Psionic). Neither is a physical Damage Type or a Special Rule, and a
// creature treating silver as a Relic is that creature's Defense, not a
// property of silver.
//
//   melee, thrown      the Weapon's
//   ranged             the round actually fired, for a Weapon that feeds
//                      ammunition; else no Materials (what hits is not the
//                      Weapon's body: a silver-chased plasma rifle's bolt
//                      isn't silver) but the Weapon's Attack Properties (a
//                      Magical beam weapon's shot is magical)
//   natural, other     the Action's own, if authored
//
// An Action that authors its own Materials (or Properties) replaces what
// it would inherit, separately for each. So a silver-plated rifle firing
// ordinary rounds is not a silver attack, and an ordinary rifle firing
// silver rounds is. A ranged attack without ammunition whose projectile is
// a substance (a launcher's built-in silver bolt) authors its own Materials.

export type AttackIdentitySource = "action" | "weapon" | "ammunition" | "none";

export type AttackIdentity = {
  materials: string[];
  properties: string[];
  // Where each came from, for explanation.
  sources: { materials: AttackIdentitySource; properties: AttackIdentitySource };
};

type Identities = { materials: readonly string[]; attackProperties: readonly string[] };

export type AttackIdentityInput = {
  action: { type: ActionType; attack?: Pick<ActionAttack, "materials" | "properties"> };
  // The Weapon the Action belongs to, if any.
  weapon: (Identities & { feedsAmmunition: boolean }) | null;
  // The round fired, for a ranged attack from a Weapon that feeds
  // ammunition; null when none is known (an empty Weapon).
  fired: Identities | null;
};

function inherited(input: AttackIdentityInput): { values: Identities | null; source: AttackIdentitySource } {
  const { action, weapon, fired } = input;
  if (!weapon) return { values: null, source: "none" };
  switch (action.type) {
    case "meleeAttack":
    case "thrownAttack":
      return { values: weapon, source: "weapon" };
    case "rangedAttack":
      return weapon.feedsAmmunition
        ? { values: fired, source: fired ? "ammunition" : "none" }
        : { values: { materials: [], attackProperties: weapon.attackProperties }, source: "weapon" };
    default:
      return { values: null, source: "none" };
  }
}

export function attackIdentity(input: AttackIdentityInput): AttackIdentity {
  const base = inherited(input);
  const own = input.action.attack;
  const pick = (authored: string[] | null | undefined, from: readonly string[] | undefined) =>
    authored != null ? { values: normalizeIdentities(authored), source: "action" as const } : { values: normalizeIdentities(from ?? []), source: base.source };
  const materials = pick(own?.materials, base.values?.materials);
  const properties = pick(own?.properties, base.values?.attackProperties);
  return {
    materials: materials.values,
    properties: properties.values,
    sources: { materials: materials.values.length > 0 || materials.source === "action" ? materials.source : "none", properties: properties.values.length > 0 || properties.source === "action" ? properties.source : "none" },
  };
}
