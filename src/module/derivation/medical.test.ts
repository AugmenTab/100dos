import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import { buildChangeTargetCategories, isChangeTarget } from "../change-targets.js";
import { type CollectableItem, collectActorItems } from "./collect.js";
import { resolveComposition } from "./composition.js";
import { prepareCharacteristics } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { prepareResources } from "./resources.js";
import { MEDICAL_STATISTICS, type MedicalCurrent, fatigueWarning, firstTriggeringLevel, prepareMedical, woundsWarning } from "./medical.js";
import { active, change } from "./test-items.js";

const race = (tou: number | null, mythicTou: number | null = null) =>
  active("race", "race", {
    system: {
      advances: emptyAdvances(),
      baseCharacteristics: tou === null ? null : Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, id === "tou" ? tou : 30])),
      baseMythicCharacteristics: mythicTou === null ? null : { str: null, tou: mythicTou, agi: null },
      baseSize: "normal",
      bodyLocations: { head: {} },
    },
  });

const authored = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource;

function prepare(items: CollectableItem[], current: MedicalCurrent = { wounds: 0, fatigue: 0 }) {
  const diagnostics: Diagnostics = [];
  const labels = derivationLabels(PLAIN_TEXT);
  const collection = collectActorItems(items, diagnostics);
  const stage = prepareCharacteristics(resolveComposition(collection, diagnostics), authored, collection.changes, labels, diagnostics);
  const resources = prepareResources(stage, { wounds: { upgrades: 0 }, fatigue: { value: current.fatigue }, luck: { purchased: 0, burnt: 0 } }, collection.changes, labels, diagnostics);
  return { resources, medical: prepareMedical(stage, resources, current, collection.changes, labels, diagnostics), diagnostics };
}

const ability = (...changes: ReturnType<typeof change>[]) => active("a", "ability", { changes });
const sum = (contributions: { value: number }[]) => contributions.reduce((total, entry) => total + entry.value, 0);
// TOU 54, Mythic TOU 2: Wounds 40 + 2 × (5 + 2) = 54.
const SOLDIER = () => race(54, 2);

describe("death threshold", () => {
  it("is the negated effective maximum Wounds, with its own Changes applied to the magnitude", () => {
    const plain = prepare([SOLDIER()]).medical.statistics.deathThreshold;
    expect(plain.value).toBe(-54);
    expect(sum(plain.contributions)).toBe(-54);
    const changed = prepare([SOLDIER(), ability(change("deathThreshold", "5"))]).medical.statistics.deathThreshold;
    expect(changed.value).toBe(-59);
    expect(sum(changed.contributions)).toBe(-59);
    expect(changed.contributions.map((c) => c.value)).toEqual([-54, -5]);
  });

  it("follows maximum Wounds Changes too", () => {
    expect(prepare([SOLDIER(), ability(change("wounds", "5"))]).medical.statistics.deathThreshold.value).toBe(-59);
  });

  it("warns only once current Wounds reach it, ignoring temporary Wounds", () => {
    const items = [SOLDIER(), ability(change("deathThreshold", "5"))];
    expect(prepare(items, { wounds: -58, fatigue: 0 }).medical.warnings.wounds).toBe("unconscious");
    expect(prepare(items, { wounds: -59, fatigue: 0 }).medical.warnings.wounds).toBe("death");
    expect(prepare(items, { wounds: -80, fatigue: 0 }).medical.warnings.wounds).toBe("death");
  });

  it("is unavailable without Toughness, while 0 or fewer Wounds still warn of unconsciousness", () => {
    const blank = prepare([race(null)], { wounds: 0, fatigue: 0 });
    expect(blank.medical.statistics.deathThreshold.value).toBeNull();
    expect(blank.medical.warnings.wounds).toBe("unconscious");
    expect(prepare([race(null)], { wounds: -500, fatigue: 0 }).medical.warnings.wounds).toBe("unconscious");
    expect(prepare([race(null)], { wounds: 1, fatigue: 0 }).medical.warnings.wounds).toBeNull();
  });

  it("warns of unconsciousness at exactly 0 Wounds, and of nothing above", () => {
    expect(prepare([SOLDIER()], { wounds: 0, fatigue: 0 }).medical.warnings.wounds).toBe("unconscious");
    expect(prepare([SOLDIER()], { wounds: 54, fatigue: 0 }).medical.warnings.wounds).toBeNull();
    // Current Wounds above the maximum are not clamped or warned about.
    expect(prepare([SOLDIER()], { wounds: 90, fatigue: 0 }).medical.warnings.wounds).toBeNull();
  });
});

describe("Fatigue thresholds", () => {
  it("maximum 10: unconscious at 5 or more, comatose only above 10", () => {
    const at = (fatigue: number) => prepare([race(50)], { wounds: 10, fatigue }).medical;
    expect(at(4).statistics.unconsciousThreshold.value).toBe(5);
    expect(at(4).statistics.comaThreshold.value).toBe(10);
    expect([4, 5, 10, 11].map((level) => at(level).warnings.fatigue)).toEqual([null, "unconscious", "unconscious", "coma"]);
  });

  it("maximum 11: the half (5.5) is compared directly, first triggering at 6", () => {
    const items = (fatigue: number) => prepare([race(50), ability(change("fatigue", "1"))], { wounds: 10, fatigue }).medical;
    expect(items(0).statistics.unconsciousThreshold.value).toBe(5.5);
    expect(firstTriggeringLevel(items(0).statistics.unconsciousThreshold.value!)).toBe(6);
    expect([5, 6, 11, 12].map((level) => items(level).warnings.fatigue)).toEqual([null, "unconscious", "unconscious", "coma"]);
  });

  it("each threshold changes independently of the other and of the maximum", () => {
    const unconscious = prepare([race(50), ability(change("unconsciousThreshold", "2"))]).medical.statistics;
    expect([unconscious.unconsciousThreshold.value, unconscious.comaThreshold.value]).toEqual([7, 10]);
    const coma = prepare([race(50), ability(change("comaThreshold", "-3"))]).medical.statistics;
    expect([coma.unconsciousThreshold.value, coma.comaThreshold.value]).toEqual([5, 7]);
    const death = prepare([race(50), ability(change("deathThreshold", "5"))]);
    expect(death.resources.woundsMax.value).toBe(50);
    expect(death.medical.statistics.comaThreshold.value).toBe(10);
  });

  it("keeps only the most severe warning", () => {
    expect(fatigueWarning(20, 5, 10)).toBe("coma");
    expect(woundsWarning(-100, -54)).toBe("death");
  });

  it("is unavailable without Toughness, and then warns of nothing", () => {
    const blank = prepare([race(null)], { wounds: 10, fatigue: 50 }).medical;
    expect(blank.statistics.unconsciousThreshold.value).toBeNull();
    expect(blank.statistics.comaThreshold.value).toBeNull();
    expect(blank.warnings.fatigue).toBeNull();
  });
});

describe("recovery and Immediate Concern defaults", () => {
  it("derives each from the rules, with Toughness and Mythic Toughness where they apply", () => {
    // TOU 54: modifier 5; Mythic TOU 2.
    const values = Object.fromEntries(Object.entries(prepare([SOLDIER()]).medical.statistics).map(([key, entry]) => [key, entry.value]));
    expect(values).toMatchObject({
      naturalHealing: 1,
      assistedHealing: 5,
      bleedoutRate: 5,
      breathCapacity: 10,
      loomingDeathBonus: 7,
      unconsciousDuration: 3,
      fatigueRecovery: 1,
      fullFatigueRecovery: 8,
    });
  });

  it("treats an absent Mythic Toughness as nothing", () => {
    const values = prepare([race(54)]).medical.statistics;
    expect(values.loomingDeathBonus.value).toBe(5);
    expect(values.unconsciousDuration.value).toBe(5);
    expect(values.loomingDeathBonus.contributions).toHaveLength(1);
  });

  it("keeps base unconsciousness to at least 1 minute", () => {
    const tough = prepare([race(90, 6)]).medical.statistics.unconsciousDuration;
    expect(tough.value).toBe(1);
    expect(sum(tough.contributions)).toBe(1);
  });

  it("leaves Toughness-built values unavailable without Toughness, and fixed ones available", () => {
    const values = prepare([race(null)]).medical.statistics;
    for (const id of ["assistedHealing", "breathCapacity", "loomingDeathBonus", "unconsciousDuration"] as const) expect(values[id].value).toBeNull();
    for (const id of ["naturalHealing", "bleedoutRate", "fatigueRecovery", "fullFatigueRecovery"] as const) expect(values[id].value).not.toBeNull();
  });
});

describe("Change targets", () => {
  it("registers every medical statistic in the Health category of the picker", () => {
    const health = buildChangeTargetCategories((key) => key).find((category) => category.id === "health")!;
    for (const id of MEDICAL_STATISTICS) {
      expect(isChangeTarget(id)).toBe(true);
      expect(health.targets).toContainEqual({ target: id, label: `DOS100.item.changeTarget.${id}` });
    }
  });

  it("applies each target's Change once, explains it, and drops it when the Change is removed", () => {
    const base = prepare([SOLDIER()]).medical.statistics;
    for (const id of MEDICAL_STATISTICS) {
      const changed = prepare([SOLDIER(), ability(change(id, "2"))]);
      const entry = changed.medical.statistics[id];
      const expected = id === "deathThreshold" ? base[id].value! - 2 : base[id].value! + 2;
      expect(entry.value, id).toBe(expected);
      expect(sum(entry.contributions), id).toBe(entry.value);
      expect(changed.diagnostics.filter((d) => d.code === "unconsumedChangeTarget")).toEqual([]);
      // Every other statistic is untouched.
      for (const other of MEDICAL_STATISTICS) if (other !== id) expect(changed.medical.statistics[other].value, `${id} → ${other}`).toBe(base[other].value);
    }
    expect(prepare([SOLDIER()]).medical.statistics).toEqual(base);
  });

  it("can set a statistic", () => {
    expect(prepare([SOLDIER(), ability(change("bleedoutRate", "2", { mode: "set" }))]).medical.statistics.bleedoutRate.value).toBe(2);
  });
});
