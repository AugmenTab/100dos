import { describe, expect, it } from "vitest";
import { detachable, loaded } from "../inventory/test-fixtures.js";
import {
  type WeaponAmmunition,
  internalMagazineCreateData,
  magazineIncompatibility,
  parseFamilies,
  reconcileWeaponLink,
  weaponAmmunitionErrors,
} from "./weapon-ammunition.js";

const internal = (magazineId: string | null): WeaponAmmunition => ({ type: "internal", magazineId, magazine: { name: "", caliber: "12 gauge", capacity: 6, storageType: "tube" } });
const mag = (family: string, caliber: string) => ({ id: "m", system: { family, caliber, storage: loaded([]) } });

describe("magazineIncompatibility", () => {
  it("accepts a matching family and Caliber, regardless of spelling", () => {
    expect(magazineIncompatibility(detachable(null, ["STANAG"], "5.56x45mm"), mag(" stanag ", "5.56 × 45"))).toBeNull();
  });

  it("names the first mismatch", () => {
    expect(magazineIncompatibility(detachable(null), mag("drum", "9mm"))).toBe("family");
    expect(magazineIncompatibility(detachable(null), mag("stanag", "10mm"))).toBe("caliber");
    expect(magazineIncompatibility(detachable(null), mag("", "9mm"))).toBe("family");
    expect(magazineIncompatibility(internal(null), mag("stanag", "9mm"))).toBe("internal");
  });
});

describe("reconcileWeaponLink", () => {
  const magazineItem = { id: "m", type: "magazine", system: {} };

  it("keeps a valid exclusive link", () => {
    expect(reconcileWeaponLink("w", detachable("m"), [magazineItem])).toBe("keep");
    expect(reconcileWeaponLink("w", internal("m"), [magazineItem])).toBe("keep");
  });

  it("clears a detachable link that dangles or is shared", () => {
    expect(reconcileWeaponLink("w", detachable("gone"), [magazineItem])).toBe("clear");
    const original = { id: "w1", type: "weapon", system: { ammunition: detachable("m") } };
    expect(reconcileWeaponLink("w2", detachable("m"), [magazineItem, original])).toBe("clear");
  });

  it("gives a duplicated internal-storage Weapon its own Magazine", () => {
    const original = { id: "w1", type: "weapon", system: { ammunition: internal("m") } };
    expect(reconcileWeaponLink("w2", internal("m"), [magazineItem, original])).toBe("instantiate");
    expect(reconcileWeaponLink("w", internal(null), [])).toBe("instantiate");
  });

  it("leaves an unlinked detachable Weapon alone", () => {
    expect(reconcileWeaponLink("w", detachable(null), [])).toBe("keep");
  });
});

describe("internalMagazineCreateData", () => {
  it("builds an empty Magazine of the defined storage, named after the Weapon by default", () => {
    const data = internalMagazineCreateData("Shotgun", { name: "", caliber: "12 gauge", capacity: 6, storageType: "tube" });
    expect(data).toMatchObject({ name: "Shotgun", type: "magazine", system: { capacity: 6, storage: { type: "tube", sequence: [] } } });
  });
});

describe("validation and parsing", () => {
  it("validates each variant", () => {
    expect(weaponAmmunitionErrors({ type: "none" })).toEqual([]);
    expect(weaponAmmunitionErrors(detachable(null))).toEqual([]);
    expect(weaponAmmunitionErrors(internal(null))).toEqual([]);
    expect(weaponAmmunitionErrors({ type: "none", magazineId: "x" })).not.toEqual([]);
    expect(weaponAmmunitionErrors({ type: "bogus" })).not.toEqual([]);
  });

  it("parses families, keeping authored spelling and dropping normalized duplicates", () => {
    expect(parseFamilies(" STANAG, drum ,, stanag")).toEqual(["STANAG", "drum"]);
  });
});
