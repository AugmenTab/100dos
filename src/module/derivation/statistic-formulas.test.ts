import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import { type StatisticFormulas, blankStatisticFormulas, statisticOverride } from "../statistic-formulas.js";
import { type CollectableItem, collectActorItems } from "./collect.js";
import { resolveComposition } from "./composition.js";
import { prepareCharacteristics } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { prepareLoad } from "./load.js";
import { type ResourceSources, prepareResources } from "./resources.js";
import { active, change } from "./test-items.js";

// Per-Actor baseline overrides (statistic-formulas.ts): each replaces only
// its statistic's rule baseline; everything after it still applies.

const race = (values: Record<string, number | null>, mythic: Record<string, number | null> | null = null) =>
  active("race", "race", {
    system: {
      advances: emptyAdvances(),
      baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, id in values ? values[id] : 30])),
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

function prepare(items: CollectableItem[], formulas: Partial<StatisticFormulas> = {}, own: ResourceSources = sources(), felt = 0) {
  const diagnostics: Diagnostics = [];
  const labels = derivationLabels(PLAIN_TEXT);
  const collection = collectActorItems(items, diagnostics);
  const stage = prepareCharacteristics(resolveComposition(collection, diagnostics), authored, collection.changes, labels, diagnostics);
  const all = { ...blankStatisticFormulas(), ...formulas };
  const resources = prepareResources(stage, own, collection.changes, labels, diagnostics, all);
  const load = prepareLoad(stage, felt, false, collection.changes, labels, diagnostics, all);
  return { resources, load, diagnostics };
}

const CUSTOM = "DOS100.derivation.contribution.terms.customBaseline";
const labelsOf = (contributions: { label: string }[]) => contributions.map((entry) => entry.label);
const sum = (contributions: { value: number }[]) => contributions.reduce((total, entry) => total + entry.value, 0);

describe("statisticOverride", () => {
  it("treats blank, whitespace-only and missing formulas as inheriting", () => {
    expect(statisticOverride({ wounds: "" }, "wounds")).toBeNull();
    expect(statisticOverride({ wounds: "   " }, "wounds")).toBeNull();
    expect(statisticOverride(undefined, "wounds")).toBeNull();
    expect(statisticOverride({ wounds: " 50 " }, "wounds")).toBe(" 50 ");
  });
});

describe("unconfigured Actors", () => {
  it("keep every default value and Contribution unchanged", () => {
    const items = [race({ tou: 54, agi: 45, per: 40, int: 35, str: 45 }, { str: 1, tou: 2, agi: 3 })];
    const own = sources({ wounds: { upgrades: 1 }, fatigue: { value: 1 }, luck: { purchased: 2, burnt: 1 } });
    const diagnostics: Diagnostics = [];
    const labels = derivationLabels(PLAIN_TEXT);
    const collection = collectActorItems(items, diagnostics);
    const stage = prepareCharacteristics(resolveComposition(collection, diagnostics), authored, collection.changes, labels, diagnostics);
    const without = prepareResources(stage, own, collection.changes, labels, [], undefined);
    const blank = prepareResources(stage, own, collection.changes, labels, [], blankStatisticFormulas());
    expect(blank).toEqual(without);
    expect(prepareLoad(stage, 0, false, collection.changes, labels, [], blankStatisticFormulas())).toEqual(prepareLoad(stage, 0, false, collection.changes, labels, []));
  });
});

describe("custom baselines", () => {
  it("keep purchased Wound upgrades and Changes after a custom Wounds baseline", () => {
    const { resources } = prepare([race({}), active("armor", "ability", { name: "Armor Reinforcement", changes: [change("wounds", "5")] })], { wounds: "50" }, sources({ wounds: { upgrades: 1 } }));
    expect(resources.woundsMax.value).toBe(65);
    expect(labelsOf(resources.woundsMax.contributions)).toEqual([CUSTOM, "DOS100.derivation.contribution.terms.woundUpgrades", "Armor Reinforcement"]);
    expect(sum(resources.woundsMax.contributions)).toBe(65);
  });

  it("replace the Characteristic dependency: Wounds on INT resolve without TOU", () => {
    const { resources, diagnostics } = prepare([race({ tou: null, int: 40 })], { wounds: "40 + 2 * @int.mod" });
    expect(resources.woundsMax.value).toBe(48);
    expect(resources.fatigueMax.value).toBeNull();
    expect(diagnostics.filter((d) => d.target === "wounds")).toEqual([]);
  });

  it("keep purchased and burnt Luck", () => {
    const { resources } = prepare([], { luck: "4" }, sources({ luck: { purchased: 3, burnt: 2 } }));
    expect(resources.luckMax.value).toBe(5);
    expect(labelsOf(resources.luckMax.contributions)).toEqual([CUSTOM, "DOS100.derivation.contribution.terms.purchasedLuck", "DOS100.derivation.contribution.terms.burntLuck"]);
  });

  it("keep the Fatigue penalty on a custom Initiative, and replace the Mythic AGI bonus", () => {
    const { resources } = prepare([race({ agi: 40 }, { str: null, tou: null, agi: 4 })], { initiative: "@per.mod" }, sources({ fatigue: { value: 1 } }));
    expect(resources.initiative.value).toBe(3 - 5);
    expect(labelsOf(resources.initiative.contributions)).toEqual([CUSTOM, "DOS100.derivation.contribution.terms.fatigue"]);
  });

  it("override each remaining statistic independently, with Changes after", () => {
    const changes = active("a", "ability", { changes: [change("fatigue", "1"), change("perceptiveRange", "2"), change("educationLimit", "1"), change("languageLimit", "1")] });
    const { resources } = prepare([race({}), changes], { fatigue: "7", perceptiveRange: "100", educationLimit: "9", languageLimit: "@int.mod * 2" });
    expect(resources.fatigueMax.value).toBe(8);
    expect(resources.perceptiveRange.value).toBe(102);
    expect(resources.educationLimit.value).toBe(10);
    expect(resources.languageLimit.value).toBe(7);
    // The rest keep their defaults.
    expect(resources.woundsMax.value).toBe(46);
    expect(resources.luckMax.value).toBe(6);
  });

  it("keep the statistic's rounding and minimum", () => {
    const { resources } = prepare([race({})], { wounds: "10.7", fatigue: "-4" });
    expect(resources.woundsMax.value).toBe(10);
    expect(resources.fatigueMax.value).toBe(0);
    expect(sum(resources.woundsMax.contributions)).toBe(10);
  });

  it("give Carry Capacity, and so every load threshold, a custom baseline with Changes after", () => {
    const { load } = prepare([race({ str: 40, tou: 40 }), active("a", "ability", { changes: [change("carryWeight", "10")] })], { carryWeight: "@int.value" }, sources(), 70);
    expect(load.thresholds?.base.carry.value).toBe(40);
    expect(labelsOf(load.thresholds!.base.carry.contributions)[0]).toBe(CUSTOM);
    expect(load.thresholds?.base.encumbered.value).toBe(80);
    expect(load.thresholds?.base.push.value).toBe(200);
    expect(load.state).toBe("overEncumbered");
  });

  it("can't lift Strength 0's restriction", () => {
    const { load } = prepare([race({ str: 0 })], { carryWeight: "500" }, sources(), 1);
    expect(load.thresholds?.base.carry.value).toBe(0);
    expect(load.canLiftCarryPush).toBe(false);
    expect(load.state).toBe("immobile");
  });

  it("resolve Carry Capacity without STR or TOU when the formula doesn't need them", () => {
    const { load } = prepare([race({ str: null, tou: null })], { carryWeight: "60" });
    expect(load.thresholds?.base.carry.value).toBe(60);
    expect(load.canLiftCarryPush).toBeNull();
  });
});

describe("invalid custom baselines", () => {
  it("leave the statistic unavailable, diagnosed, never falling back to the default", () => {
    const { resources, load, diagnostics } = prepare([race({})], { wounds: "2 *", luck: "@nothing", initiative: "@mythic.agi", carryWeight: "1 / 0" });
    expect(resources.woundsMax).toEqual({ value: null, contributions: [] });
    expect(resources.luckMax.value).toBeNull();
    expect(resources.initiative.value).toBeNull();
    expect(load.thresholds).toBeNull();
    expect(load.state).toBeNull();
    const invalid = diagnostics.filter((d) => d.code === "statisticFormulaInvalid");
    expect(invalid.map((d) => [d.target, d.detail])).toEqual([
      ["wounds", "the formula ends too soon"],
      ["luck", "@nothing"],
      ["initiative", "@mythic.agi"],
      ["carryWeight", "1 / 0"],
    ]);
  });

  it("can't read a statistic of its own stage or later, so there is no recursion", () => {
    const { resources, diagnostics } = prepare([race({})], { perceptiveRange: "@perceptiveRange + 1" });
    expect(resources.perceptiveRange.value).toBeNull();
    expect(diagnostics).toContainEqual({ code: "statisticFormulaInvalid", target: "perceptiveRange", detail: "@perceptiveRange" });
  });

  it("read an absent Characteristic as unavailable, not zero", () => {
    const { resources } = prepare([race({ int: null })], { educationLimit: "@int.mod + 3" });
    expect(resources.educationLimit.value).toBeNull();
  });

  it("restore the default when cleared", () => {
    expect(prepare([race({})], { wounds: "" }).resources.woundsMax.value).toBe(46);
  });
});
