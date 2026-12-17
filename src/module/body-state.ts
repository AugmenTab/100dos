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

// Brings stored body state up to date, in place. Before Phase 18 a location
// stored only `destroyed`: true becomes the Destroyed condition and false
// (or a missing flag) Healthy. The flag is then gone, so a second run
// changes nothing, and a location that already has a condition and no
// flag is left exactly as it is. Every anatomy source is migrated alike,
// the current one or not, and only entries that are there are touched:
// nothing is added for locations without a record.
//
// A recorded condition is authoritative. Nothing rewrites a stored record
// wholesale, so editing one field of a legacy location (its condition,
// say) stores that field beside the old flag; the flag must not undo the
// edit on the next load. (A synthetic token's legacy delta is migrated on
// its own first; see documents/actor-delta.ts.)
export function migrateBodyStateSource(bodyState: unknown): unknown {
  if (!bodyState || typeof bodyState !== "object") return bodyState;
  for (const locations of Object.values(bodyState as Record<string, unknown>)) {
    if (!locations || typeof locations !== "object") continue;
    for (const entry of Object.values(locations as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      if (!("destroyed" in record)) continue;
      if (!isLocationCondition(record["condition"])) record["condition"] = record["destroyed"] === true ? "destroyed" : "healthy";
      delete record["destroyed"];
    }
  }
  return bodyState;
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
