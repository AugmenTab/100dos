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
  // What is stored, valid or not ("" for nothing): what a save expects to
  // find still there.
  stored: string;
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
        stored: explicit ?? "",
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

// A changed region: what was stored when the dialog opened (`from`, "" for
// nothing) and the location chosen (null for automatic).
export type FittingChange = { armorId: string; regionId: string; from: string; locationId: string | null };

// Per Armor, each changed region: its location, or null to remove the
// explicit assignment (automatic). One entry per Armor, so any number of
// its regions change in one write without overwriting each other.
export type FittingUpdate = Record<string, Record<string, string | null>>;

// The changes made, checked against the fitting as it is now (`current`,
// built from the live Actor when the dialog returns): null, writing
// nothing, when the anatomy is no longer the one the dialog opened for, a
// changed region's Armor or region is gone, its stored assignment changed
// meanwhile, or the chosen location no longer exists. Everything else in
// armorAssignments is kept.
export function armorFittingUpdate(
  openedFor: string,
  current: FittingContext,
  changes: readonly FittingChange[],
): FittingUpdate | null {
  if (current.sourceItemId !== openedFor) return null;
  const update: FittingUpdate = {};
  for (const change of changes) {
    const row = current.rows.find((r) => r.armorId === change.armorId && r.regionId === change.regionId);
    if (!row || row.stored !== change.from) return null;
    if (change.locationId !== null && !row.options.some((option) => option.value === change.locationId)) return null;
    (update[change.armorId] ??= {})[change.regionId] = change.locationId;
  }
  return update;
}
