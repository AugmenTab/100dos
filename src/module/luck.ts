import { type Contributions } from "./contribution.js";

// Authored: current Luck, purchased Luck upgrades and permanently burnt
// Luck. Only the first seven purchases count (a maximum of 13 before
// Changes); more is diagnosed, never removed.
export type LuckSource = {
  value: number;
  purchased: number;
  burnt: number;
};

// Prepared: the maximum. Current Luck is never adjusted to fit it. Null
// only when a custom baseline formula can't be calculated.
export type Luck = LuckSource & {
  max: number | null;
  contributions: Contributions;
};

export function luckField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    value: new NumberField({ required: true, initial: 0, integer: true }),
    purchased: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
    burnt: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
  });
}
