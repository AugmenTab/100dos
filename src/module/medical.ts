// ── The character's recorded medical state ──────────────────────────────
//
// Three dedicated controls, each recording what is actually happening to
// the character, independent of any threshold warning: a player or GM can
// record stabilization at negative Wounds, consciousness despite Fatigue,
// or loss of breath at full Wounds. Nothing here is derived, and nothing
// changes them but an author's edit: no countdown, damage, awakening or
// death in the alpha. Editing a resource never changes them, and changing
// one of them never edits a resource.
//
// Defaults describe a healthy character. Zero and unknown stay distinct:
// a number that hasn't been recorded is null, never 0.

export type BleedoutState = "inactive" | "active" | "stabilized";

export const BLEEDOUT_STATES: readonly BleedoutState[] = ["inactive", "active", "stabilized"];

// Bleedout: the state, and an optional current rate (Wounds per Turn) that
// overrides the effective default rate (the `bleedoutRate` statistic) for
// this episode, as when a Trauma Kit slows the loss. Null uses the default.
// Ending the episode (back to Inactive) clears the override; Stabilized
// halts loss and stays until changed. Positive Wounds can bleed out.
export type Bleedout = {
  state: BleedoutState;
  rate: number | null;
};

export type ConsciousnessState = "conscious" | "unconscious" | "comatose";

export const CONSCIOUSNESS_STATES: readonly ConsciousnessState[] = ["conscious", "unconscious", "comatose"];

export type MedicalTimeUnit = "round" | "minute" | "hour";

export const MEDICAL_TIME_UNITS: readonly MedicalTimeUnit[] = ["round", "minute", "hour"];

// Consciousness: Comatose counts as unconscious for every rule that applies
// to both. An optional cause, and the time remaining with its unit; an
// unknown time (null) is not zero.
export type Consciousness = {
  state: ConsciousnessState;
  cause: string;
  remaining: number | null;
  unit: MedicalTimeUnit;
};

export type RespirationState = "normal" | "holdingBreath" | "suffocating" | "choking";

export const RESPIRATION_STATES: readonly RespirationState[] = ["normal", "holdingBreath", "suffocating", "choking"];

// Respiration: Turns of breath left, editable and possibly 0; null when not
// recorded. Leaving Normal starts it at the breath capacity when that is
// known (a write the control makes, never preparation), and the author can
// correct it at any time.
export type Respiration = {
  state: RespirationState;
  turns: number | null;
};

export type MedicalSource = {
  bleedout: Bleedout;
  consciousness: Consciousness;
  respiration: Respiration;
};

export function healthyMedical(): MedicalSource {
  return {
    bleedout: { state: "inactive", rate: null },
    consciousness: { state: "conscious", cause: "", remaining: null, unit: "minute" },
    respiration: { state: "normal", turns: null },
  };
}

// Comatose implies unconscious.
export function isUnconscious(state: ConsciousnessState): boolean {
  return state !== "conscious";
}

// The update a control's new state makes: the state itself, plus the
// episode bookkeeping the rules above describe, and nothing else. Returns
// paths relative to `system.medical`.
//   - Bleedout back to Inactive clears the rate override; Active and
//     Stabilized keep it.
//   - Back to Conscious clears the cause and time; Unconscious and
//     Comatose keep them, so moving between the two loses nothing.
//   - Respiration back to Normal clears the Turns left; leaving Normal
//     with none recorded starts them at the capacity, when it is known.
export function medicalStateUpdate(
  current: MedicalSource,
  control: "bleedout" | "consciousness" | "respiration",
  state: string,
  breathCapacity: number | null,
): Record<string, unknown> | null {
  switch (control) {
    case "bleedout": {
      if (!(BLEEDOUT_STATES as readonly string[]).includes(state)) return null;
      const update: Record<string, unknown> = { "bleedout.state": state };
      if (state === "inactive" && current.bleedout.rate !== null) update["bleedout.rate"] = null;
      return update;
    }
    case "consciousness": {
      if (!(CONSCIOUSNESS_STATES as readonly string[]).includes(state)) return null;
      const update: Record<string, unknown> = { "consciousness.state": state };
      if (state === "conscious") {
        if (current.consciousness.cause !== "") update["consciousness.cause"] = "";
        if (current.consciousness.remaining !== null) update["consciousness.remaining"] = null;
      }
      return update;
    }
    case "respiration": {
      if (!(RESPIRATION_STATES as readonly string[]).includes(state)) return null;
      const update: Record<string, unknown> = { "respiration.state": state };
      if (state === "normal") {
        if (current.respiration.turns !== null) update["respiration.turns"] = null;
      } else if (current.respiration.turns === null && breathCapacity !== null) {
        update["respiration.turns"] = Math.max(0, breathCapacity);
      }
      return update;
    }
  }
}

export function medicalField(): foundry.data.fields.SchemaField {
  const { NumberField, SchemaField, StringField } = foundry.data.fields;
  const count = () => new NumberField({ required: true, nullable: true, initial: null, integer: true, min: 0 });
  return new SchemaField({
    bleedout: new SchemaField({
      state: new StringField({ required: true, initial: "inactive", choices: [...BLEEDOUT_STATES] }),
      rate: count(),
    }),
    consciousness: new SchemaField({
      state: new StringField({ required: true, initial: "conscious", choices: [...CONSCIOUSNESS_STATES] }),
      cause: new StringField({ required: true, initial: "" }),
      remaining: count(),
      unit: new StringField({ required: true, initial: "minute", choices: [...MEDICAL_TIME_UNITS] }),
    }),
    respiration: new SchemaField({
      state: new StringField({ required: true, initial: "normal", choices: [...RESPIRATION_STATES] }),
      turns: count(),
    }),
  });
}
