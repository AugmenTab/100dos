import type { PreparedDrLocation } from "./derivation/damage-resistance.js";

// A body location as it exists on an Actor: the resolved anatomy plus its
// Damage Resistance per damage type. Entirely derived
// (derivation/damage-resistance.ts); nothing here is stored.
export type DamageResistanceLocation = PreparedDrLocation;

// Keyed by the location's stable identifier ("system.dr.frontLeftLeg").
export type DamageResistanceLocations = Record<string, DamageResistanceLocation>;

// What a player or GM authors about a body, keyed by the anatomy's source
// Item id and then the location id, so switching Race away and back keeps
// each body's own state and a different anatomy never inherits it.
export type BodyStateSource = Record<string, Record<string, { destroyed: boolean }>>;

// Explicit Armor fitting, for regions that don't match a location by type,
// placement and order alone: Armor Item id → protective region id →
// location id. Written only by an author's action, never by preparation.
export type ArmorAssignmentsSource = Record<string, Record<string, string>>;

export function bodyStateField(): foundry.data.fields.TypedObjectField {
  const { BooleanField, SchemaField, TypedObjectField } = foundry.data.fields;
  const location = new SchemaField({ destroyed: new BooleanField({ required: true, initial: false }) });
  return new TypedObjectField(new TypedObjectField(location), { required: true, initial: {} });
}

export function armorAssignmentsField(): foundry.data.fields.TypedObjectField {
  const { StringField, TypedObjectField } = foundry.data.fields;
  return new TypedObjectField(new TypedObjectField(new StringField({ required: true, blank: false })), { required: true, initial: {} });
}
