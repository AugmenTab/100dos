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
// placement and order alone, scoped like body state: anatomy source Item
// id → Armor Item id → protective region id → location id. Location ids
// are unique only within one source, so an assignment made for one
// anatomy never lands on another that happens to share the id; switching
// away and back keeps it. Written only by an author's action, never by
// preparation.
export type ArmorAssignmentsSource = Record<string, Record<string, Record<string, string>>>;

export function bodyStateField(): foundry.data.fields.TypedObjectField {
  const { BooleanField, SchemaField, TypedObjectField } = foundry.data.fields;
  const location = new SchemaField({ destroyed: new BooleanField({ required: true, initial: false }) });
  return new TypedObjectField(new TypedObjectField(location), { required: true, initial: {} });
}

export function armorAssignmentsField(): foundry.data.fields.TypedObjectField {
  const { StringField, TypedObjectField } = foundry.data.fields;
  const regions = new TypedObjectField(new StringField({ required: true, blank: false }));
  return new TypedObjectField(new TypedObjectField(regions), { required: true, initial: {} });
}
