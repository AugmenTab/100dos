export type Contribution = {
  label: string;
  value: number;
  // Optional identity, for presentations that line up one source's
  // Contributions across several statistics (Damage Resistance's three
  // tracks): two sources sharing a label keep distinct keys. Never shown.
  key?: string;
  // The contributing Item, when one is unambiguous.
  itemId?: string;
};

export type Contributions = Contribution[];

// Contributions are whole numbers by default. Physical quantities (Weight,
// Price) explain fractional values, so they opt out.
export function contributionsField(options: { integer?: boolean } = {}): foundry.data.fields.ArrayField {
  const { ArrayField, SchemaField, StringField, NumberField } = foundry.data.fields;
  return new ArrayField(
    new SchemaField({
      label: new StringField({ required: true, initial: "" }),
      value: new NumberField({ required: true, initial: 0, integer: options.integer ?? true }),
    }),
    { required: true, initial: [] },
  );
}
