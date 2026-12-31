// One representative Combat-tab Actor, for the Combat context's unit tests
// and the browser render of combat.hbs: an equipped rifle fed by a
// detachable Magazine, compatible, empty, stored and elsewhere-installed
// Magazines and an incompatible one, carried, stored and uncarried
// Weapons, Natural and Other Attacks, Armor and Natural Armor, two
// same-named DR sources, an exclusive shield and an Overshield, and
// Trainings.
import type { PcSource } from "../../actors/pc.js";
import { emptyAdvances } from "../../advances.js";
import { CHARACTERISTIC_IDS } from "../../characteristic.js";
import type { ActionData } from "../../items/action.js";
import { ammo, loaded } from "../../inventory/test-fixtures.js";
import type { CollectableItem } from "../../derivation/collect.js";
import { preparePc } from "../../derivation/prepare-pc.js";
import { active, blankPcSource, change, physicalView, view } from "../../derivation/test-items.js";
import { type CombatText, combatContext } from "./combat-context.js";

export const BODY = {
  head: { type: "head", label: "Head", placement: "none", order: 0 },
  torso: { type: "torso", label: "", placement: "none", order: 0 },
  leftArm: { type: "arm", label: "Left Arm", placement: "left", order: 0 },
};

export const attackAction = (type: ActionData["type"], extra: Record<string, unknown> = {}): ActionData =>
  ({
    name: type,
    type,
    range: { type: "weapon" },
    attack: { held: "default", characteristic: type === "rangedAttack" ? "wfr" : "wfm", bonus: "", critical: { success: 0, failure: 0 } },
    damage: { dice: { count: "2", die: "d10" }, base: "15", pierce: "5", types: ["piercing"], specialDamageBonus: "0" },
    specialRules: {},
    ...extra,
  }) as unknown as ActionData;

export const fmj = ammo("fmj", "FMJ", 40, { abbreviation: "FMJ", caliber: "7.62" });
export const ap = ammo("ap", "AP", 0, { abbreviation: "AP", caliber: "7.62" });

export const magazine = (id: string, storage: ReturnType<typeof loaded> | { type: "battery"; value: number } | { type: "tank"; ammunition: null; value: number }, extra: { family?: string; in?: string } = {}) =>
  physicalView(id, "magazine", {
    name: `Magazine ${id}`,
    in: extra.in ?? null,
    system: { nickname: "", family: extra.family ?? "ma5", caliber: "7.62", capacity: 36, storage, reloadTimeOverride: null, attackOverrides: {} },
  });

export const weapon = (id: string, options: { equipped?: boolean; carried?: boolean; in?: string; magazineId?: string | null; name?: string; nickname?: string; ammunition?: Record<string, unknown> } = {}) =>
  physicalView(id, "weapon", {
    name: options.name ?? id,
    equipped: options.equipped ?? false,
    carried: options.carried ?? true,
    in: options.in ?? null,
    system: {
      nickname: options.nickname ?? "",
      faction: "UNSC",
      classification: { category: "firearm", type: "rifle" },
      breakpoints: { value: 150, max: 200 },
      range: { optimal: { min: "20", max: "80" }, reach: null },
      ammunition: options.ammunition ?? { type: "detachable", families: ["ma5"], caliber: "7.62", magazineId: options.magazineId ?? null },
      reloadTime: { type: "time", base: "4" },
      materials: [],
      attackProperties: [],
      actions: {
        pinned: false,
        items: {
          [`${id}-shoot`]: attackAction("rangedAttack", { specialRules: { headshot: { mode: "override" } } }),
          [`${id}-butt`]: attackAction("meleeAttack", { damage: { dice: { count: "1", die: "d5" }, base: "3", pierce: "0", types: ["bludgeoning"], specialDamageBonus: "0" } }),
        },
      },
    },
  });

// A stack of throwing knives, thrown or stabbed with.
export const knives = (quantity: number, equipped: boolean) =>
  physicalView("knives", "weapon", {
    name: "Knives",
    equipped,
    system: {
      nickname: "",
      faction: "",
      stacking: { type: "stack", quantity },
      classification: { category: "dagger", type: "knife" },
      breakpoints: { value: 100, max: 100 },
      range: { optimal: null, reach: "0" },
      ammunition: { type: "none" },
      reloadTime: null,
      materials: [],
      attackProperties: [],
      actions: {
        pinned: false,
        items: {
          "knives-throw": attackAction("thrownAttack", { name: "Throw", range: { type: "meters", value: "20" } }),
          "knives-stab": attackAction("meleeAttack", { name: "Stab" }),
        },
      },
    },
  });

// A loose stack as a prepared physical Item: its authored fields, with the
// derived totals beside its bases.
export function looseAmmunition(stack: typeof fmj): CollectableItem {
  const base = stack.system.weight.actual.base;
  const weight = { actual: { base, total: base * stack.system.quantity }, felt: { base, total: base * stack.system.quantity } };
  return physicalView(stack.id, "ammunition", { name: stack.name, system: { ...stack.system, weight, price: { base: stack.system.price.base, total: 0 } } });
}

export function combatActor(): CollectableItem[] {
  return [
    active("race", "race", {
      name: "Human",
      system: { advances: emptyAdvances(), baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 40])), baseSize: "normal", bodyLocations: BODY },
      changes: [change("naturalArmor", "2")],
    }),
    // Two sources sharing a name stay apart in the DR breakdown.
    active("hard1", "trait", { name: "Hardened", changes: [change("allDamageResistance", "1")] }),
    active("hard2", "trait", { name: "Hardened", changes: [change("allTorsoDamageResistance", "2")] }),
    active("bubble", "trait", { name: "Bubble", system: { energyShield: { stacking: "stackable", integrity: 20, rechargeDelay: 3, rechargeRate: 5 } } }),
    active("claws", "trait", { name: "Claws", system: { actions: { pinned: false, items: { claw: attackAction("naturalAttack", { range: { type: "melee", reach: "0" } }) } } } }),
    active("psi", "trait", { name: "Psionics", system: { actions: { pinned: false, items: { blast: attackAction("rangedAttack", { range: { type: "meters", value: "20" } }) } } } }),
    view("dormant", "trait", { name: "Dormant", system: { active: false, actions: { pinned: false, items: { bite: attackAction("naturalAttack", { range: { type: "melee", reach: "0" } }) } } } }),
    physicalView("vest", "armor", {
      name: "Vest",
      equipped: true,
      system: {
        protection: { chest: { location: BODY.torso, rating: { piercing: 10, slashing: 8, bludgeoning: 0 }, permutationHardpoints: 0 } },
        energyShield: { stacking: "exclusive", integrity: 60, rechargeDelay: 2, rechargeRate: 15 },
      },
    }),
    physicalView("pack", "container", { name: "Pack", equipped: true }),
    weapon("rifle", { equipped: true, magazineId: "magA", nickname: "Bessie" }),
    weapon("carbine", { magazineId: "magC" }),
    weapon("pistol", { in: "pack" }),
    weapon("sword", { carried: false }),
    magazine("magA", loaded([[ap, 1], [fmj, 3]], [[ap, 1], [fmj, 3]])),
    magazine("magB", loaded([])),
    magazine("magC", loaded([[fmj, 10]])),
    magazine("magD", loaded([]), { family: "other" }),
    magazine("magE", loaded([[fmj, 5]]), { in: "pack" }),
    looseAmmunition(fmj),
    looseAmmunition(ap),
  ];
}

export const combatSource = (overrides: Partial<PcSource> = {}): PcSource =>
  blankPcSource({
    weaponTrainings: { melee: { xpCost: 150 }, basic: { xpCost: 0 } },
    factionTrainings: { UNSC: { name: "UNSC", xpCost: 50 } },
    energyShields: { primarySourceId: "vest", sources: { vest: { integrity: 40, remainingDelay: 1 }, bubble: { integrity: 10, remainingDelay: 0 } } },
    ...overrides,
  });

// The prepared Actor and its Combat context, as the sheet builds them.
export function combatFixture(text: CombatText, expanded: string[] = [], items = combatActor(), overrides: Partial<PcSource> = {}, unfinished: Record<string, string> = {}) {
  const source = combatSource(overrides);
  const run = preparePc({ items, source });
  const context = combatContext(
    {
      collection: run.collection,
      attacks: run.attacks,
      weapons: run.weapons,
      damageResistance: run.damageResistance,
      energyShields: run.energyShields,
      weaponTrainings: source.weaponTrainings,
      factionTrainings: source.factionTrainings,
      unfinished: new Map(Object.entries(unfinished)),
      expanded: new Set(expanded),
    },
    text,
  );
  return { run, context };
}
