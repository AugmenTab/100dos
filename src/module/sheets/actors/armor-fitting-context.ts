import { orderedBodyLocations } from "../../body-location.js";
import type { ArmorAssignmentsSource } from "../../damage-resistance.js";
import type { ArmorProtections } from "../../items/armor-protection.js";
import type { CollectableItem } from "../../derivation/collect.js";
import type { Anatomy } from "../../derivation/composition.js";
import type { DrStage } from "../../derivation/damage-resistance.js";

// ── Armor Fitting ───────────────────────────────────────────────────────
//
// Which Body Location each protective region of equipped Armor covers,
// for the current anatomy (damage-resistance.ts decides it): automatic
// matching by shape, or an explicit assignment. Assignments are scoped by
// the anatomy source Item, so those made for another Race are kept,
// untouched. The dialog remembers the anatomy it was opened for; a save
// after it changed writes nothing.

export type FittingRow = {
  armorId: string;
  armorName: string;
  regionId: string;
  regionLabel: string;
  // The explicit assignment, or "" for automatic.
  selected: string;
  // Where automatic matching puts it, when it can.
  automatic: string | null;
  problem: "unmatched" | "ambiguous" | null;
  // Other regions covering the same location, listed (provisional:
  // highest wins); "" when none.
  overlaps: string;
  options: { value: string; label: string }[];
};

export type FittingContext = {
  sourceItemId: string | null;
  rows: FittingRow[];
};

export type FittingText = (key: string, data?: Record<string, unknown>) => string;

const shapeKey = (location: { type: string; placement: string; order: number }) => `${location.type}|${location.placement}|${location.order}`;

export function armorFittingContext(
  anatomy: Anatomy | null,
  equippedArmor: readonly CollectableItem[],
  assignments: ArmorAssignmentsSource,
  stage: DrStage,
  text: FittingText,
): FittingContext {
  if (!anatomy) return { sourceItemId: null, rows: [] };
  const sourceItemId = anatomy.source.itemId;
  const locations = orderedBodyLocations(anatomy.locations);
  const labelOf = (key: string) => {
    const location = anatomy.locations[key];
    return location ? location.label || text(`DOS100.damageResistance.categories.${location.type}`) : key;
  };
  const sourceAssignments = assignments[sourceItemId] ?? {};
  const rows: FittingRow[] = [];
  for (const armor of equippedArmor) {
    const protection = (armor.system as { protection?: ArmorProtections }).protection ?? {};
    for (const regionId of Object.keys(protection).sort()) {
      const region = protection[regionId]!;
      const explicit = sourceAssignments[armor.id]?.[regionId];
      const valid = explicit !== undefined && anatomy.locations[explicit] !== undefined;
      const matches = locations.filter((location) => shapeKey(location) === shapeKey(region.location));
      const automatic = matches.length === 1 ? matches[0]!.key : null;
      const resolved = stage.regions.find((entry) => entry.itemId === armor.id && entry.regionId === regionId);
      const covering = resolved?.locationId ? stage.locations[resolved.locationId]?.armorSources ?? [] : [];
      rows.push({
        armorId: armor.id,
        armorName: armor.name,
        regionId,
        regionLabel: region.location.label || regionId,
        selected: valid ? explicit! : "",
        automatic,
        problem: valid ? null : matches.length === 0 ? "unmatched" : matches.length > 1 ? "ambiguous" : null,
        overlaps: covering.filter((entry) => !(entry.itemId === armor.id && entry.regionId === regionId)).map((entry) => entry.label).join(", "),
        options: [
          { value: "", label: automatic ? text("DOS100.combat.fitting.automaticMatched", { location: labelOf(automatic) }) : text("DOS100.combat.fitting.automatic") },
          ...locations.map((location) => ({ value: location.key, label: labelOf(location.key) })),
        ],
      });
    }
  }
  return { sourceItemId, rows };
}

export type FittingChange = { armorId: string; regionId: string; locationId: string | null };

// The Actor update for the changes made, against the anatomy the dialog
// was opened for: null when that anatomy is no longer the current one
// (stale), so nothing is written for the wrong anatomy. Automatic removes
// the explicit assignment; everything else in armorAssignments is kept.
export function armorFittingUpdate(
  openedFor: string,
  current: string | null,
  changes: readonly FittingChange[],
): { set: Record<string, string>; remove: { armorId: string; regionId: string }[] } | null {
  if (current !== openedFor) return null;
  const set: Record<string, string> = {};
  const remove: { armorId: string; regionId: string }[] = [];
  for (const change of changes) {
    if (change.locationId === null) remove.push({ armorId: change.armorId, regionId: change.regionId });
    else set[`system.armorAssignments.${openedFor}.${change.armorId}.${change.regionId}`] = change.locationId;
  }
  return { set, remove };
}
