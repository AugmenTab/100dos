import { type Contributions, contributionsField } from "../contribution.js";

// One weight track. `base` is the authored unit weight; `each` (derived
// unit weight), `total` (derived weight of the whole stack, i.e. `each`
// times quantity where the type has one) and `contributions` (why `each`
// is what it is) are derived during data preparation and never authored.
export type WeightValue = {
  base: number;
  each: number;
  total: number;
  contributions: Contributions;
};

// Actual weight is the Item's physical weight; felt weight is the burden it
// imposes for carrying capacity. They are usually equal, but some Items
// (Armor) reduce their felt weight.
export type Weight = {
  felt: WeightValue;
  actual: WeightValue;
};

// Opt-in for Items that are assembled from other owned objects (a Weapon
// with its Magazine and ammunition, a Magazine with its contents). The
// assembled figure is informational only: every owned object is counted
// once, by its own Item, for inventory and encumbrance.
export type AssembledWeight = Weight & {
  assembled: number;
};

function weightValueField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    base: new NumberField({ required: true, initial: 0, min: 0 }),
    each: new NumberField({ required: true, initial: 0, min: 0 }),
    total: new NumberField({ required: true, initial: 0, min: 0 }),
    contributions: contributionsField({ integer: false }),
  });
}

export function weightField(options: { assembled?: boolean } = {}): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    felt: weightValueField(),
    actual: weightValueField(),
    ...(options.assembled ? { assembled: new NumberField({ required: true, initial: 0, min: 0 }) } : {}),
  });
}

// The derived part of one weight track. Until Item-scoped Changes exist the
// only contribution is the authored base.
export function deriveWeightValue(base: number, quantity: number, baseLabel: string): Omit<WeightValue, "base"> {
  const each = Math.max(0, base);
  return {
    each,
    total: each * Math.max(0, quantity),
    contributions: [{ label: baseLabel, value: each }],
  };
}

// A physical type whose felt weight is derived, not authored: unequipped it
// is the actual weight, and equipped (worn) it is the actual weight times
// the type's factor. Carried but unequipped, an object burdens its bearer
// by its whole weight.
export type EquippedFeltWeight = {
  factor: number;
  // The contribution label for the equipped reduction.
  label: string;
};

// The types whose felt weight is derived (see EquippedFeltWeight), so their
// sheets show it read-only. Their stored `felt.base` is ignored.
export const DERIVED_FELT_WEIGHT_TYPES: ReadonlySet<string> = new Set(["armor"]);

// The derived felt track for a type with an EquippedFeltWeight, from the
// already-derived actual track. The contributions say why: the actual
// weight, then the equipped reduction when there is one.
export function deriveEquippedFeltWeight(
  actual: Pick<WeightValue, "each">,
  quantity: number,
  equipped: boolean,
  felt: EquippedFeltWeight,
  actualLabel: string,
): Omit<WeightValue, "base"> {
  const factor = Math.max(0, felt.factor);
  const each = equipped ? actual.each * factor : actual.each;
  const contributions = [{ label: actualLabel, value: actual.each }];
  if (each !== actual.each) contributions.push({ label: felt.label, value: each - actual.each });
  return { each, total: each * Math.max(0, quantity), contributions };
}

// Before Phase 02 a weight track was `{ each, total }`, with `each` the
// authored value. A track with no `base` takes it from `each`, so authored
// values survive. Mutates and returns the given source fragment.
export function migrateWeightSource(weight: unknown): unknown {
  if (weight === null || typeof weight !== "object") return weight;
  for (const track of ["felt", "actual"] as const) {
    const value = (weight as Record<string, unknown>)[track];
    if (value === null || typeof value !== "object") continue;
    const record = value as Record<string, unknown>;
    if (record["base"] === undefined && typeof record["each"] === "number") record["base"] = record["each"];
  }
  return weight;
}

// The update for authoring a new actual base weight. Felt weight follows
// actual weight while the two are equal (the usual case), so authoring one
// number is enough; once felt weight differs, it is left alone.
export function actualWeightUpdate(weight: Pick<Weight, "felt" | "actual">, base: number): Record<string, number> {
  const update: Record<string, number> = { "system.weight.actual.base": base };
  if (weight.felt.base === weight.actual.base) update["system.weight.felt.base"] = base;
  return update;
}
