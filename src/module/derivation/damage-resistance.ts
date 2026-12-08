import { ARMOR_RATING_DAMAGE_TYPES, type ArmorRating, type ArmorRatingDamageType } from "../armor-rating.js";
import { type BodyLocation, type BodyLocationType, orderedBodyLocations } from "../body-location.js";
import type { ChangeTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import type { ArmorAssignmentsSource as ArmorAssignments, BodyStateSource as BodyState } from "../damage-resistance.js";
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
//        the location's category key and `drLocation:<id>` Changes (each
//        once), floored at 0
// Universal is the weakest of the three, never authored.
//
// Armor: only equipped Armor at its collection's root (the collection's
// `equippedArmor`). Each protective region maps to one location:
//   1. an explicit assignment (Armor Item id + region id → location id),
//      when that location exists in the anatomy; an assignment to a
//      location that doesn't is reported and ignored
//   2. otherwise the single location with the same type, placement and
//      order; none or several is reported, and the region protects nothing
// Labels are presentation only, never identity.
//
// Overlap (provisional preview, not a layering rule): when several regions
// map to one location, each damage type takes the highest rating among
// them, never their sum, and the overlap is reported with the source of
// each track.
//
// Destroyed state is authored per anatomy source and location (see
// body-state.ts). A destroyed location shows no operational DR (null);
// nothing heals or deletes it here.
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
  destroyed: boolean;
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

// drLocation:<id> targets are dynamic: consumed when the location exists,
// diagnosed (unknownDrLocationTarget) when it doesn't.
export const DR_STAGE_TARGETS: readonly string[] = ["allDamageResistance", ...Object.values(CATEGORY_TARGETS), "naturalArmor"];

type Candidate = { itemId: string; regionId: string; label: string; rating: ArmorRating };

const sameShape = (a: BodyLocation, b: BodyLocation) => a.type === b.type && a.placement === b.placement && a.order === b.order;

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

  // drLocation:<id> Changes naming a location this anatomy doesn't have.
  for (const target of changes.keys()) {
    if (!target.startsWith("drLocation:")) continue;
    const id = target.slice("drLocation:".length);
    if (anatomy?.locations[id]) continue;
    for (const change of changes.get(target) ?? []) diagnostics.push({ code: "unknownDrLocationTarget", itemId: change.itemId, changeId: change.id, target });
  }
  if (!anatomy) return { locations, regions };

  // Map every equipped region to a location.
  const covering = new Map<string, Candidate[]>();
  for (const armor of equippedArmor) {
    const protection = (armor.system as { protection?: ArmorProtections }).protection ?? {};
    const assigned = assignments[armor.id] ?? {};
    for (const regionId of Object.keys(protection).sort()) {
      const region = protection[regionId]!;
      let locationId: string | null = null;
      let problem: "unmatched" | "ambiguous" | null = null;
      const explicit = assigned[regionId];
      if (explicit !== undefined && anatomy.locations[explicit]) {
        locationId = explicit;
      } else {
        if (explicit !== undefined) diagnostics.push({ code: "armorAssignmentInvalid", itemId: armor.id, detail: region.location.label || regionId, target: explicit });
        const matches = Object.entries(anatomy.locations).filter(([, location]) => sameShape(location, region.location));
        if (matches.length === 1) {
          locationId = matches[0]![0];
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
  const sourceState = bodyState[anatomy.source.itemId] ?? {};
  const naturalArmor = applyChanges({ value: 0, contributions: [] }, changesFor(changes, ["naturalArmor"]), {
    scope: stage.scope,
    labels: labels.changes,
    diagnostics,
    integer: true,
    minimum: 0,
  }).value;

  for (const location of orderedBodyLocations(anatomy.locations)) {
    const { key, ...shape } = location;
    const destroyed = sourceState[key]?.destroyed ?? false;
    const armor = covering.get(key) ?? [];
    if (armor.length > 1) diagnostics.push({ code: "armorOverlap", target: shape.label || key, detail: armor.map((entry) => entry.label).join(", ") });
    const locationChanges = changesFor(changes, ["allDamageResistance", CATEGORY_TARGETS[shape.type], `drLocation:${key}`]);

    const track = (type: ArmorRatingDamageType): DrTrack => {
      if (destroyed || touMod === null) return { value: null, contributions: [] };
      const contributions: Contribution[] = [{ label: labels.term("toughnessModifier"), value: touMod }];
      if (mythicTou !== null && mythicTou !== 0) contributions.push({ label: labels.term("mythicToughness"), value: mythicTou });
      const best = armor.reduce<Candidate | null>((top, entry) => (top === null || entry.rating[type] > top.rating[type] ? entry : top), null);
      if (best && best.rating[type] !== 0) contributions.push({ label: best.label, value: best.rating[type] });
      const armored = (best?.rating[type] ?? 0) > 0;
      const natural = armored ? Math.floor(naturalArmor / 2) : naturalArmor;
      if (natural !== 0) contributions.push({ label: labels.term(armored ? "naturalArmorHalved" : "naturalArmor"), value: natural });
      const base = contributions.reduce((sum, entry) => sum + entry.value, 0);
      // The same Changes apply to all three tracks: report their formula
      // failures once, from the first.
      const result = applyChanges({ value: base, contributions }, locationChanges, {
        scope: stage.scope,
        labels: labels.changes,
        diagnostics: type === ARMOR_RATING_DAMAGE_TYPES[0] ? diagnostics : [],
        integer: true,
        minimum: 0,
      });
      return { value: result.value, contributions: result.contributions };
    };
    const tracks = Object.fromEntries(ARMOR_RATING_DAMAGE_TYPES.map((type) => [type, track(type)])) as Record<ArmorRatingDamageType, DrTrack>;
    const values = ARMOR_RATING_DAMAGE_TYPES.map((type) => tracks[type].value);
    locations[key] = {
      ...shape,
      key,
      destroyed,
      ...tracks,
      value: values.some((value) => value === null) ? null : Math.min(...(values as number[])),
      armorSources: armor.map(({ itemId, regionId, label }) => ({ itemId, regionId, label })),
    };
  }

  return { locations, regions };
}
