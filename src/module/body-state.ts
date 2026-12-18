// ── Body Location state ─────────────────────────────────────────────────
//
// What a player or GM records about one location of one anatomy: its
// condition, any bone injury, and whether it is splinted. Stored at
// `system.bodyState[sourceItemId][locationId]`, keyed by the anatomy's
// source Item (the Race or Soldier Type supplying Body Locations) and the
// location's id there, so switching away and back restores each body's own
// state and a different anatomy never inherits it.
//
// The three fields are independent: editing one never changes another.
// Broken is a valid condition with no bone injury (a mechanical arm), and a
// Useless arm keeps its condition after a Shatter heals. Lost means the
// part is absent; Destroyed means it is present but destroyed (a repair
// could restore it where only regrowth restores a Lost one). Both leave the
// location with no operational Damage Resistance.
//
// The map is sparse: a location with nothing recorded reads as the
// defaults (healthy, no bone injury, not splinted) without anything being
// written for it, and a source that isn't the current anatomy keeps its
// entries untouched.

import type { BodyLocationType } from "./body-location.js";

export type LocationCondition = "healthy" | "broken" | "useless" | "destroyed" | "lost";

export const LOCATION_CONDITIONS: readonly LocationCondition[] = ["healthy", "broken", "useless", "destroyed", "lost"];

export type BoneInjury = "none" | "fracture" | "shatter";

export const BONE_INJURIES: readonly BoneInjury[] = ["none", "fracture", "shatter"];

export type LocationState = {
  condition: LocationCondition;
  bone: BoneInjury;
  splinted: boolean;
};

// anatomy source Item id → location id → state.
export type BodyStateSource = Record<string, Record<string, LocationState>>;

export const HEALTHY_LOCATION: Readonly<LocationState> = Object.freeze({ condition: "healthy", bone: "none", splinted: false });

// A location's recorded state, or the healthy defaults when nothing is
// recorded for it. Never materializes anything.
export function locationState(bodyState: BodyStateSource | undefined, sourceItemId: string, locationId: string): LocationState {
  const recorded = bodyState?.[sourceItemId]?.[locationId];
  return recorded ? { ...HEALTHY_LOCATION, ...recorded } : { ...HEALTHY_LOCATION };
}

// Whether a location in this condition has operational Damage Resistance.
// A Lost part is absent and a Destroyed one is present but destroyed:
// neither protects. Every other condition prepares DR normally.
export function isOperational(condition: LocationCondition): boolean {
  return condition !== "lost" && condition !== "destroyed";
}

export function isLocationCondition(value: unknown): value is LocationCondition {
  return typeof value === "string" && (LOCATION_CONDITIONS as readonly string[]).includes(value);
}

export function isBoneInjury(value: unknown): value is BoneInjury {
  return typeof value === "string" && (BONE_INJURIES as readonly string[]).includes(value);
}

// ── Which fields apply to a location ────────────────────────────────────
//
// By category (Mythic CU1 pp. 41–44):
//
//   Head                   Healthy, Lost, Destroyed   no bone, no splint
//   Torso                  Healthy, Lost, Destroyed   bone injury, no splint
//   Arm, Leg, Wing, Tail   every condition            bone injury, splint
//
// A Lost part has nothing left to break or splint: its bone injury and
// splint are disabled, whatever the category, but kept as stored, so
// correcting the condition restores them. Destroyed keeps the category's
// usual fields. Within a category the fields stay independent: a Torso can
// have a Shatter without any limb condition, and an arm can be Broken with
// no bone injury. The one rule for both what Medical shows and what a
// write accepts (medical-context.ts, medical-writes.ts).

export type BodyFieldUse = "editable" | "disabled" | "inapplicable";

const CORE_CONDITIONS: readonly LocationCondition[] = ["healthy", "destroyed", "lost"];

// The conditions a location of this category can have, in display order.
export function allowedConditions(type: BodyLocationType): readonly LocationCondition[] {
  return type === "head" || type === "torso" ? LOCATION_CONDITIONS.filter((condition) => CORE_CONDITIONS.includes(condition)) : LOCATION_CONDITIONS;
}

// How a location of this category, in this condition, takes one field.
export function bodyFieldUse(type: BodyLocationType, condition: LocationCondition, field: keyof LocationState): BodyFieldUse {
  if (field === "condition") return "editable";
  const applies = field === "bone" ? type !== "head" : type !== "head" && type !== "torso";
  if (!applies) return "inapplicable";
  return condition === "lost" ? "disabled" : "editable";
}

export function bodyStateField(): foundry.data.fields.TypedObjectField {
  const { BooleanField, SchemaField, StringField, TypedObjectField } = foundry.data.fields;
  const location = new SchemaField({
    condition: new StringField({ required: true, initial: "healthy", choices: [...LOCATION_CONDITIONS] }),
    bone: new StringField({ required: true, initial: "none", choices: [...BONE_INJURIES] }),
    splinted: new BooleanField({ required: true, initial: false }),
  });
  return new TypedObjectField(new TypedObjectField(location), { required: true, initial: {} });
}
