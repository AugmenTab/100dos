import type { WeaponClassification, WeaponType } from "./weapon-classification.js";

// A Weapon's inherent wielding classification. Distinct from its effective
// classification after Actor adjustments, and from the hands actually used
// for a given Attack (both deferred).
export type WieldingType = "dualWield" | "oneHanded" | "twoHanded" | "heavy";

export const WIELDING_TYPES: Record<WieldingType, string> = {
  dualWield: "DOS100.weapon.wielding.dualWield",
  oneHanded: "DOS100.weapon.wielding.oneHanded",
  twoHanded: "DOS100.weapon.wielding.twoHanded",
  heavy: "DOS100.weapon.wielding.heavy",
};

export function isWieldingType(value: unknown): value is WieldingType {
  return typeof value === "string" && Object.hasOwn(WIELDING_TYPES, value);
}

// ── Rails ────────────────────────────────────────────────────────────────

// Available Rail slot capacity at each mounting location. Zero is no
// capacity at that location; a Weapon with no Rail system has `rails: null`.
export type WeaponRails = {
  upper: number;
  lower: number;
  left: number;
  right: number;
};

export type RailLocation = keyof WeaponRails;

export const RAIL_LOCATIONS: RailLocation[] = ["upper", "lower", "left", "right"];

export const EMPTY_RAILS: WeaponRails = { upper: 0, lower: 0, left: 0, right: 0 };

// Mythic 7.0 p. 143: slots per mounting location by wielding classification.
export const RAIL_SLOTS_BY_WIELDING: Record<WieldingType, number> = {
  dualWield: 1,
  oneHanded: 1,
  twoHanded: 2,
  heavy: 2,
};

// Mythic 7.0 p. 143: which locations a Weapon Type mounts Rails on. Where
// the book offers "Left or Right", one side is suggested (left); the
// author decides. Types the table doesn't list get no suggestion.
const RAIL_LOCATIONS_BY_TYPE: Partial<Record<WeaponType, RailLocation[]>> = {
  pistol: ["upper"],
  smg: ["upper"],
  rifle: ["upper", "lower", "left"],
  carbine: ["upper", "lower", "left"],
  lmg: ["upper", "lower", "left"],
  shotgun: ["upper", "lower", "left"],
  sniperRifle: ["upper", "lower"],
  railgun: ["upper", "lower"],
  mg: ["upper", "left", "right"],
  hmg: ["upper", "left", "right"],
  grenadeLauncher: ["left"],
  rocketLauncher: ["left"],
  missileLauncher: ["left"],
  beam: ["lower"],
  energyWeapon: ["lower"],
  chemicalSprayer: ["lower"],
};

// The suggested Rail configuration for a classification and wielding, or
// null when the rules suggest none. Only ever offered as an authoring
// default: the authored Rails are authoritative, and changing classification
// never rewrites them.
export function suggestedRails(classification: WeaponClassification, wielding: WieldingType): WeaponRails | null {
  const locations = RAIL_LOCATIONS_BY_TYPE[classification.type];
  if (!locations) return null;
  const slots = RAIL_SLOTS_BY_WIELDING[wielding];
  const rails = { ...EMPTY_RAILS };
  for (const location of locations) rails[location] = slots;
  return rails;
}
