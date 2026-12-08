import { type Contributions } from "./contribution.js";

// Authored: current Fatigue levels. Never lowered by preparation, even
// when the maximum falls.
export type FatigueSource = {
  value: number;
};

// Prepared: the maximum (null when Toughness is unavailable) and the Test
// penalty the current levels impose (−5 each). The penalty is applied by
// Tests, not folded into Characteristics.
export type Fatigue = FatigueSource & {
  max: number | null;
  penalty: number;
  contributions: Contributions;
};

export function fatigueField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    value: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
  });
}
