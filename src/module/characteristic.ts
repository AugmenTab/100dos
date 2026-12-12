// advances.ts imports CHARACTERISTIC_IDS from here; the limits are only
// read when a schema is built, after both modules have loaded.
import { MAX_ADVANCE, MIN_ADVANCE } from "./advances.js";
import { type Contributions } from "./contribution.js";

// What a player authors for one Characteristic. Everything else about it is
// derived (see derivation/characteristics.ts).
//   creation  the points allocated at character creation (no budget is
//             enforced: the GM checks the allowance)
//   advances  the character's own purchased Advancements, 0–5
//   temp      a signed temporary adjustment
export type CharacteristicSource = {
  creation: number;
  advances: number;
  temp: number;
};

export type CharacteristicModifier = {
  // Null when the Characteristic itself is unavailable.
  value: number | null;
  contributions: Contributions;
};

// Whether a Characteristic exists for the character:
//   present     the composition supplies it (possibly at zero);
//   absent      the composition's complete profile intentionally omits
//               it (not an authoring error);
//   incomplete  no complete profile is supplied at all (an unfinished
//               character, which is diagnosed).
// Only a present Characteristic has a value and modifier.
export type CharacteristicAvailability = "present" | "absent" | "incomplete";

// A prepared Characteristic: the authored fields plus what preparation
// derives. `value` is null unless the Characteristic is present: never a
// stand-in zero. The authored creation allocation, advances and temporary
// adjustment stay stored while it's unavailable, and apply again when it
// returns.
export type Characteristic = CharacteristicSource & {
  available: CharacteristicAvailability;
  base: number | null;
  // The applied Advancement count (0–5) from every source, and whether
  // the sources together reach the cap (a further personal advance would
  // be wasted).
  advancement: number;
  // Where the applied count comes from, in Advancements: each Race,
  // Soldier Type and Template source, the character's purchases, and any
  // cap adjustment. Sums to `advancement`.
  advancementContributions: Contributions;
  advancesAtCap: boolean;
  value: number | null;
  contributions: Contributions;
  mod: CharacteristicModifier;
};

export type CharacteristicId =
  | "str"
  | "tou"
  | "agi"
  | "wfr"
  | "wfm"
  | "int"
  | "per"
  | "crg"
  | "cha"
  | "ldr";

// Ordered runtime companion to CharacteristicId — TS unions carry no
// iteration order of their own, but other schemas (e.g. Skill's `choices`
// constraint) need every valid ID as a real array.
export const CHARACTERISTIC_IDS: CharacteristicId[] = [
  "str",
  "tou",
  "agi",
  "wfr",
  "wfm",
  "int",
  "per",
  "crg",
  "cha",
  "ldr",
];

export type Characteristics = Record<CharacteristicId, Characteristic>;

// The ten Characteristic IDs are reserved: any other system that stores a
// Characteristic-or-something-else target as a bare string (e.g. Education's
// EducationTarget) distinguishes the two cases by membership in this list,
// rather than a tagged/wrapped value.
export function isCharacteristicId(value: string): value is CharacteristicId {
  return (CHARACTERISTIC_IDS as string[]).includes(value);
}

export type CharacteristicsSource = Record<CharacteristicId, CharacteristicSource>;

// Only the authored fields are stored. Prepared fields stored by older
// development builds are dropped on load and never read.
function characteristicField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    creation: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
    advances: new NumberField({ required: true, initial: 0, integer: true, min: MIN_ADVANCE, max: MAX_ADVANCE }),
    temp: new NumberField({ required: true, initial: 0, integer: true }),
  });
}

export function characteristicsField(): foundry.data.fields.SchemaField {
  const { SchemaField } = foundry.data.fields;
  return new SchemaField({
    str: characteristicField(),
    tou: characteristicField(),
    agi: characteristicField(),
    wfr: characteristicField(),
    wfm: characteristicField(),
    int: characteristicField(),
    per: characteristicField(),
    crg: characteristicField(),
    cha: characteristicField(),
    ldr: characteristicField(),
  });
}
