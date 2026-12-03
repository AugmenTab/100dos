import { calibersMatch, type Caliber } from "./caliber.js";
import { type MagazineFamilyId, normalizeFamily } from "./magazine-family.js";
import { type AmmunitionStorage, type StorageType, isStorageType } from "./storage.js";

// What an authored Weapon needs to instantiate its internal Magazine when
// it is acquired. The instantiated Magazine is an ordinary Actor-owned
// Magazine document, locked to the Weapon.
export type InternalMagazineDefinition = {
  name: string;
  caliber: Caliber;
  capacity: number;
  storageType: StorageType;
};

// The Weapon's ammunition configuration. On an Actor-owned Weapon,
// `magazineId` is the one authoritative installation link to a sibling
// Magazine document; which Weapon a Magazine is in is derived from it,
// never stored on the Magazine. An internal-storage world Weapon (or one
// not yet reconciled) has a null `magazineId` and instantiates its
// Magazine from `magazine` when it lands on an Actor.
export type WeaponAmmunition =
  | { type: "none" }
  | { type: "internal"; magazineId: string | null; magazine: InternalMagazineDefinition }
  | { type: "detachable"; families: MagazineFamilyId[]; caliber: Caliber; magazineId: string | null };

export type WeaponAmmunitionType = WeaponAmmunition["type"];

export const WEAPON_AMMUNITION_TYPES: Record<WeaponAmmunitionType, string> = {
  none: "DOS100.weapon.ammunition.types.none",
  internal: "DOS100.weapon.ammunition.types.internal",
  detachable: "DOS100.weapon.ammunition.types.detachable",
};

export const DEFAULT_INTERNAL_MAGAZINE: InternalMagazineDefinition = {
  name: "",
  caliber: "",
  capacity: 1,
  storageType: "magazine",
};

export function defaultWeaponAmmunition(type: WeaponAmmunitionType): WeaponAmmunition {
  switch (type) {
    case "internal":
      return { type, magazineId: null, magazine: { ...DEFAULT_INTERNAL_MAGAZINE } };
    case "detachable":
      return { type, families: [], caliber: "", magazineId: null };
    default:
      return { type: "none" };
  }
}

export function installedMagazineId(ammunition: WeaponAmmunition): string | null {
  return ammunition.type === "none" ? null : ammunition.magazineId;
}

export function weaponAmmunitionErrors(value: unknown, path = "ammunition"): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const { type, ...fields } = value as Record<string, unknown>;
  const keys = Object.keys(fields).sort().join(",");
  const errors: string[] = [];
  const magazineId = fields["magazineId"];
  const idOk = magazineId === null || (typeof magazineId === "string" && magazineId !== "");
  switch (type) {
    case "none":
      if (keys !== "") errors.push(`${path} for none has no other fields`);
      break;
    case "internal": {
      if (keys !== "magazine,magazineId") errors.push(`${path} for internal must have exactly: magazine, magazineId`);
      if (!idOk) errors.push(`${path}.magazineId must be an id or null`);
      const magazine = fields["magazine"] as Record<string, unknown> | null | undefined;
      if (!magazine || typeof magazine !== "object") {
        errors.push(`${path}.magazine must be an object`);
        break;
      }
      if (typeof magazine["name"] !== "string") errors.push(`${path}.magazine.name must be a string`);
      if (typeof magazine["caliber"] !== "string") errors.push(`${path}.magazine.caliber must be a string`);
      if (typeof magazine["capacity"] !== "number" || !Number.isInteger(magazine["capacity"]) || magazine["capacity"] < 1) {
        errors.push(`${path}.magazine.capacity must be a positive integer`);
      }
      if (!isStorageType(magazine["storageType"])) errors.push(`${path}.magazine.storageType is invalid`);
      break;
    }
    case "detachable":
      if (keys !== "caliber,families,magazineId") errors.push(`${path} for detachable must have exactly: caliber, families, magazineId`);
      if (!idOk) errors.push(`${path}.magazineId must be an id or null`);
      if (typeof fields["caliber"] !== "string") errors.push(`${path}.caliber must be a string`);
      if (!Array.isArray(fields["families"]) || !fields["families"].every((f) => typeof f === "string" && f.trim() !== "")) {
        errors.push(`${path}.families must be a list of family identifiers`);
      }
      break;
    default:
      errors.push(`${path}.type is invalid`);
  }
  return errors;
}

// Parses an authored, comma- or newline-separated family list into
// distinct, trimmed identifiers in authored order.
export function parseFamilies(text: string): MagazineFamilyId[] {
  const seen = new Set<string>();
  const result: MagazineFamilyId[] = [];
  for (const part of text.split(/[,\n]/u)) {
    const family = part.trim();
    if (family === "" || seen.has(normalizeFamily(family))) continue;
    seen.add(normalizeFamily(family));
    result.push(family);
  }
  return result;
}

// ── Compatibility ────────────────────────────────────────────────────────

export type MagazineLike = {
  id: string;
  system: { family: MagazineFamilyId; caliber: Caliber; storage: AmmunitionStorage };
};

export type CompatibilityReason =
  | "noAmmunition"
  | "internal"
  | "family"
  | "caliber";

export const COMPATIBILITY_REASONS: Record<CompatibilityReason, string> = {
  noAmmunition: "DOS100.workbench.reasons.noAmmunition",
  internal: "DOS100.workbench.reasons.internal",
  family: "DOS100.workbench.reasons.family",
  caliber: "DOS100.workbench.reasons.caliber",
};

// Whether a detachable Magazine fits a Weapon, by family and Caliber only
// (installation state is checked by the operation planners). Capacity,
// name, and Tags never decide compatibility.
export function magazineIncompatibility(weapon: WeaponAmmunition, magazine: MagazineLike): CompatibilityReason | null {
  if (weapon.type === "none") return "noAmmunition";
  if (weapon.type === "internal") return "internal";
  const family = normalizeFamily(magazine.system.family);
  if (family === "" || !weapon.families.some((f) => normalizeFamily(f) === family)) return "family";
  if (!calibersMatch(magazine.system.caliber, weapon.caliber)) return "caliber";
  return null;
}

// ── Lifecycle helpers ────────────────────────────────────────────────────

// Creation data for the internal Magazine of a Weapon, from its definition.
export function internalMagazineCreateData(weaponName: string, definition: InternalMagazineDefinition): {
  name: string;
  type: "magazine";
  system: Record<string, unknown>;
} {
  return {
    name: definition.name.trim() || weaponName,
    type: "magazine",
    system: {
      caliber: definition.caliber,
      capacity: definition.capacity,
      storage: definition.storageType === "battery"
        ? { type: "battery", value: 0 }
        : definition.storageType === "tank"
          ? { type: "tank", ammunition: null, value: 0 }
          : { type: definition.storageType, ammunition: {}, sequence: [], pattern: null },
      carried: true,
      equipped: false,
    },
  };
}

// The Weapon that has a Magazine installed (detachable) or locked
// (internal), derived from the Weapons' links.
export function weaponHolding<W extends { id: string; system: { ammunition: WeaponAmmunition } }>(
  weapons: Iterable<W>,
  magazineId: string,
): W | null {
  for (const weapon of weapons) if (installedMagazineId(weapon.system.ammunition) === magazineId) return weapon;
  return null;
}

export type LinkReconciliation = "keep" | "clear" | "instantiate";

// What a newly created Weapon must do about its Magazine link, given its
// siblings on the Actor. A link is only kept when it names an existing
// Magazine that no *other* Weapon links — so a duplicated Weapon never
// shares its original's Magazine. A detachable Weapon with a dangling or
// shared link starts empty; an internal-storage Weapon instantiates its
// own locked Magazine from its definition.
export function reconcileWeaponLink(
  weaponId: string,
  ammunition: WeaponAmmunition,
  siblings: { id: string; type: string; system: unknown }[],
): LinkReconciliation {
  if (ammunition.type === "none") return "keep";
  const id = ammunition.magazineId;
  const exists = id !== null && siblings.some((item) => item.id === id && item.type === "magazine");
  const shared = id !== null && siblings.some(
    (item) => item.id !== weaponId && item.type === "weapon" && installedMagazineId((item.system as { ammunition: WeaponAmmunition }).ammunition) === id,
  );
  const valid = exists && !shared;
  if (ammunition.type === "detachable") return id === null || valid ? "keep" : "clear";
  return valid ? "keep" : "instantiate";
}

// Every Weapon linking each Magazine id. More than one entry for an id is
// a corrupted state the system repairs rather than trusts.
export function magazineLinks<W extends { id: string; system: { ammunition: WeaponAmmunition } }>(weapons: Iterable<W>): Map<string, W[]> {
  const links = new Map<string, W[]>();
  for (const weapon of weapons) {
    const id = installedMagazineId(weapon.system.ammunition);
    if (id === null) continue;
    links.set(id, [...(links.get(id) ?? []), weapon]);
  }
  return links;
}
