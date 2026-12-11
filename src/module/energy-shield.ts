import { type Result, err } from "./result.js";
import type { EnergyShieldStage } from "./derivation/energy-shields.js";

// ── Energy Shields: the authored model ──────────────────────────────────
//
// Mythic 7.0 CU1 p.109: a shield has Integrity (the damage it absorbs),
// a Recharge Delay (rounds before recharge starts) and a Recharge Rate
// (Integrity restored per round after the delay). By owner ruling a
// negative Rate is a shield that decays, and zero one that neither
// recovers nor decays.
//
// Two halves, kept apart:
//   - An Item's `energyShield` grant: the source's foundational figures.
//     Never the Actor's remaining Integrity or countdown.
//   - The Actor's `energyShields` state: which owned Item is the primary
//     shield, and each contributing source's remaining Integrity and
//     recharge countdown, keyed by owned Item id.
// Maxima, effective Delay and Rate, roles, Contributions and totals are
// derived (derivation/energy-shields.ts), never stored.

// Which roles a source may take:
//   exclusive       primary only
//   stackable       primary, or Overshield while another is primary
//   overshieldOnly  Overshield only, even with no primary
// Overshield is a role, not a different kind of shield.
export const ENERGY_SHIELD_STACKINGS = ["exclusive", "stackable", "overshieldOnly"] as const;
export type EnergyShieldStacking = (typeof ENERGY_SHIELD_STACKINGS)[number];

export type EnergyShieldGrant = {
  stacking: EnergyShieldStacking;
  // Whole, nonnegative.
  integrity: number;
  // Rounds; whole, nonnegative.
  rechargeDelay: number;
  // Integrity per round; whole and signed.
  rechargeRate: number;
};

export type EnergyShieldRole = "primary" | "overshield" | "unselected";

export const canBePrimary = (stacking: EnergyShieldStacking) => stacking !== "overshieldOnly";
export const canBeOvershield = (stacking: EnergyShieldStacking) => stacking !== "exclusive";

export function isEnergyShieldStacking(value: unknown): value is EnergyShieldStacking {
  return typeof value === "string" && (ENERGY_SHIELD_STACKINGS as readonly string[]).includes(value);
}

// What a newly authored grant starts as: exclusive, and nothing else
// assumed.
export function newEnergyShieldGrant(): EnergyShieldGrant {
  return { stacking: "exclusive", integrity: 0, rechargeDelay: 0, rechargeRate: 0 };
}

// The grant on an Item's prepared system data, or null when it has none
// (or the type carries no grant at all).
export function energyShieldGrantOf(system: unknown): EnergyShieldGrant | null {
  const grant = (system as { energyShield?: EnergyShieldGrant | null } | null)?.energyShield;
  return grant && isEnergyShieldStacking(grant.stacking) ? grant : null;
}

export type EnergyShieldGrantField = "stacking" | "integrity" | "rechargeDelay" | "rechargeRate";

// Parses the grant editor's raw inputs. A blank input is missing, not
// zero. Errors name each offending field, in field order.
export function parseEnergyShieldGrant(raw: Partial<Record<EnergyShieldGrantField, string>>): Result<EnergyShieldGrant, EnergyShieldGrantField[]> {
  const invalid: EnergyShieldGrantField[] = [];
  const stacking = raw.stacking ?? "";
  if (!isEnergyShieldStacking(stacking)) invalid.push("stacking");
  const whole = (field: Exclude<EnergyShieldGrantField, "stacking">, signed: boolean): number => {
    const text = raw[field]?.trim() ?? "";
    const value = Number(text);
    if (text === "" || !Number.isInteger(value) || (!signed && value < 0)) {
      invalid.push(field);
      return 0;
    }
    return value;
  };
  const integrity = whole("integrity", false);
  const rechargeDelay = whole("rechargeDelay", false);
  const rechargeRate = whole("rechargeRate", true);
  if (invalid.length > 0) return err(invalid);
  return { ok: true, value: { stacking: stacking as EnergyShieldStacking, integrity, rechargeDelay, rechargeRate }, warnings: [] };
}

// Null by default: an Item supplies no Actor-level shielding until a grant
// is authored. A Change to Shield Integrity never creates one.
export function energyShieldGrantField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField, StringField } = foundry.data.fields;
  return new SchemaField(
    {
      stacking: new StringField({ required: true, blank: false, nullable: false, initial: "exclusive", choices: [...ENERGY_SHIELD_STACKINGS] }),
      integrity: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
      rechargeDelay: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
      rechargeRate: new NumberField({ required: true, nullable: false, integer: true, initial: 0 }),
    },
    { required: true, nullable: true, initial: null },
  );
}

// One contributing source's operational state on the Actor.
export type EnergyShieldState = {
  integrity: number;
  remainingDelay: number;
};

// The Actor's authored shield state. Reusable by any Actor type whose
// derivation collects Items.
export type EnergyShieldsSource = {
  // The owned Item id of the primary shield, if any.
  primarySourceId: string | null;
  // Each contributing source's state, by owned Item id. Never a shared
  // pool, and never keyed by name, identifier or compendium uuid: two
  // copies of one definition are two sources.
  sources: Record<string, EnergyShieldState>;
};

// Prepared: the authored state beside what preparation derives from it
// (derivation/energy-shields.ts). Only `primarySourceId` and `sources`
// are stored.
export type EnergyShields = EnergyShieldsSource & EnergyShieldStage;

export function emptyEnergyShields(): EnergyShieldsSource {
  return { primarySourceId: null, sources: {} };
}

export function energyShieldsField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField, StringField, TypedObjectField } = foundry.data.fields;
  const state = new SchemaField({
    integrity: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
    remainingDelay: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
  });
  return new SchemaField({
    primarySourceId: new StringField({ required: true, blank: false, nullable: true, initial: null }),
    sources: new TypedObjectField(state, { required: true, initial: {} }),
  });
}
