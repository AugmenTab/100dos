import { type Contributions, contributionsField } from "../contribution.js";

// An Item's unit value in the setting's currency. `base` is authored;
// `value` and its `contributions` are derived. Currency is generic: the
// system never names one (Credits, gold, …).
export type Price = {
  base: number;
  value: number;
  contributions: Contributions;
};

// Opt-in, informational combined value of an assembled object (see
// AssembledWeight). Never an additional contribution to an Actor's wealth.
export type AssembledPrice = Price & {
  assembled: number;
};

export function priceField(options: { assembled?: boolean } = {}): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    base: new NumberField({ required: true, initial: 0, min: 0 }),
    value: new NumberField({ required: true, initial: 0, min: 0 }),
    contributions: contributionsField({ integer: false }),
    ...(options.assembled ? { assembled: new NumberField({ required: true, initial: 0, min: 0 }) } : {}),
  });
}

// Until permanent modifications exist, the derived value is the authored base.
export function derivePrice(base: number, baseLabel: string): Omit<Price, "base"> {
  const value = Math.max(0, base);
  return { value, contributions: [{ label: baseLabel, value }] };
}
