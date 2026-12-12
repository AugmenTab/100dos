import { type PresenceInput, parsePresenceInput } from "./base-characteristics.js";
import { type Result, err } from "./result.js";

export type MythicCharacteristicId = "str" | "tou" | "agi";

export const MYTHIC_CHARACTERISTIC_IDS: MythicCharacteristicId[] = ["str", "tou", "agi"];

// Foundational Mythic Characteristic values. Each is independently
// nullable, and absence is distinct from zero:
//   null — the character does not possess that Mythic Characteristic;
//   0    — the character possesses it, at zero;
//   n>0  — the character possesses it, at n.
// Never normalize one into the other. Later modifications to Mythic
// Characteristics are Changes, not edits to this structure.
export type BaseMythicCharacteristics = Record<MythicCharacteristicId, number | null>;

// One row of the editor's form (the shared presence row).
export type MythicCharacteristicInput = PresenceInput;

// Parses the editor's form. An absent row stores null regardless of its
// input; a present row needs a whole number of zero or more (a blank
// present row is an error, not zero). Errors name each offending ID.
export function parseBaseMythicCharacteristics(
  raw: Partial<Record<MythicCharacteristicId, MythicCharacteristicInput>>,
): Result<BaseMythicCharacteristics, MythicCharacteristicId[]> {
  const invalid: MythicCharacteristicId[] = [];
  const values: Partial<BaseMythicCharacteristics> = {};
  for (const id of MYTHIC_CHARACTERISTIC_IDS) {
    const value = parsePresenceInput(raw[id]);
    if (value === undefined) invalid.push(id);
    else values[id] = value;
  }
  if (invalid.length > 0) return err(invalid);
  return { ok: true, value: values as BaseMythicCharacteristics, warnings: [] };
}

// Nullable as a whole (no Mythic profile supplied at all) and per value.
export function baseMythicCharacteristicsField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField(
    Object.fromEntries(
      MYTHIC_CHARACTERISTIC_IDS.map((id) => [
        id,
        new NumberField({ required: true, nullable: true, initial: null, integer: true, min: 0 }),
      ]),
    ),
    { required: true, nullable: true, initial: null },
  );
}

// ── Personal Mythic advancements ─────────────────────────────────────────
//
// The character's own purchased Mythic advancement counts, stored on the
// Actor. Each is +1 to a present Mythic Characteristic, at most two per
// Characteristic (generalizing Mythic CU1 p.70's schedule to every Race
// and Trait; permission is the GM's). A purchase never establishes an
// absent Mythic Characteristic, and the count survives the Characteristic's
// loss, applying again when it returns.
export type MythicAdvances = Record<MythicCharacteristicId, number>;

export const MAX_MYTHIC_ADVANCE = 2;

export function emptyMythicAdvances(): MythicAdvances {
  return { str: 0, tou: 0, agi: 0 };
}

export function mythicAdvancesField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField(
    Object.fromEntries(
      MYTHIC_CHARACTERISTIC_IDS.map((id) => [
        id,
        new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0, max: MAX_MYTHIC_ADVANCE }),
      ]),
    ),
  );
}
