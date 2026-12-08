import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import { type CollectableItem, collectActorItems } from "./collect.js";
import { resolveComposition } from "./composition.js";
import { prepareCharacteristics } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { type ResourceSources, mythicInitiativeBonus, prepareResources } from "./resources.js";
import { active, change } from "./test-items.js";

const race = (values: Record<string, number>, mythic: Record<string, number | null> | null = null) =>
  active("race", "race", {
    system: {
      advances: emptyAdvances(),
      baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, values[id] ?? 30])),
      baseMythicCharacteristics: mythic,
      baseSize: "normal",
      bodyLocations: { head: {} },
    },
  });

const authored = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource;

const sources = (overrides: Partial<ResourceSources> = {}): ResourceSources => ({
  wounds: { upgrades: 0 },
  fatigue: { value: 0 },
  luck: { purchased: 0, burnt: 0 },
  ...overrides,
});

function prepare(items: CollectableItem[], own: ResourceSources = sources()) {
  const diagnostics: Diagnostics = [];
  const labels = derivationLabels(PLAIN_TEXT);
  const collection = collectActorItems(items, diagnostics);
  const stage = prepareCharacteristics(resolveComposition(collection, diagnostics), authored, collection.changes, labels, diagnostics);
  return { resources: prepareResources(stage, own, collection.changes, labels, diagnostics), codes: diagnostics.map((d) => d.code) };
}

const sum = (contributions: { value: number }[]) => contributions.reduce((total, entry) => total + entry.value, 0);

describe("Wounds", () => {
  it("is 40 + 2 × (TOU mod + Mythic TOU), +10 per upgrade, then Changes", () => {
    expect(prepare([race({ tou: 54 }, { str: null, tou: 2, agi: null })]).resources.woundsMax.value).toBe(54);
    const upgraded = prepare([race({ tou: 54 }, { str: null, tou: 2, agi: null }), active("a", "ability", { changes: [change("wounds", "3")] })], sources({ wounds: { upgrades: 1 } }));
    expect(upgraded.resources.woundsMax.value).toBe(67);
    expect(sum(upgraded.resources.woundsMax.contributions)).toBe(67);
  });

  it("treats absent Mythic TOU as nothing and is unavailable without TOU", () => {
    expect(prepare([race({ tou: 50 })]).resources.woundsMax.value).toBe(50);
    const blank = prepare([]);
    expect(blank.resources.woundsMax.value).toBeNull();
    expect(blank.codes).toContain("unavailableInput");
  });
});

describe("Fatigue", () => {
  it("has a maximum of 2 × TOU mod and a −5 Test penalty per current level", () => {
    const { resources } = prepare([race({ tou: 50 })], sources({ fatigue: { value: 3 } }));
    expect(resources.fatigueMax.value).toBe(10);
    expect(resources.tests.fatigue.value).toBe(-15);
  });

  it("keeps its penalty out of Characteristic values", () => {
    const fatigued = prepare([race({ str: 40 })], sources({ fatigue: { value: 2 } }));
    expect(fatigued.resources.tests.characteristics.str.value).toBe(0);
  });
});

describe("Luck", () => {
  it("starts at 6, adds purchases up to seven, and loses what was burnt", () => {
    expect(prepare([], sources({ luck: { purchased: 2, burnt: 1 } })).resources.luckMax.value).toBe(7);
    const capped = prepare([], sources({ luck: { purchased: 9, burnt: 0 } }));
    expect(capped.resources.luckMax.value).toBe(13);
    expect(capped.codes).toContain("luckPurchaseCap");
  });

  it("caps purchases, not Changes", () => {
    const outlier = prepare([active("a", "ability", { changes: [change("luck", "2")] })], sources({ luck: { purchased: 7, burnt: 0 } }));
    expect(outlier.resources.luckMax.value).toBe(15);
  });
});

describe("Initiative", () => {
  it("is AGI mod plus half a positive Mythic AGI", () => {
    expect(prepare([race({ agi: 45 }, { str: null, tou: null, agi: 3 })]).resources.initiative.value).toBe(5);
    expect(mythicInitiativeBonus(1)).toBe(1);
    expect(mythicInitiativeBonus(0)).toBe(0);
    expect(mythicInitiativeBonus(null)).toBe(0);
  });

  it("shows Fatigue's penalty as its own contribution, then Changes", () => {
    const { resources } = prepare([race({ agi: 45 }), active("a", "ability", { changes: [change("initiative", "2")] })], sources({ fatigue: { value: 1 } }));
    expect(resources.initiative.value).toBe(4 - 5 + 2);
    expect(sum(resources.initiative.contributions)).toBe(resources.initiative.value);
  });
});

describe("Perceptive Range, Education limit and Test modifiers", () => {
  it("derives 2 × PER metres and 2 × INT mod Educations", () => {
    const { resources } = prepare([race({ per: 35, int: 47 }), active("a", "ability", { changes: [change("educationLimit", "1")] })]);
    expect(resources.perceptiveRange.value).toBe(70);
    expect(resources.educationLimit.value).toBe(9);
  });

  it("collects Characteristic-Test Changes once per Characteristic", () => {
    const { resources } = prepare([race({}), active("a", "ability", { changes: [change("allCharacteristicTests", "5"), change("strTests", "10")] })]);
    expect(resources.tests.characteristics.str.value).toBe(15);
    expect(resources.tests.characteristics.tou.value).toBe(5);
  });

  it("is the same on every run", () => {
    const items = [race({ tou: 54 }), active("a", "ability", { changes: [change("wounds", "5")] })];
    expect(prepare(items, sources({ fatigue: { value: 2 } })).resources).toEqual(prepare(items, sources({ fatigue: { value: 2 } })).resources);
  });
});
