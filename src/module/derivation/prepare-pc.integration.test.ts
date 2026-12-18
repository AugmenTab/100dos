import { describe, expect, it } from "vitest";
import type { PcSource } from "../actors/pc.js";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import type { ActionData } from "../items/action.js";
import { preparePc } from "./prepare-pc.js";
import { notesForTest } from "./skills.js";
import { active, change, countingIterable, landOnly, note, physicalView, view } from "./test-items.js";
import type { CollectableItem } from "./collect.js";
import { blankStatisticFormulas } from "../statistic-formulas.js";
import { healthyMedical } from "../medical.js";

// One representative character through every stage, and the bounds the
// whole run keeps as the inventory grows.

const lineup = (values: Partial<Record<string, number>>) => Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, values[id] ?? 40]));

// A centaur-like anatomy: no humanoid assumptions anywhere.
const BODY = {
  head: { type: "head", label: "Head", placement: "none", order: 0 },
  torso: { type: "torso", label: "Torso", placement: "none", order: 0 },
  frontLeftLeg: { type: "leg", label: "Front Left Leg", placement: "left", order: 0 },
  frontRightLeg: { type: "leg", label: "Front Right Leg", placement: "right", order: 0 },
  rearLeftLeg: { type: "leg", label: "Rear Left Leg", placement: "left", order: 1 },
  rearRightLeg: { type: "leg", label: "Rear Right Leg", placement: "right", order: 1 },
};

// `legacyName` is a retired attack-level name, as an old world may hold it.
const attack = (id: string, type: ActionData["type"], characteristic: "wfr" | "wfm", bonus = "", legacyName?: string): Record<string, ActionData> => ({
  [id]: { name: id, type, attack: { ...(legacyName === undefined ? {} : { name: legacyName }), held: "default", characteristic, bonus, critical: { success: 0, failure: 0 } } } as unknown as ActionData,
});

function representative(): CollectableItem[] {
  return [
    active("race", "race", {
      name: "Plainsrunner",
      system: { advances: emptyAdvances(), baseCharacteristics: lineup({ tou: 50, agi: 45, wfr: 35, wfm: 45 }), baseMythicCharacteristics: { str: 1, tou: 1, agi: null }, baseSize: "large", bodyLocations: BODY },
    }),
    active("soldier", "soldierType", { name: "Scout", system: { advances: { ...emptyAdvances(), per: 1 } } }),
    active("template", "template", { name: "Veteran", system: { advances: { ...emptyAdvances(), wfr: 2 } } }),
    active("keen", "trait", {
      name: "Keen",
      changes: [change("allSkills", "5"), change("rangedAttacks", "5"), change("energyShieldIntegrity", "20")],
      notes: [note("allAttacks", "+10 against prey")],
      // A stackable shield alongside the primary: an Overshield, untouched
      // by the Actor's shield Changes, even its own Item's.
      system: { energyShield: { stacking: "stackable", integrity: 25, rechargeDelay: 1, rechargeRate: 5 } },
    }),
    view("dormant", "trait", { name: "Dormant", system: { active: false, energyShield: { stacking: "overshieldOnly", integrity: 50, rechargeDelay: 0, rechargeRate: 0 } }, changes: [change("allSkills", "50")] }),
    physicalView("barding", "armor", { name: "Barding", equipped: true, actual: 20, felt: 10, system: { energyShield: { stacking: "exclusive", integrity: 80, rechargeDelay: 3, rechargeRate: 15 }, protection: {
      chest: { location: BODY.torso, rating: { piercing: 12, slashing: 18, bludgeoning: 9 }, permutationHardpoints: 0 },
      fl: { location: BODY.frontLeftLeg, rating: { piercing: 4, slashing: 4, bludgeoning: 4 }, permutationHardpoints: 0 },
    } } }),
    physicalView("rifle", "weapon", { name: "MA5", equipped: true, actual: 4, system: { nickname: "Bessie", actions: { pinned: false, items: attack("shoot", "rangedAttack", "wfr", "@per.mod", "Attack") } } }),
    physicalView("blade", "weapon", { name: "Blade", equipped: false, actual: 1, system: { actions: { pinned: false, items: attack("slash", "meleeAttack", "wfm") } } }),
    physicalView("pack", "container", { name: "Pack", equipped: true, actual: 2 }),
    physicalView("pouch", "container", { name: "Pouch", in: "pack", actual: 0.5 }),
    physicalView("rations", "gear", { name: "Rations", in: "pouch", actual: 3 }),
    // An exhausted stack: weighs nothing, offers nothing.
    physicalView("flare", "gear", { name: "Flare", actual: 0, equipped: true, system: { stacking: { type: "stack", quantity: 0 }, actions: { pinned: false, items: attack("throw", "thrownAttack", "wfm") } } }),
  ];
}

const authored = (): PcSource => ({
  xp: { ledger: [{ id: "x1", type: "reward", description: "Session 1", value: 1000, recordedBy: null, worldTime: null, realTime: 0 }] },
  finances: { ledger: [] },
  characteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource,
  mythicAdvances: { str: 0, tou: 0, agi: 0 },
  languages: {},
  weaponTrainings: {},
  factionTrainings: {},
  senses: { selected: null },
  wounds: { value: 20, temp: 0, upgrades: 0 },
  fatigue: { value: 0 },
  luck: { value: 0, purchased: 0, burnt: 0 },
  movement: landOnly(),
  bodyState: { race: { rearRightLeg: { condition: "lost", bone: "none", splinted: false }, frontLeftLeg: { condition: "broken", bone: "fracture", splinted: true } } },
  armorAssignments: {},
  medical: healthyMedical(),
  energyShields: { primarySourceId: "barding", sources: { barding: { integrity: 45, remainingDelay: 2 }, keen: { integrity: 20, remainingDelay: 0 } } },
  skills: {
    survival: { name: "Survival", difficulty: "basic", type: ["fieldcraft"], training: "trained", characteristic: "per", characteristics: ["per", "int"], pinned: true, description: "", cost: { trained: 0, plus10: 0, plus20: 0 } },
    medicine: { name: "Medicine", difficulty: "advanced", type: [], training: "none", characteristic: "int", characteristics: ["int"], pinned: false, description: "", cost: { trained: 0, plus10: 0, plus20: 0 } },
  },
  educations: {
    tracking: { name: "Tracking", difficulty: "basic", training: "plus10", selected: "survival", characteristics: [], skills: [{ identifier: "survival", name: "Survival" }], pinned: false, description: "", cost: { plus5: 0, plus10: 0 } },
  },
  formulas: blankStatisticFormulas(),
  automation: { tokenVision: true },
});

describe("a representative PC", () => {
  it("prepares the whole dependency chain from authored data and Items", () => {
    const run = preparePc({ items: representative(), source: authored() });
    const c = run.characteristics.characteristics;
    // Advances: Scout +1 PER step, Veteran +2 WFR steps (5 each).
    expect([c.per.value, c.wfr.value]).toEqual([45, 45]);
    expect(run.characteristics.size).toMatchObject({ value: "large" });

    // DR: TOU mod 5 + Mythic TOU 1; the barding's torso 12/18/9.
    expect([run.damageResistance.locations["torso"]!.value, run.damageResistance.locations["frontLeftLeg"]!.value, run.damageResistance.locations["rearLeftLeg"]!.value]).toEqual([15, 10, 6]);
    expect(run.damageResistance.locations["rearRightLeg"]).toMatchObject({ condition: "lost", operational: false, value: null });
    expect(run.damageResistance.locations["frontLeftLeg"]).toMatchObject({ condition: "broken", operational: true });

    // Medical: Wounds max from TOU mod 5 + Mythic TOU 1; 20 current.
    expect(run.medical.statistics.deathThreshold.value).toBe(-run.resources.woundsMax.value!);
    expect(run.medical.warnings).toEqual({ wounds: null, fatigue: null });

    // Skills: PER 45 trained + Keen 5; the inactive Trait adds nothing.
    expect(run.tests.skills["survival"]!.value).toBe(50);
    expect(run.tests.skills["medicine"]!.value).toBe(40 - 40 + 5);
    expect(run.tests.educations["tracking"]!.value).toBe(60);

    // Attacks: the rifle by nickname, WFR 45 + PER mod 4 + Keen 5; the
    // unequipped blade is prepared but not in hand; the spent Flare's
    // Attack isn't offered. Each is named by its Action, never by a
    // retired attack-level name ("Attack" here).
    const shoot = run.attacks.find((a) => a.actionId === "shoot")!;
    expect(shoot).toMatchObject({ name: "shoot", source: "Bessie", equipped: true, test: { value: 54 } });
    expect(run.attacks.find((a) => a.actionId === "slash")).toMatchObject({ equipped: false, test: { value: 45 } });
    expect(run.attacks.some((a) => a.actionId === "throw")).toBe(false);
    expect(notesForTest(run.collection.conditionalNotes, shoot.test).map((n) => n.value)).toEqual(["+10 against prey"]);

    // Energy Shields: the worn barding is the primary (80 + Keen's 20);
    // Keen's own stackable shield is Overshield at its grant; the
    // inactive Trait's shield isn't a source.
    const shields = run.energyShields;
    expect([shields.primary?.itemId, shields.primary?.integrity, shields.primary?.maximum.value]).toEqual(["barding", 45, 100]);
    expect(shields.overshields.map((s) => [s.itemId, s.integrity, s.maximum.value])).toEqual([["keen", 20, 25]]);
    expect([shields.overshield, shields.available]).toEqual([{ value: 20, max: 25 }, 65]);
    expect(run.diagnostics.filter((d) => d.code.startsWith("energyShield"))).toEqual([]);

    // Physical: nested contents counted once; the barding feels lighter.
    expect(run.physical.carriedActual).toBe(20 + 4 + 1 + 2 + 0.5 + 3);
    expect(run.xp.earned).toBe(1000);
    expect(run.pendingTargets).toEqual([]);
  });

  it("gives the same result on every run, and changes nothing it reads", () => {
    const items = representative();
    const source = authored();
    const before = structuredClone({ items, source });
    const first = preparePc({ items, source });
    const second = preparePc({ items, source });
    // Containment's accessors are closures; compare what they resolve.
    const { containment: firstContainment, ...firstRest } = first;
    const { containment: secondContainment, ...secondRest } = second;
    expect(secondRest).toEqual(firstRest);
    expect(secondContainment.containers).toEqual(firstContainment.containers);
    expect({ items, source }).toEqual(before);
  });
});

describe("scaling", () => {
  // Synthetic inventories: nested containers, stacked Gear and Changes.
  function synthetic(count: number): CollectableItem[] {
    const items = representative();
    for (let index = 0; index < count; index += 1) {
      const id = `g${index}`;
      const parent = index % 10 === 0 ? null : `g${index - (index % 10)}`;
      items.push(physicalView(id, index % 10 === 0 ? "container" : "gear", { in: parent, actual: 0.1, equipped: index % 10 === 0, changes: [change("allSkills", "0")] }));
    }
    return items;
  }

  it.each([100, 1000])("walks %i Items once and grows with the inventory, not faster", (count) => {
    const items = synthetic(count);
    const source = countingIterable(items);
    const started = performance.now();
    const run = preparePc({ items: source.iterable, source: authored() });
    const elapsed = performance.now() - started;
    expect(source.walks()).toBe(1);
    expect(source.reads()).toBe(items.length);
    expect(run.collection.itemsById.size).toBe(items.length);
    // Instrumentation, not a threshold: printed for the phase report.
    console.info(`preparePc: ${items.length} Items in ${elapsed.toFixed(1)} ms`);
  });

  it("keeps Actors isolated: one run's result never leaks into another's", () => {
    const a = preparePc({ items: representative(), source: authored() });
    const b = preparePc({ items: [], source: authored() });
    expect(b.damageResistance.locations).toEqual({});
    expect(a.damageResistance.locations["torso"]!.value).toBe(15);
  });
});
