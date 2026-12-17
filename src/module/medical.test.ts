import { beforeAll, describe, expect, it } from "vitest";
import { BLEEDOUT_STATES, CONSCIOUSNESS_STATES, RESPIRATION_STATES, type MedicalSource, healthyMedical, isUnconscious, medicalField, medicalStateUpdate } from "./medical.js";
import { FakeSchemaField, fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

beforeAll(installFakeFoundryFields);

const medical = (overrides: { bleedout?: Partial<MedicalSource["bleedout"]>; consciousness?: Partial<MedicalSource["consciousness"]>; respiration?: Partial<MedicalSource["respiration"]> } = {}): MedicalSource => {
  const base = healthyMedical();
  return {
    bleedout: { ...base.bleedout, ...overrides.bleedout },
    consciousness: { ...base.consciousness, ...overrides.consciousness },
    respiration: { ...base.respiration, ...overrides.respiration },
  };
};

describe("medicalField", () => {
  it("defaults to a healthy character, with unrecorded numbers null rather than 0", () => {
    const field = fake<FakeSchemaField>(medicalField());
    const group = (key: string) => fake<FakeSchemaField>(field.fields[key]).fields;
    expect(group("bleedout")["state"]!.options).toMatchObject({ initial: "inactive", choices: [...BLEEDOUT_STATES] });
    expect(group("bleedout")["rate"]!.options).toMatchObject({ nullable: true, initial: null, integer: true, min: 0 });
    expect(group("consciousness")["state"]!.options).toMatchObject({ initial: "conscious", choices: [...CONSCIOUSNESS_STATES] });
    expect(group("consciousness")["remaining"]!.options).toMatchObject({ nullable: true, initial: null, min: 0 });
    expect(group("consciousness")["unit"]!.options).toMatchObject({ initial: "minute", choices: ["round", "minute", "hour"] });
    expect(group("respiration")["state"]!.options).toMatchObject({ initial: "normal", choices: [...RESPIRATION_STATES] });
    expect(group("respiration")["turns"]!.options).toMatchObject({ nullable: true, initial: null, min: 0 });
    expect(healthyMedical()).toEqual({
      bleedout: { state: "inactive", rate: null },
      consciousness: { state: "conscious", cause: "", remaining: null, unit: "minute" },
      respiration: { state: "normal", turns: null },
    });
  });
});

describe("isUnconscious", () => {
  it("counts Comatose as unconscious", () => {
    expect(CONSCIOUSNESS_STATES.map(isUnconscious)).toEqual([false, true, true]);
  });
});

describe("medicalStateUpdate", () => {
  it("ending a Bleedout episode clears its rate override; Active and Stabilized keep it", () => {
    const bleeding = medical({ bleedout: { state: "active", rate: 2 } });
    expect(medicalStateUpdate(bleeding, "bleedout", "stabilized", null)).toEqual({ "bleedout.state": "stabilized" });
    expect(medicalStateUpdate(bleeding, "bleedout", "inactive", null)).toEqual({ "bleedout.state": "inactive", "bleedout.rate": null });
    expect(medicalStateUpdate(medical(), "bleedout", "active", null)).toEqual({ "bleedout.state": "active" });
  });

  it("returning to Conscious clears the cause and time; Unconscious ↔ Comatose keeps them", () => {
    const out = medical({ consciousness: { state: "unconscious", cause: "Gas", remaining: 0, unit: "round" } });
    expect(medicalStateUpdate(out, "consciousness", "comatose", null)).toEqual({ "consciousness.state": "comatose" });
    expect(medicalStateUpdate(out, "consciousness", "conscious", null)).toEqual({ "consciousness.state": "conscious", "consciousness.cause": "", "consciousness.remaining": null });
  });

  it("leaving Normal breathing starts the Turns at the capacity when known, and never overwrites a recorded count", () => {
    expect(medicalStateUpdate(medical(), "respiration", "holdingBreath", 6)).toEqual({ "respiration.state": "holdingBreath", "respiration.turns": 6 });
    expect(medicalStateUpdate(medical(), "respiration", "choking", null)).toEqual({ "respiration.state": "choking" });
    expect(medicalStateUpdate(medical({ respiration: { state: "holdingBreath", turns: 0 } }), "respiration", "suffocating", 6)).toEqual({ "respiration.state": "suffocating" });
    expect(medicalStateUpdate(medical({ respiration: { state: "choking", turns: 3 } }), "respiration", "normal", 6)).toEqual({ "respiration.state": "normal", "respiration.turns": null });
    // A negative capacity (a Change below zero) still starts at 0.
    expect(medicalStateUpdate(medical(), "respiration", "holdingBreath", -2)).toEqual({ "respiration.state": "holdingBreath", "respiration.turns": 0 });
  });

  it("refuses an unknown state", () => {
    expect(medicalStateUpdate(medical(), "bleedout", "dead", null)).toBeNull();
    expect(medicalStateUpdate(medical(), "consciousness", "asleep", null)).toBeNull();
    expect(medicalStateUpdate(medical(), "respiration", "", null)).toBeNull();
  });
});
