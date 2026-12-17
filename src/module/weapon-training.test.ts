import { describe, expect, it } from "vitest";
import { WEAPON_TAXONOMY, type WeaponType } from "./items/weapon-classification.js";
import {
  UNASSIGNED_WEAPON_TYPES,
  WEAPON_TRAININGS,
  acquiredWeaponTrainings,
  isWeaponTrainingId,
  unpurchasedWeaponTrainings,
  weaponTraining,
  weaponTrainingFor,
} from "./weapon-training.js";

describe("the Weapon Training registry", () => {
  it("holds the nine standard groups at their CU1 costs", () => {
    expect(WEAPON_TRAININGS.map((t) => [t.id, t.xpCost])).toEqual([
      ["basic", 150], ["infantry", 200], ["heavy", 200], ["advanced", 300], ["launcher", 250],
      ["longRange", 150], ["ordnance", 300], ["cannon", 250], ["melee", 150],
    ]);
    expect(weaponTraining("launcher").labelKey).toBe("DOS100.weaponTraining.launcher");
    expect(isWeaponTrainingId("melee")).toBe(true);
    expect(isWeaponTrainingId("Melee")).toBe(false);
  });

  it("covers only Types from the Weapon taxonomy, each in at most one group", () => {
    const all = new Set<string>(Object.values(WEAPON_TAXONOMY).flat());
    const covered = WEAPON_TRAININGS.flatMap((t) => t.types);
    expect(covered.every((type) => all.has(type))).toBe(true);
    expect(new Set(covered).size).toBe(covered.length);
  });

  it("maps the table's Types", () => {
    const cases: [WeaponType, string][] = [
      ["pistol", "basic"], ["knife", "basic"], ["shotgun", "basic"],
      ["grenade", "infantry"], ["smg", "infantry"],
      ["hmg", "heavy"], ["beam", "advanced"], ["grenadeLauncher", "launcher"], ["sniperRifle", "longRange"],
      ["demolitionCharge", "ordnance"], ["landmine", "ordnance"], ["energyCannon", "cannon"],
    ];
    for (const [type, training] of cases) expect(weaponTrainingFor(type), type).toBe(training);
  });

  it("puts non-knife melee weapons and Physical Shields under Melee", () => {
    for (const type of ["dagger", "concealable", "sword", "axe", "spear", "whip", "fistWeapon", "chainsaw", "physicalShield"] as WeaponType[]) {
      expect(weaponTrainingFor(type), type).toBe("melee");
    }
  });

  it("leaves Types whose membership isn't established unassigned rather than guessing", () => {
    for (const type of ["shapedCharge", "mortarLauncher", "bow", "sling", "siegeWeapon", "shovel", "taser", "trap", "biologicalWeapon", "other"] as WeaponType[]) {
      expect(weaponTrainingFor(type), type).toBeNull();
      expect(UNASSIGNED_WEAPON_TYPES).toContain(type);
    }
  });
});

describe("acquired Weapon Training", () => {
  it("is presented in registry order with what was paid, ignoring unknown keys", () => {
    const records = { melee: { xpCost: 0 }, basic: { xpCost: 150 }, retired: { xpCost: 5 } };
    expect(acquiredWeaponTrainings(records)).toEqual([
      { id: "basic", labelKey: "DOS100.weaponTraining.basic", xpCost: 150 },
      { id: "melee", labelKey: "DOS100.weaponTraining.melee", xpCost: 0 },
    ]);
  });

  it("leaves only the unpurchased Trainings to buy", () => {
    expect(unpurchasedWeaponTrainings({}).length).toBe(9);
    expect(unpurchasedWeaponTrainings({ basic: { xpCost: 0 } }).map((t) => t.id)).not.toContain("basic");
    const all = Object.fromEntries(WEAPON_TRAININGS.map((t) => [t.id, { xpCost: 0 }]));
    expect(unpurchasedWeaponTrainings(all)).toEqual([]);
  });
});
