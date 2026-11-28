export type Contribution = {
  label: string;
  value: number;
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
