import { type Contributions, contributionsField } from "../contribution.js";

// An Item's value in the setting's currency, in the same vocabulary as a
// Weight track. Currency is generic: the system never names one.
// - `base`: the authored unit price of one unmodified Item.
// - `each`: the derived unit price, after applicable modifications.
// - `total`: the Item's (or stack's) own value: `each` times quantity
//   where the type has one, otherwise `each`.
// - `contributions`: why `each` is what it is.
// Only `base` is authored; the rest is derived during data preparation.
export type Price = {
  base: number;
  each: number;
  total: number;
  contributions: Contributions;
};

// Opt-in, informational value of an assembled object: a Magazine with its
// contents, a Weapon with its installed Magazine (see AssembledWeight).
// Never an additional contribution to an Actor's wealth — see
// inventoryValue for how owned value is counted.
export type AssembledPrice = Price & {
  assembled: number;
};

export function priceField(options: { assembled?: boolean } = {}): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    base: new NumberField({ required: true, initial: 0, min: 0 }),
    each: new NumberField({ required: true, initial: 0, min: 0 }),
    total: new NumberField({ required: true, initial: 0, min: 0 }),
    contributions: contributionsField({ integer: false }),
    ...(options.assembled ? { assembled: new NumberField({ required: true, initial: 0, min: 0 }) } : {}),
  });
}

// Until permanent modifications exist, the derived unit price is the
// authored base.
export function derivePrice(base: number, quantity: number, baseLabel: string): Omit<Price, "base"> {
  const each = Math.max(0, base);
  return { each, total: each * Math.max(0, quantity), contributions: [{ label: baseLabel, value: each }] };
}

// Phase 02 first shipped Price as `{ base, value, contributions }`, with
// `value` derived. `base` carries over as is; the stale derived `value`
// is dropped (it's recomputed as `each` and `total`). Mutates and returns
// the given source fragment; running it again changes nothing.
export function migratePriceSource(price: unknown): unknown {
  if (price !== null && typeof price === "object" && "value" in price) delete (price as Record<string, unknown>)["value"];
  return price;
}
