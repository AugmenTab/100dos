import { describe, expect, it } from "vitest";
import type { Anatomy } from "../../derivation/composition.js";
import { MEDICAL_STATISTICS, type MedicalStage } from "../../derivation/medical.js";
import type { EffectDuration } from "../../items/effect-duration.js";
import { healthyMedical } from "../../medical.js";
import { type MedicalEffectInput, type MedicalInput, medicalContext } from "./medical-context.js";

// Keys and their data, so each assertion names exactly what was asked for.
const text = {
  format: (key: string, data?: Record<string, string>) => (data ? `${key}${JSON.stringify(data)}` : key),
  number: (value: number) => String(value),
};

function stage(values: Partial<Record<(typeof MEDICAL_STATISTICS)[number], number | null>> = {}, warnings: MedicalStage["warnings"] = { wounds: null, fatigue: null }): MedicalStage {
  return {
    statistics: Object.fromEntries(MEDICAL_STATISTICS.map((id) => [id, { value: values[id] ?? null, contributions: [] }])) as unknown as MedicalStage["statistics"],
    warnings,
  };
}

const duration: EffectDuration = { kind: "counted", formula: "", value: 3, unit: "round", expiration: "endOfTurn", event: "endOfCombat", remaining: null };

function effect(id: string, overrides: Partial<MedicalEffectInput> = {}): MedicalEffectInput {
  return {
    id,
    name: id,
    img: "icon.svg",
    active: true,
    effective: true,
    urgent: false,
    treatment: "",
    location: { scope: "none", sourceItemId: null, locationId: null },
    duration,
    ...overrides,
  };
}

const at = (type: "head" | "arm" | "leg" | "torso", label: string, placement: "left" | "right" | "none", order: number) => ({ type, label, placement, order });

const humanoid: Anatomy = {
  source: { itemId: "race1", label: "Human" },
  locations: {
    head: at("head", "Head", "none", 0),
    la: at("arm", "Arm", "left", 0),
    ra: at("arm", "Arm", "right", 0),
  },
} as unknown as Anatomy;

function input(overrides: Partial<MedicalInput> = {}): MedicalInput {
  return {
    medical: healthyMedical(),
    stage: stage(),
    wounds: { value: 40 },
    fatigue: { value: 0 },
    bodyState: undefined,
    anatomy: humanoid,
    effects: [],
    grants: { bleedingOut: [], unconscious: [], choking: [] },
    death: { dead: false, pending: [], editable: true },
    ...overrides,
  };
}

describe("medicalContext", () => {
  it("shows each threshold with its comparison, and an unavailable figure as unavailable rather than 0", () => {
    const context = medicalContext(input({ stage: stage({ deathThreshold: -54, unconsciousThreshold: 5 }) }), text);
    expect(context.thresholds.map((figure) => [figure.id, figure.text, figure.available])).toEqual([
      ["deathThreshold", 'DOS100.medical.thresholds.atMost{"value":"-54"}', true],
      ["unconsciousThreshold", 'DOS100.medical.thresholds.atLeast{"value":"5"}', true],
      ["comaThreshold", "—", false],
    ]);
  });

  it("states each warning as text, and none while well", () => {
    expect(medicalContext(input(), text).warnings).toEqual([]);
    const warned = medicalContext(input({ wounds: { value: -60 }, fatigue: { value: 12 }, stage: stage({ deathThreshold: -54, comaThreshold: 10 }, { wounds: "death", fatigue: "coma" }) }), text);
    expect(warned.warnings).toEqual(['DOS100.medical.warnings.death{"wounds":"-60","threshold":"-54"}', 'DOS100.medical.warnings.coma{"fatigue":"12","threshold":"10"}']);
  });

  it("always shows the three controls, revealing fields only for the state that uses them", () => {
    const well = medicalContext(input(), text);
    expect(well.concerns.map((concern) => [concern.control, concern.fields.length])).toEqual([
      ["bleedout", 0],
      ["consciousness", 0],
      ["respiration", 0],
    ]);
    const medical = healthyMedical();
    medical.bleedout = { state: "active", rate: null };
    medical.consciousness = { state: "unconscious", cause: "Blow", remaining: 3, unit: "minute" };
    medical.respiration = { state: "holdingBreath", turns: 4 };
    const unwell = medicalContext(input({ medical, stage: stage({ bleedoutRate: 5, breathCapacity: 10, unconsciousDuration: 3 }) }), text);
    const [bleedout, consciousness, respiration] = unwell.concerns;
    expect(bleedout!.fields.map((field) => [field.path, field.value])).toEqual([["system.medical.bleedout.rate", ""]]);
    expect(consciousness!.fields.map((field) => [field.path, field.value])).toEqual([
      ["system.medical.consciousness.remaining", "3"],
      ["system.medical.consciousness.unit", "minute"],
      ["system.medical.consciousness.cause", "Blow"],
    ]);
    expect(respiration!.fields.map((field) => [field.path, field.value])).toEqual([["system.medical.respiration.turns", "4"]]);
    expect(bleedout!.reference.text).toBe('DOS100.medical.values.woundsPerTurn{"value":"5"}');
  });

  it("names the Items granting a control's Status", () => {
    const context = medicalContext(input({ grants: { bleedingOut: [], unconscious: ["Sedative"], choking: [] } }), text);
    expect(context.concerns[1]!.grants).toEqual(["Sedative"]);
    expect(context.concerns[0]!.grants).toEqual([]);
  });

  it("lists every location in anatomy order, by side, with its own state and active injuries", () => {
    const context = medicalContext(
      input({
        bodyState: { race1: { la: { condition: "destroyed", bone: "shatter", splinted: true } } },
        effects: [
          effect("Burn", { location: { scope: "location", sourceItemId: "race1", locationId: "la" } }),
          effect("Cut", { location: { scope: "location", sourceItemId: "race1", locationId: "la" } }),
          effect("Old", { effective: false, active: false, location: { scope: "location", sourceItemId: "race1", locationId: "la" } }),
        ],
      }),
      text,
    );
    expect(context.locations.map((row) => [row.locationId, row.label, row.condition, row.inoperative, row.injuries.map((injury) => injury.name)])).toEqual([
      ["head", "Head", "healthy", false, []],
      ["la", 'DOS100.bodyState.sided.left{"label":"Arm"}', "destroyed", true, ["Burn", "Cut"]],
      ["ra", 'DOS100.bodyState.sided.right{"label":"Arm"}', "healthy", false, []],
    ]);
    expect(context.anatomySourceId).toBe("race1");
  });

  it("offers each field as the location's category and condition allow, keeping a Lost part's values", () => {
    const anatomy = {
      source: { itemId: "race1", label: "Wyvern" },
      locations: { head: at("head", "Head", "none", 0), torso: at("torso", "Torso", "none", 0), la: at("arm", "Arm", "left", 0) },
    } as unknown as Anatomy;
    const context = medicalContext(input({ anatomy, bodyState: { race1: { torso: { condition: "healthy", bone: "shatter", splinted: false }, la: { condition: "lost", bone: "fracture", splinted: true } } } }), text);
    const row = (id: string) => context.locations.find((location) => location.locationId === id)!;
    expect(row("head").conditions.map((choice) => choice.value)).toEqual(["healthy", "destroyed", "lost"]);
    expect([row("head").boneUse, row("head").splintUse]).toEqual(["inapplicable", "inapplicable"]);
    // A Shatter with no limb condition.
    expect(row("torso")).toMatchObject({ condition: "healthy", bone: "shatter", boneUse: "editable", splintUse: "inapplicable" });
    expect(row("la").conditions.map((choice) => choice.value)).toEqual(["healthy", "broken", "useless", "destroyed", "lost"]);
    expect(row("la")).toMatchObject({ condition: "lost", bone: "fracture", splinted: true, boneUse: "disabled", splintUse: "disabled" });
  });

  it("shows Dead with Revive for an editor, and nothing to revive for anyone else", () => {
    expect(medicalContext(input(), text).death).toEqual({ dead: false, canRevive: false, prompt: [] });
    expect(medicalContext(input({ death: { dead: true, pending: [], editable: true } }), text).death).toEqual({ dead: true, canRevive: true, prompt: [] });
    expect(medicalContext(input({ death: { dead: true, pending: [], editable: false } }), text).death.canRevive).toBe(false);
  });

  it("prompts with each cause entered, carrying the Wounds warning rather than repeating it, which returns once dismissed", () => {
    const deadly = { wounds: { value: -54 }, stage: stage({ deathThreshold: -54 }, { wounds: "death", fatigue: null }) };
    const warning = 'DOS100.medical.warnings.death{"wounds":"-54","threshold":"-54"}';
    const prompting = medicalContext(input({ ...deadly, death: { dead: false, pending: ["wounds", "head"], editable: true } }), text);
    expect(prompting.death.prompt).toEqual([warning, "DOS100.medical.death.causes.head"]);
    expect(prompting.warnings).toEqual([]);
    const dismissed = medicalContext(input({ ...deadly, death: { dead: false, pending: [], editable: true } }), text);
    expect(dismissed.death.prompt).toEqual([]);
    expect(dismissed.warnings).toEqual([warning]);
    // No prompt while Dead, nor for a user who can't act on it.
    expect(medicalContext(input({ ...deadly, death: { dead: true, pending: ["wounds"], editable: true } }), text).death.prompt).toEqual([]);
    expect(medicalContext(input({ ...deadly, death: { dead: false, pending: ["wounds"], editable: false } }), text).death.prompt).toEqual([]);
  });

  it("has no locations without anatomy, while whole-body Effects still read", () => {
    const context = medicalContext(input({ anatomy: null, effects: [effect("Fever", { location: { scope: "wholeBody", sourceItemId: null, locationId: null } })] }), text);
    expect(context.locations).toEqual([]);
    expect(context.effects[0]!.location).toBe("DOS100.effect.medical.location.wholeBody");
  });

  it("lists every medical Effect, inactive too, and only the effective urgent ones as concerns", () => {
    const context = medicalContext(
      input({
        effects: [
          effect("Arterial", { urgent: true }),
          effect("Dormant", { urgent: true, active: false, effective: false }),
          effect("Gone", { location: { scope: "location", sourceItemId: "race0", locationId: "tail" } }),
        ],
      }),
      text,
    );
    expect(context.effects.map((row) => [row.name, row.effective])).toEqual([
      ["Arterial", true],
      ["Dormant", false],
      ["Gone", true],
    ]);
    expect(context.urgent.map((row) => row.name)).toEqual(["Arterial"]);
    expect(context.effects[2]).toMatchObject({ locationUnavailable: true });
  });
});
