import { type BodyLocation, orderedBodyLocations } from "./body-location.js";
import type { EffectLocation } from "./items/effect-duration.js";

// The Body Location a Medical Effect concerns, resolved against its
// Actor's current anatomy. A specific location is two stable keys (the
// anatomy's source Item and the location's id there, as body-state.ts
// keys them), never a label or a position: a link to a location the
// current anatomy doesn't have stays unavailable until someone reassigns
// it, and is never matched to another limb that looks the same.

export type AnatomyLocation = BodyLocation & { sourceItemId: string };

// A location as listed: its keys and a label that tells repeated labels
// apart ("Leg 1", "Leg 2") in anatomy order.
export type LocationOption = { sourceItemId: string; locationId: string; label: string };

export type LocationText = {
  category: (type: BodyLocation["type"]) => string;
  repeated: (label: string, n: number) => string;
};

// Every location of the current anatomy in display order, labelled so no
// two read alike: a blank label reads as its category, and a label that
// repeats is numbered in display order.
export function locationOptions(locations: Record<string, AnatomyLocation>, text: LocationText): LocationOption[] {
  const ordered = orderedBodyLocations(locations);
  const base = ordered.map((location) => location.label.trim() || text.category(location.type));
  const counts = new Map<string, number>();
  for (const label of base) counts.set(label, (counts.get(label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return ordered.map((location, index) => {
    const label = base[index]!;
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return { sourceItemId: location.sourceItemId, locationId: location.key, label: counts.get(label)! > 1 ? text.repeated(label, n) : label };
  });
}

// What an Effect's location reads as on this Actor.
export type ResolvedLocation =
  | { kind: "none" }
  | { kind: "wholeBody" }
  | { kind: "location"; option: LocationOption }
  | { kind: "unavailable"; sourceItemId: string | null; locationId: string | null };

export function resolveEffectLocation(location: EffectLocation, options: readonly LocationOption[]): ResolvedLocation {
  if (location.scope === "wholeBody") return { kind: "wholeBody" };
  if (location.scope !== "location") return { kind: "none" };
  const option = options.find((candidate) => candidate.sourceItemId === location.sourceItemId && candidate.locationId === location.locationId);
  return option ? { kind: "location", option } : { kind: "unavailable", sourceItemId: location.sourceItemId, locationId: location.locationId };
}

// The select value for a location choice and back. "none", "wholeBody",
// or "location:<sourceItemId>:<locationId>" (ids hold no colon).
export function locationChoiceValue(location: EffectLocation): string {
  if (location.scope === "location") return `location:${location.sourceItemId ?? ""}:${location.locationId ?? ""}`;
  return location.scope;
}

export function locationFromChoice(value: string): EffectLocation | null {
  if (value === "none" || value === "wholeBody") return { scope: value, sourceItemId: null, locationId: null };
  const match = /^location:([^:]+):([^:]+)$/.exec(value);
  return match ? { scope: "location", sourceItemId: match[1]!, locationId: match[2]! } : null;
}
