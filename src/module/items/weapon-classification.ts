// The canonical Weapon Category → Weapon Type mapping. It is the single
// source for the classification types, schema validation, the localized
// dependent selectors, and future classification-based mechanics
// (Weapon Training, modification compatibility).
export const WEAPON_TAXONOMY = {
  axe: ["axe", "pick", "scythe", "sickle"],
  dagger: ["dagger", "knife", "concealable"],
  firearm: [
    "pistol",
    "shotgun",
    "rifle",
    "carbine",
    "smg",
    "lmg",
    "mg",
    "hmg",
    "sniperRifle",
    "railgun",
    "energyWeapon",
    "beam",
    "chemicalSprayer",
    "grenadeLauncher",
    "rocketLauncher",
    "missileLauncher",
    "mortarLauncher",
  ],
  fist: ["fistWeapon"],
  mace: ["mace", "staff", "hammer", "club"],
  poleWeapon: ["polearm", "spear"],
  sword: ["sword"],
  flexible: ["flail", "whip", "chainWeapon"],
  archery: ["bow", "crossbow"],
  otherProjectile: ["sling", "blowgun"],
  grenade: ["grenade"],
  ordnance: ["satchelCharge", "demolitionCharge", "shapedCharge", "landmine", "ordnance"],
  cannon: ["cannon", "mortarCannon", "autocannon", "coilgun", "energyCannon"],
  siege: ["siegeWeapon"],
  shield: ["physicalShield"],
  poweredMelee: ["chainsaw", "saw"],
  utility: ["shovel", "taser"],
  trap: ["trap"],
  biological: ["biologicalWeapon"],
  other: ["other"],
} as const;

type Taxonomy = typeof WEAPON_TAXONOMY;

export type WeaponCategory = keyof Taxonomy;

export type WeaponTypeOf<C extends WeaponCategory> = Taxonomy[C][number];

export type WeaponType = WeaponTypeOf<WeaponCategory>;

// A Category with one of its own Types — never an invalid combination.
export type WeaponClassification = { [C in WeaponCategory]: { category: C; type: WeaponTypeOf<C> } }[WeaponCategory];

export const WEAPON_CATEGORIES = Object.keys(WEAPON_TAXONOMY) as WeaponCategory[];

export const DEFAULT_WEAPON_CLASSIFICATION: WeaponClassification = { category: "firearm", type: "pistol" };

export function weaponCategoryLabel(category: WeaponCategory): string {
  return `DOS100.weapon.category.${category}`;
}

export function weaponTypeLabel(type: WeaponType): string {
  return `DOS100.weapon.type.${type}`;
}

export function isWeaponCategory(value: unknown): value is WeaponCategory {
  return typeof value === "string" && Object.hasOwn(WEAPON_TAXONOMY, value);
}

export function weaponTypesFor(category: WeaponCategory): readonly WeaponType[] {
  return WEAPON_TAXONOMY[category];
}

export function isWeaponClassification(value: unknown): value is WeaponClassification {
  if (value === null || typeof value !== "object") return false;
  const { category, type } = value as { category?: unknown; type?: unknown };
  return isWeaponCategory(category) && (weaponTypesFor(category) as readonly unknown[]).includes(type);
}

// The classification after choosing a Category: the current Type is kept
// when the new Category also has it, otherwise the Category's first Type.
export function changeWeaponCategory(current: WeaponClassification, category: WeaponCategory): WeaponClassification {
  const types = weaponTypesFor(category);
  const type = (types as readonly string[]).includes(current.type) ? current.type : types[0]!;
  return { category, type } as WeaponClassification;
}

// The classification after choosing a Type within the current Category; an
// invalid Type leaves it unchanged.
export function changeWeaponType(current: WeaponClassification, type: string): WeaponClassification {
  return (weaponTypesFor(current.category) as readonly string[]).includes(type)
    ? ({ category: current.category, type } as WeaponClassification)
    : current;
}

export function weaponClassificationErrors(value: unknown, path: string): string[] {
  if (value === null || typeof value !== "object") return [`${path} must be an object`];
  const { category, type, ...rest } = value as Record<string, unknown>;
  if (!isWeaponCategory(category)) return [`${path}.category is invalid`];
  const errors: string[] = [];
  if (!(weaponTypesFor(category) as readonly unknown[]).includes(type)) errors.push(`${path}.type ${String(type)} is not a ${category} type`);
  if (Object.keys(rest).length > 0) errors.push(`${path} has unexpected fields`);
  return errors;
}
