import { type DamageType } from "./items/damage.js";

// Protection against each physical Damage Type. Standalone, so Armor,
// Natural Armor, Physical Shields and Actor Damage Resistance can all
// compose it. Uniform (modern) and differentiated (medieval) protection
// are the same structure: equality is not a separate state.
export type ArmorRating = {
  piercing: number;
  slashing: number;
  bludgeoning: number;
};

// The authored Damage Types, in presentation order (P, S, B). Universal
// is never authored: it is derived (universalArmorRating).
export type ArmorRatingDamageType = keyof ArmorRating;

export const ARMOR_RATING_DAMAGE_TYPES: ArmorRatingDamageType[] = ["piercing", "slashing", "bludgeoning"];

export const EMPTY_ARMOR_RATING: Readonly<ArmorRating> = Object.freeze({ piercing: 0, slashing: 0, bludgeoning: 0 });

export function uniformArmorRating(value: number): ArmorRating {
  return { piercing: value, slashing: value, bludgeoning: value };
}

export function isUniformArmorRating(rating: ArmorRating): boolean {
  return rating.piercing === rating.slashing && rating.slashing === rating.bludgeoning;
}

// Universal Damage resolves against the weakest of the three.
export function universalArmorRating(rating: ArmorRating): number {
  return Math.min(rating.piercing, rating.slashing, rating.bludgeoning);
}

// The rating that applies to one Damage Type, from the system's own Damage
// Type vocabulary. Resolution only: no combat is executed here.
export function applicableArmorRating(rating: ArmorRating, damageType: DamageType): number {
  return damageType === "universal" ? universalArmorRating(rating) : rating[damageType];
}

function ratingValueField(): foundry.data.fields.NumberField {
  const { NumberField } = foundry.data.fields;
  return new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0 });
}

export function armorRatingField(): foundry.data.fields.SchemaField {
  const { SchemaField } = foundry.data.fields;
  return new SchemaField({
    piercing: ratingValueField(),
    slashing: ratingValueField(),
    bludgeoning: ratingValueField(),
  });
}
