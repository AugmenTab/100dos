// A stable, authored mechanical identifier for which Weapons accept a
// Magazine ("halo.ma5"). Unlike Caliber it may be namespaced; there is no
// built-in list of families.
export type MagazineFamilyId = string;

// Normalizes a family identifier for comparison: identifiers are authored
// and stable, so only surrounding whitespace and case are ignored.
export function normalizeFamily(family: MagazineFamilyId): string {
  return family.trim().toLowerCase();
}
