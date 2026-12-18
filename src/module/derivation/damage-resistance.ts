import { ARMOR_RATING_DAMAGE_TYPES, type ArmorRating, type ArmorRatingDamageType } from "../armor-rating.js";
import { type BodyLocation, type BodyLocationType, orderedBodyLocations } from "../body-location.js";
import type { ChangeTarget } from "../change.js";
import { drLocationTarget, parseDrLocationTarget } from "../change-targets.js";
import type { Contribution } from "../contribution.js";
import type { ArmorAssignmentsSource as ArmorAssignments } from "../damage-resistance.js";
import { type BodyStateSource as BodyState, type LocationCondition, isOperational, locationState } from "../body-state.js";
import type { ArmorProtections } from "../items/armor-protection.js";
import type { ChangeIndex, CollectableItem } from "./collect.js";
import { applyChanges, changesFor } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { Anatomy } from "./composition.js";
import type { Diagnostics } from "./diagnostics.js";
import type { DerivationLabels } from "./labels.js";

// ── Damage Resistance (Mythic p.23) ─────────────────────────────────────
//
// Per Body Location of the resolved anatomy, per damage type (piercing,
// slashing, bludgeoning):
//   DR = TOU mod + Mythic TOU + Armor Rating, then `allDamageResistance`,
//        the location's category key and the exact-location
//        `drLocation:<sourceItemId>.<id>` Changes (each once), floored at 0
// A location's identity is its anatomy source Item plus its id there: ids
// repeat across sources (a duplicated Race keeps them), so exact-location
// Changes and explicit Armor assignments are both scoped by source.
// Universal is the weakest of the three, never authored.
//
// Armor: only equipped Armor at its collection's root (the collection's
// `equippedArmor`). Each protective region maps to one location:
//   1. an explicit assignment made for the current anatomy source (source
//      id → Armor Item id → region id → location id), when that location
//      exists; one to a location that doesn't is reported and ignored.
//      Assignments made for another source are kept but not consulted.
//   2. otherwise the single location with the same type, placement and
//      order; none or several is reported, and the region protects nothing
// Labels are presentation only, never identity.
//
// Overlap (provisional preview, not a layering rule): when several regions
// map to one location, each damage type takes the highest rating among
// them, never their sum, and the overlap is reported with the source of
// each track.
//
// A location's condition is authored per anatomy source and location (see
// body-state.ts). A Lost or Destroyed location has no operational DR
// (null, never 0) but keeps its Armor assignment, which applies again once
// the condition changes; every other condition prepares DR normally.
// Nothing heals, deletes or unfits anything here.
//
// Natural Armor (p.87): one rating for every location and damage
// type, from `naturalArmor` Changes (typically on a Race or Trait), whole
// and never below 0. Where worn Armor gives the damage type a rating above
// 0, it is halved, rounded down; where Items give that type 0 (no Armor,
// or Armor rated 0), it counts in full. Halving it for headshots belongs
// to damage execution, not here.


export type DrTrack = { value: number | null; contributions: Contribution[] };

export type PreparedDrLocation = BodyLocation & {
  key: string;
  // The anatomy source Item this location belongs to; with `key`, its
  // identity (see drLocationTarget).
  sourceItemId: string;
  // The recorded condition, and whether it leaves the location any
  // operational DR (not Lost or Destroyed). An operational location whose
  // `value` is null is unavailable (no TOU), which is a different thing.
  condition: LocationCondition;
  operational: boolean;
  piercing: DrTrack;
  slashing: DrTrack;
  bludgeoning: DrTrack;
  // The weakest of the three, what a single figure shows.
  value: number | null;
  // Every Armor region in play here: one, or several when they overlap.
  armorSources: { itemId: string; regionId: string; label: string }[];
};

export type DrStage = {
  locations: Record<string, PreparedDrLocation>;
  // Which location each equipped Armor region protects, or why none.
  regions: { itemId: string; regionId: string; locationId: string | null; problem: "unmatched" | "ambiguous" | null }[];
};

const CATEGORY_TARGETS: Record<BodyLocationType, ChangeTarget> = {
  head: "allHeadDamageResistance",
  torso: "allTorsoDamageResistance",
  arm: "allArmDamageResistance",
  leg: "allLegDamageResistance",
  wing: "allWingDamageResistance",
  tail: "allTailDamageResistance",
};

// drLocation:<sourceItemId>.<id> targets are dynamic: consumed when that
// source is the current anatomy and has the location, diagnosed
// (unknownDrLocationTarget) otherwise, including an unscoped legacy form.
export const DR_STAGE_TARGETS: readonly string[] = ["allDamageResistance", ...Object.values(CATEGORY_TARGETS), "naturalArmor"];

type Candidate = { itemId: string; regionId: string; label: string; rating: ArmorRating };

const shapeKey = (location: BodyLocation) => `${location.type}|${location.placement}|${location.order}`;

export function prepareDamageResistance(
  anatomy: Anatomy | null,
  stage: CharacteristicStage,
  equippedArmor: readonly CollectableItem[],
  assignments: ArmorAssignments,
  bodyState: BodyState,
  changes: ChangeIndex,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): DrStage {
  const locations: Record<string, PreparedDrLocation> = {};
  const regions: DrStage["regions"] = [];

  // Exact-location Changes naming a location this anatomy doesn't have.
  for (const target of changes.keys()) {
    if (!target.startsWith("drLocation:")) continue;
    const parsed = parseDrLocationTarget(target);
    if (parsed && anatomy && parsed.sourceItemId === anatomy.source.itemId && anatomy.locations[parsed.locationId]) continue;
    for (const change of changes.get(target) ?? []) diagnostics.push({ code: "unknownDrLocationTarget", itemId: change.itemId, changeId: change.id, target });
  }
  if (!anatomy) return { locations, regions };
  const sourceItemId = anatomy.source.itemId;

  // Locations by shape, built once, so fitting a region is a lookup.
  const byShape = new Map<string, string[]>();
  for (const [key, location] of Object.entries(anatomy.locations)) {
    const list = byShape.get(shapeKey(location));
    if (list) list.push(key);
    else byShape.set(shapeKey(location), [key]);
  }

  // Map every equipped region to a location.
  const covering = new Map<string, Candidate[]>();
  const sourceAssignments = assignments[sourceItemId] ?? {};
  for (const armor of equippedArmor) {
    const protection = (armor.system as { protection?: ArmorProtections }).protection ?? {};
    const assigned = sourceAssignments[armor.id] ?? {};
    for (const regionId of Object.keys(protection).sort()) {
      const region = protection[regionId]!;
      let locationId: string | null = null;
      let problem: "unmatched" | "ambiguous" | null = null;
      const explicit = assigned[regionId];
      if (explicit !== undefined && anatomy.locations[explicit]) {
        locationId = explicit;
      } else {
        if (explicit !== undefined) diagnostics.push({ code: "armorAssignmentInvalid", itemId: armor.id, detail: region.location.label || regionId, target: explicit });
        const matches = byShape.get(shapeKey(region.location)) ?? [];
        if (matches.length === 1) {
          locationId = matches[0]!;
        } else {
          problem = matches.length === 0 ? "unmatched" : "ambiguous";
          diagnostics.push({ code: problem === "unmatched" ? "armorRegionUnmatched" : "armorRegionAmbiguous", itemId: armor.id, detail: region.location.label || regionId });
        }
      }
      regions.push({ itemId: armor.id, regionId, locationId, problem });
      if (locationId === null) continue;
      const label = region.location.label ? `${armor.name} (${region.location.label})` : armor.name;
      const list = covering.get(locationId) ?? [];
      list.push({ itemId: armor.id, regionId, label, rating: region.rating });
      covering.set(locationId, list);
    }
  }

  const touMod = stage.characteristics.tou.mod.value;
  const mythicTou = stage.mythic.tou?.value ?? null;
  if (touMod === null) diagnostics.push({ code: "unavailableInput", target: "allDamageResistance", detail: "tou" });
  const naturalArmor = applyChanges({ value: 0, contributions: [] }, changesFor(changes, ["naturalArmor"]), {
    scope: stage.scope,
    labels: labels.changes,
    diagnostics,
    integer: true,
    minimum: 0,
  }).value;

  for (const location of orderedBodyLocations(anatomy.locations)) {
    const { key, ...shape } = location;
    const { condition } = locationState(bodyState, sourceItemId, key);
    const operational = isOperational(condition);
    const armor = covering.get(key) ?? [];
    if (armor.length > 1) diagnostics.push({ code: "armorOverlap", target: shape.label || key, detail: armor.map((entry) => entry.label).join(", ") });
    const locationChanges = changesFor(changes, ["allDamageResistance", CATEGORY_TARGETS[shape.type], drLocationTarget(sourceItemId, key)]);

    const track = (type: ArmorRatingDamageType): DrTrack => {
      if (!operational || touMod === null) return { value: null, contributions: [] };
      // Keyed, so the three tracks line up by source (Combat's DR table).
      const contributions: Contribution[] = [{ label: labels.term("toughnessModifier"), value: touMod, key: "toughnessModifier" }];
      if (mythicTou !== null && mythicTou !== 0) contributions.push({ label: labels.term("mythicToughness"), value: mythicTou, key: "mythicToughness" });
      const best = armor.reduce<Candidate | null>((top, entry) => (top === null || entry.rating[type] > top.rating[type] ? entry : top), null);
      if (best && best.rating[type] !== 0) contributions.push({ label: best.label, value: best.rating[type], key: `armor:${best.itemId}:${best.regionId}`, itemId: best.itemId });
      const armored = (best?.rating[type] ?? 0) > 0;
      const natural = armored ? Math.floor(naturalArmor / 2) : naturalArmor;
      if (natural !== 0) contributions.push({ label: labels.term(armored ? "naturalArmorHalved" : "naturalArmor"), value: natural, key: armored ? "naturalArmorHalved" : "naturalArmor" });
      const base = contributions.reduce((sum, entry) => sum + entry.value, 0);
      // The same Changes apply to all three tracks: report their formula
      // failures once, from the first.
      const result = applyChanges({ value: base, contributions }, locationChanges, {
        scope: stage.scope,
        labels: labels.changes,
        diagnostics: type === ARMOR_RATING_DAMAGE_TYPES[0] ? diagnostics : [],
        integer: true,
        minimum: 0,
        keyed: true,
      });
      return { value: result.value, contributions: result.contributions };
    };
    const tracks = Object.fromEntries(ARMOR_RATING_DAMAGE_TYPES.map((type) => [type, track(type)])) as Record<ArmorRatingDamageType, DrTrack>;
    const values = ARMOR_RATING_DAMAGE_TYPES.map((type) => tracks[type].value);
    locations[key] = {
      ...shape,
      key,
      sourceItemId,
      condition,
      operational,
      ...tracks,
      value: values.some((value) => value === null) ? null : Math.min(...(values as number[])),
      armorSources: armor.map(({ itemId, regionId, label }) => ({ itemId, regionId, label })),
    };
  }

  return { locations, regions };
}
