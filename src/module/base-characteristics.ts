import { CHARACTERISTIC_IDS, type CharacteristicId } from "./characteristic.js";
import { type Result, err } from "./result.js";

// A complete foundational Characteristic lineup. Every Characteristic is
// explicit, and each one may be independently absent:
//   null — the character doesn't have that Characteristic at all (a
//          creature with no Leadership, say); intentional, not an error;
//   0    — the character has it, at zero (mechanically significant —
//          usually an injured or compromised character);
//   n>0  — the character has it, at n.
// Never normalize one into the other. Absence of a lineup altogether is
// the whole structure being null where a schema allows it: an incomplete
// profile, which is different from a complete one with absences.
export type BaseCharacteristics = Record<CharacteristicId, number | null>;

// One row of a presence editor: whether the value is present at all, and
// (only when present) its raw input. Shared by the ordinary and Mythic
// Base Characteristics editors.
export type PresenceInput = { present: boolean; value: string };

// Parses one presence row. An absent row is null regardless of its input;
// a present row needs a whole number of zero or more (a blank present row
// is invalid, not zero). Undefined marks an invalid row.
export function parsePresenceInput(row: PresenceInput | undefined): number | null | undefined {
  if (!row?.present) return null;
  const text = row.value.trim();
  const value = Number(text);
  if (text === "" || !Number.isInteger(value) || value < 0) return undefined;
  return value;
}

// Parses the editor's ten rows. Errors name each offending Characteristic
// ID, in Characteristic order. A missing row is absent, like an unchecked
// one.
export function parseBaseCharacteristics(
  raw: Partial<Record<CharacteristicId, PresenceInput>>,
): Result<BaseCharacteristics, CharacteristicId[]> {
  const invalid: CharacteristicId[] = [];
  const values: Partial<BaseCharacteristics> = {};
  for (const id of CHARACTERISTIC_IDS) {
    const value = parsePresenceInput(raw[id]);
    if (value === undefined) invalid.push(id);
    else values[id] = value;
  }
  if (invalid.length > 0) return err(invalid);
  return { ok: true, value: values as BaseCharacteristics, warnings: [] };
}

// Whether the lineup has the Characteristic (zero counts; null doesn't).
export function hasCharacteristic(lineup: BaseCharacteristics, id: CharacteristicId): boolean {
  const value = lineup[id];
  return value !== null && value !== undefined;
}

// Required schemas start null too, until first authored: ten zeros would
// read as a complete (and badly injured) profile, and ten nulls as a
// complete creature with no Characteristics at all. A required lineup can
// only be edited once set, never cleared back to null — that is enforced
// by the sheet, not the schema, which only distinguishes "set" from "not
// yet set". Every key is required in a set lineup; its value may be null.
export function baseCharacteristicsField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField(
    Object.fromEntries(
      CHARACTERISTIC_IDS.map((id) => [id, new NumberField({ required: true, nullable: true, initial: null, integer: true, min: 0 })]),
    ),
    { required: true, nullable: true, initial: null },
  );
}
