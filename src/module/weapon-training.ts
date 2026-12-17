import { WEAPON_TAXONOMY, type WeaponCategory, type WeaponType } from "./items/weapon-classification.js";

// ── Weapon Training ─────────────────────────────────────────────────────
//
// The system-defined Training groups (Mythic 7.0 CU1 p.51), keyed by
// stable ids rather than their localized labels. This registry is the one
// definition used by purchase and, later, by proficiency matching: each
// group's standard XP cost and the Weapon Types (weapon-classification.ts)
// it covers.
//
// A Type belongs to at most one group. Types whose membership the rules
// don't establish are deliberately left unassigned (UNASSIGNED_WEAPON_TYPES)
// rather than guessed; the proficiency calculation decides them later.
//
// An Actor's acquired Trainings are records keyed by these ids, keeping
// the XP actually paid: the default refund, never a cost inferred later.
// Acquiring one doesn't yet change any Test or Reload Time.

export const WEAPON_TRAINING_IDS = ["basic", "infantry", "heavy", "advanced", "launcher", "longRange", "ordnance", "cannon", "melee"] as const;

export type WeaponTrainingId = (typeof WEAPON_TRAINING_IDS)[number];

export type WeaponTrainingDefinition = {
  id: WeaponTrainingId;
  // DOS100.weaponTraining.<id>
  labelKey: string;
  xpCost: number;
  types: readonly WeaponType[];
};

// Melee covers the non-knife melee weapons and Physical Shields. These are
// the Categories whose every Type is a melee weapon.
const MELEE_CATEGORIES: readonly WeaponCategory[] = ["axe", "dagger", "fist", "mace", "poleWeapon", "sword", "flexible", "poweredMelee", "shield"];
const MELEE_TYPES: readonly WeaponType[] = MELEE_CATEGORIES.flatMap((category) => WEAPON_TAXONOMY[category] as readonly WeaponType[]).filter((type) => type !== "knife");

const GROUPS: Record<WeaponTrainingId, { xpCost: number; types: readonly WeaponType[] }> = {
  basic: { xpCost: 150, types: ["pistol", "knife", "shotgun"] },
  infantry: { xpCost: 200, types: ["rifle", "carbine", "smg", "grenade"] },
  heavy: { xpCost: 200, types: ["lmg", "mg", "hmg"] },
  advanced: { xpCost: 300, types: ["energyWeapon", "railgun", "chemicalSprayer", "beam"] },
  launcher: { xpCost: 250, types: ["missileLauncher", "rocketLauncher", "grenadeLauncher"] },
  longRange: { xpCost: 150, types: ["sniperRifle"] },
  ordnance: { xpCost: 300, types: ["satchelCharge", "demolitionCharge", "ordnance", "landmine"] },
  cannon: { xpCost: 250, types: ["cannon", "mortarCannon", "autocannon", "coilgun", "energyCannon"] },
  melee: { xpCost: 150, types: MELEE_TYPES },
};

export const WEAPON_TRAININGS: readonly WeaponTrainingDefinition[] = WEAPON_TRAINING_IDS.map((id) => ({
  id,
  labelKey: `DOS100.weaponTraining.${id}`,
  ...GROUPS[id],
}));

const BY_ID = new Map(WEAPON_TRAININGS.map((training) => [training.id, training]));
const BY_TYPE = new Map(WEAPON_TRAININGS.flatMap((training) => training.types.map((type) => [type, training.id] as const)));

// Weapon Types no Training group is established for (shaped charges,
// mortar launchers, archery, slings, siege, utility, traps, biological and
// other weapons). Open questions for the proficiency calculation.
export const UNASSIGNED_WEAPON_TYPES: readonly WeaponType[] = (Object.values(WEAPON_TAXONOMY) as readonly (readonly WeaponType[])[])
  .flat()
  .filter((type) => !BY_TYPE.has(type));

export function isWeaponTrainingId(value: unknown): value is WeaponTrainingId {
  return typeof value === "string" && BY_ID.has(value as WeaponTrainingId);
}

export function weaponTraining(id: WeaponTrainingId): WeaponTrainingDefinition {
  return BY_ID.get(id)!;
}

// The Training a Weapon Type falls under, or null when none is established.
export function weaponTrainingFor(type: WeaponType): WeaponTrainingId | null {
  return BY_TYPE.get(type) ?? null;
}

// ── Acquired records ────────────────────────────────────────────────────

export type WeaponTrainingRecord = { xpCost: number };

// Keyed by Training id. A key the registry doesn't know (data from a
// later version, a hand edit) is kept as stored but never presented.
export type WeaponTrainings = Record<string, WeaponTrainingRecord>;

export type AcquiredWeaponTraining = { id: WeaponTrainingId; labelKey: string; xpCost: number };

// Acquired Trainings in registry order.
export function acquiredWeaponTrainings(records: WeaponTrainings): AcquiredWeaponTraining[] {
  return WEAPON_TRAININGS.flatMap((training) => {
    const record = records[training.id];
    return record ? [{ id: training.id, labelKey: training.labelKey, xpCost: record.xpCost }] : [];
  });
}

// The Trainings still available to purchase, in registry order.
export function unpurchasedWeaponTrainings(records: WeaponTrainings): WeaponTrainingDefinition[] {
  return WEAPON_TRAININGS.filter((training) => records[training.id] === undefined);
}

export function weaponTrainingsField(): foundry.data.fields.TypedObjectField {
  const { TypedObjectField, SchemaField, NumberField } = foundry.data.fields;
  return new TypedObjectField(
    new SchemaField({
      xpCost: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0 }),
    }),
    { required: true, initial: {} },
  );
}
