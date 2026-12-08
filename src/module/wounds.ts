import { type Contributions } from "./contribution.js";

// Authored: current Wounds (may go negative: death thresholds aren't
// validation limits), the temporary pool, and purchased Wound upgrades.
export type WoundsSource = {
  value: number;
  temp: number;
  upgrades: number;
};

// Prepared: the maximum, null when Toughness is unavailable. Preparation
// never changes the current value, even when the maximum falls below it.
export type Wounds = WoundsSource & {
  max: number | null;
  contributions: Contributions;
};

export function woundsField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    value: new NumberField({ required: true, initial: 0, integer: true }),
    temp: new NumberField({ required: true, initial: 0, integer: true }),
    upgrades: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
  });
}
