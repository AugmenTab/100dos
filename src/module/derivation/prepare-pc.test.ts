import { describe, expect, it } from "vitest";
import type { PcSource } from "../actors/pc.js";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import type { PcSystem } from "../actors/pc.js";
import { notesFor } from "./conditional-notes.js";
import { preparePc, publishPc } from "./prepare-pc.js";
import { active, change, landOnly, note, physicalView } from "./test-items.js";
import { blankStatisticFormulas } from "../statistic-formulas.js";
import { healthyMedical } from "../medical.js";

const source = (overrides: Partial<PcSource> = {}): PcSource => ({
  xp: { ledger: [] },
  finances: { ledger: [] },
  characteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource,
  mythicAdvances: { str: 0, tou: 0, agi: 0 },
  languages: {},
  weaponTrainings: {},
  factionTrainings: {},
  senses: { selected: null },
  wounds: { value: 0, temp: 0, upgrades: 0 },
  fatigue: { value: 0 },
  luck: { value: 0, purchased: 0, burnt: 0 },
  movement: landOnly(),
  bodyState: {},
  armorAssignments: {},
  medical: healthyMedical(),
  energyShields: { primarySourceId: null, sources: {} },
  skills: {},
  educations: {},
  formulas: blankStatisticFormulas(),
  automation: { tokenVision: true },
  ...overrides,
});

// An Item-less Actor also reports its missing composition; these tests
// look only at the ledgers'.
const ledgerDiagnostics = (diagnostics: { code: string }[]) => diagnostics.filter((d) => d.code.startsWith("ledger") || d.code === "xpTierUnavailable");

describe("publishPc", () => {
  it("writes derived fields beside the authored ones without touching them, the same on every run", () => {
    const race = active("r", "race", {
      system: {
        baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 40])),
        baseMythicCharacteristics: null,
        baseSize: "normal",
        bodyLocations: { head: {} },
        advances: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 0])),
      },
    });
    const authored = source({ wounds: { value: 99, temp: 0, upgrades: 0 }, movement: { ...landOnly(), mode: "swim" } });
    authored.movement.base.jump.formula = "3";
    const system = { ...structuredClone(authored), education: { value: 0 } } as unknown as PcSystem;
    publishPc(system, preparePc({ items: [race], source: authored }));
    const first = structuredClone(system);
    publishPc(system, preparePc({ items: [race], source: authored }));

    expect(system).toEqual(first);
    expect(system.wounds).toMatchObject({ value: 99, max: 48 });
    expect(system.movement.mode).toBe("swim");
    expect(system.movement.effectiveMode).toBe("land");
    expect(system.movement.base.jump).toMatchObject({ formula: "3", value: 3 });
    expect(system.movement.base.full.value).toBe(8);
    expect(system.encumbrance.thresholds?.base.carry.value).toBe(40);
    expect(system.characteristics.str).toMatchObject({ creation: 0, value: 40, mod: { value: 4 } });
  });
});

const rifle = (id: string, magazineId: string, options = {}) =>
  physicalView(id, "weapon", { ...options, system: { ammunition: { type: "detachable", families: ["A"], caliber: "5mm", magazineId } } });

const magazine = (id: string, options = {}) =>
  physicalView(id, "magazine", {
    ...options,
    system: {
      storage: {
        type: "magazine",
        ammunition: { s: { weight: { actual: { base: 0.01 }, felt: { base: 0.01 } }, price: { base: 1 } } },
        sequence: [{ ammunitionId: "s", quantity: 30 }],
        pattern: null,
      },
    },
  });

describe("preparePc: ledgers", () => {
  it("derives XP and Finances from their ledgers only", () => {
    const result = preparePc({
      items: [],
      source: source({
        xp: { ledger: [{ id: "a", type: "reward", value: 1500, description: "", recordedBy: null, worldTime: null, realTime: 0 }, { id: "b", type: "purchase", value: 200, description: "", recordedBy: null, worldTime: null, realTime: 0 }] },
        finances: { ledger: [{ id: "c", type: "income", value: 90, description: "", recordedBy: null, worldTime: null, realTime: 0 }] },
      }),
    });
    expect(result.xp).toEqual({ earned: 1500, spent: 200, available: 1300, tier: 2 });
    expect(result.finances).toEqual({ received: 90, spent: 0, available: 90, carried: 0 });
    expect(ledgerDiagnostics(result.diagnostics)).toEqual([]);
  });

  it("reports ledger rows that look wrong without reinterpreting them", () => {
    const result = preparePc({ items: [], source: source({ xp: { ledger: [{ id: "neg", type: "reward", value: -5, description: "", recordedBy: null, worldTime: null, realTime: 0 }] } }) });
    expect(result.xp.earned).toBe(-5);
    expect(ledgerDiagnostics(result.diagnostics)).toEqual([{ code: "ledgerRowNegative", target: "xp", detail: "neg" }]);
  });
});

describe("preparePc: physical accounting", () => {
  it("sums each object once through its outermost Container, with carried and felt figures", () => {
    const items = [
      // A worn Rucksack (1 kg) halving its contents' felt weight, holding
      // a Fixed case (2 kg, contents invisible outside) and a stack.
      physicalView("rucksack", "container", { actual: 1, price: 10, equipped: true, system: { weightBehavior: { type: "percent", value: 50, when: "equipped" } } }),
      physicalView("case", "container", { in: "rucksack", actual: 2, price: 5, system: { weightBehavior: { type: "fixed" } } }),
      physicalView("ingot", "gear", { in: "case", actual: 10, price: 100 }),
      physicalView("rations", "gear", { in: "rucksack", actual: 4, price: 8, system: { stacking: { type: "stack", quantity: 4 } } }),
      // A Rifle with its installed Magazine, both at the root.
      rifle("rifle", "mag", { actual: 4, price: 100 }),
      magazine("mag", { actual: 0.5, price: 10 }),
      // An exhausted stack weighs nothing; two identical Plates both count.
      physicalView("empty", "gear", { actual: 0, price: 0, system: { stacking: { type: "stack", quantity: 0 } } }),
      physicalView("plateA", "armor", { name: "Plate", actual: 3, price: 50 }),
      physicalView("plateB", "armor", { name: "Plate", actual: 3, price: 50 }),
      // An uncarried crate: counts toward the total only.
      physicalView("crate", "container", { actual: 5, price: 1, carried: false }),
      physicalView("anvil", "gear", { in: "crate", actual: 50, price: 20, carried: true }),
    ];
    const { physical, finances } = preparePc({ items, source: source() });
    // Rucksack 1 + Case 2 (fixed) + Rations 4 = 7; Rifle 4 + Magazine 0.8;
    // Plates 6; Crate 55 (uncarried).
    expect(physical.carriedActual).toBeCloseTo(7 + 4.8 + 6);
    expect(physical.totalActual).toBeCloseTo(7 + 4.8 + 6 + 55);
    // Felt: the Rucksack's contents (Case 2 + Rations 4) are halved.
    expect(physical.carriedFelt).toBeCloseTo(1 + 3 + 4.8 + 6);
    // Price is inclusive, the ingot included despite the Fixed case.
    expect(finances.carried).toBe(10 + 5 + 100 + 8 + 100 + 40 + 100);
  });

  it("keeps meaningful fractions", () => {
    const { physical } = preparePc({ items: [physicalView("a", "gear", { actual: 0.1, price: 0.25 }), physicalView("b", "gear", { actual: 0.2, price: 0.5 })], source: source() });
    expect(physical.carriedActual).toBe(0.3);
    expect(physical.carriedPrice).toBe(0.75);
  });
});

describe("preparePc: Conditional Notes", () => {
  it("publish contributing Items' notes by target, and drop them when deactivated", () => {
    const trait = (isActive: boolean) => ({ ...active("t", "trait", { notes: [note("allSkills", "+10 in rain", { id: "n1" }), note("skill:swim", "+5", { id: "n2" })] }), ...(isActive ? {} : { system: { active: false, changes: { computed: [], conditional: [note("allSkills", "+10 in rain")] } } }) });
    const on = preparePc({ items: [trait(true)], source: source() });
    expect(on.conditionalNotes.allSkills).toEqual([expect.objectContaining({ id: "n1", itemId: "t", value: "+10 in rain", sourceLabel: "t" })]);
    expect(notesFor(on.collection.conditionalNotes, ["allSkills", "skill:swim", "allSkills"]).map((entry) => entry.id)).toEqual(["n1", "n2"]);
    expect(preparePc({ items: [trait(false)], source: source() }).conditionalNotes).toEqual({});
  });

  it("keeps identical notes from two Items apart", () => {
    const items = [active("a", "trait", { notes: [note("initiative", "+1", { id: "same" })] }), active("b", "trait", { notes: [note("initiative", "+1", { id: "same" })] })];
    expect(notesFor(preparePc({ items, source: source() }).collection.conditionalNotes, ["initiative"])).toHaveLength(2);
  });
});

describe("preparePc: repeat runs", () => {
  it("gives identical results for identical input", () => {
    const items = [physicalView("pack", "container", { actual: 1, equipped: true }), physicalView("rope", "gear", { in: "pack", actual: 2 }), active("t", "trait", { notes: [note("initiative", "x")] })];
    const first = preparePc({ items, source: source() });
    const second = preparePc({ items, source: source() });
    expect(second.physical).toEqual(first.physical);
    expect(second.conditionalNotes).toEqual(first.conditionalNotes);
    expect(second.diagnostics).toEqual(first.diagnostics);
  });
});

describe("preparePc: a partially written attack", () => {
  it("reads the sheet's defaults for what was never stored, rather than failing the whole Actor", () => {
    const race = active("race", "race", { system: { baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 40])), baseSize: "normal", bodyLocations: {} } });
    // Only the attack's own Materials were ever written.
    const claws = active("claws", "ability", { system: { actions: { pinned: false, items: { swipe: { id: "swipe", name: "Swipe", type: "naturalAttack", attack: { materials: ["Bone"] } } } } } });
    const run = preparePc({ items: [race, claws], source: source() });
    // WFM 40 by default for a Natural Attack, no bonus.
    expect(run.attacks).toMatchObject([{ actionId: "swipe", name: "Swipe", test: { value: 40 } }]);
  });
});

describe("preparePc: diagnostics name a missing composition once", () => {
  const skills = {
    athletics: { name: "Athletics", difficulty: "basic", type: [], training: "none", characteristic: "str", characteristics: ["str"], pinned: false, description: "", cost: { trained: 0, plus10: 0, plus20: 0 } },
  } as unknown as PcSource["skills"];
  const items = () => [
    // Refers to a Characteristic: unavailable only because nothing supplies one.
    active("a", "ability", { changes: [change("wounds", "@tou.mod * 2")] }),
    // A real authoring problem, reported whatever the composition.
    active("b", "ability", { changes: [change("luck", "2 +")] }),
  ];

  it("with nothing selected: one notice for the composition, none repeated per value, and real problems kept", () => {
    const run = preparePc({ items: items(), source: source({ skills, fatigue: { value: 0 } }) });
    const codes = run.diagnostics.map((d) => d.code).filter((code) => code !== "xpTierUnavailable");
    expect(codes).toEqual(["noComposition", "formulaSyntax"]);
    // The values are still unavailable, not zero.
    expect([run.resources.woundsMax.value, run.resources.initiative.value, run.tests.skills["athletics"]!.value]).toEqual([null, null, null]);
    // A genuine 0 (no Fatigue) is a value, not a problem.
    expect(run.resources.tests.fatigue.value).toBe(0);
  });

  it("with a Race that lacks Base Characteristics: that one notice, still without the repeats", () => {
    const race = active("r", "race", { system: { baseCharacteristics: null, baseSize: "normal", bodyLocations: { head: { type: "head", label: "Head", placement: "none", order: 0 } } } });
    const codes = preparePc({ items: [race, ...items()], source: source({ skills }) })
      .diagnostics.map((d) => d.code)
      .filter((code) => code !== "xpTierUnavailable");
    expect(codes).toEqual(["missingBaseCharacteristics", "formulaSyntax"]);
  });

  it("with a complete profile, an unavailable reference that isn't a Characteristic is still reported", () => {
    const race = active("r", "race", {
      system: { baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 30])), baseMythicCharacteristics: null, baseSize: "normal", bodyLocations: { head: { type: "head", label: "Head", placement: "none", order: 0 } } },
    });
    const codes = preparePc({ items: [race, active("m", "ability", { changes: [change("wounds", "@mythic.str")] })], source: source() }).diagnostics.map((d) => d.code);
    expect(codes).toContain("formulaUnavailableReference");
  });

  it("with intentionally absent Characteristics: dependents unavailable, nothing reported", () => {
    const lineup = { ...Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 30])), tou: null, int: null, agi: null };
    const race = active("r", "race", { system: { baseCharacteristics: lineup, baseMythicCharacteristics: null, baseSize: "normal", bodyLocations: { head: { type: "head", label: "Head", placement: "none", order: 0 } } } });
    const run = preparePc({ items: [race, active("m", "ability", { changes: [change("wounds", "@int.mod")] })], source: source() });
    expect(run.resources.woundsMax.value).toBeNull();
    expect(run.resources.fatigueMax.value).toBeNull();
    expect(run.resources.educationLimit.value).toBeNull();
    expect(run.resources.languageLimit.value).toBeNull();
    expect(run.resources.initiative.value).toBeNull();
    expect(run.load.thresholds).toBeNull();
    // Present Characteristics still give their statistics.
    expect(run.resources.perceptiveRange.value).toBe(60);
    expect(run.diagnostics.map((d) => d.code).filter((code) => code !== "xpTierUnavailable")).toEqual([]);
  });
});

describe("preparePc: Languages", () => {
  const raceWithInt = (int: number) =>
    active("r", "race", {
      system: { baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, id === "int" ? int : 30])), baseMythicCharacteristics: null, baseSize: "normal", bodyLocations: {} },
    });
  const published = (run: ReturnType<typeof preparePc>, languages: Record<string, { name: string; xpCost: number }>) => {
    const system = { languages, characteristics: structuredClone(source().characteristics) } as unknown as PcSystem;
    publishPc(Object.assign(system, { xp: {}, finances: {}, movement: landOnly(), energyShields: {}, wounds: {}, fatigue: {}, luck: {}, medical: {}, skills: {}, educations: {} }) as PcSystem, run);
    return system;
  };

  it("derives the count and a limit of the Intellect modifier, the free starting Language taking a slot, with Changes", () => {
    const languages = { a: { name: "English", xpCost: 0 }, b: { name: "Sangheili", xpCost: 150 }, c: { name: "Trade Cant", xpCost: 150 }, d: { name: "Kig-Yar", xpCost: 150 }, e: { name: "Latin", xpCost: 150 } };
    const run = preparePc({ items: [raceWithInt(34), active("m", "ability", { changes: [change("languageLimit", "1")] })], source: source({ languages }) });
    expect(run.resources.languageLimit.value).toBe(3 + 1);
    expect(run.resources.languageLimit.contributions.map((c) => c.value)).toEqual([3, 1]);
    // Over the limit is informative: nothing is removed.
    expect(published(run, languages).language).toMatchObject({ value: 5, max: 4 });
  });

  it("reads 3/3 for Sable-like INT mod 3 with the free starting Language and two purchases", () => {
    const languages = { a: { name: "English", xpCost: 0 }, b: { name: "Hungarian", xpCost: 150 }, c: { name: "Sangheili", xpCost: 150 } };
    const run = preparePc({ items: [raceWithInt(34)], source: source({ languages }) });
    expect(published(run, languages).language).toMatchObject({ value: 3, max: 3 });
  });

  it("keeps the Language and Education limits as separate Change targets", () => {
    const run = preparePc({ items: [raceWithInt(34), active("m", "ability", { changes: [change("languageLimit", "2"), change("educationLimit", "5")] })], source: source() });
    expect(run.resources.languageLimit.value).toBe(3 + 2);
    expect(run.resources.educationLimit.value).toBe(6 + 5);
  });
});
