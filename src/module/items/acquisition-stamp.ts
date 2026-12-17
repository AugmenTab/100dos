import { STANDARD_LANGUAGE_COST } from "../languages.js";

// ── Acquisition Stamps ──────────────────────────────────────────────────
//
// Reusable content definitions (compendium-ready) from which a PC
// immediately acquires a keyed record: a Language or a Faction Training.
// The Item's own name is the acquired name; its system data is only the
// default XP cost (acquisition-stamp-models.ts). Dropping one on a PC runs
// that acquisition through the coordinated XP operation, with the cost
// still editable, and leaves no embedded Item: the Stamp is the
// definition, the Actor record what was acquired. Manual and Stamp
// acquisition write the same record.

export type AcquisitionStampData = {
  xpCost: number;
};

export const ACQUISITION_STAMP_TYPES = ["language", "factionTraining"] as const;

export type AcquisitionStampType = (typeof ACQUISITION_STAMP_TYPES)[number];

export function isAcquisitionStampType(type: string): type is AcquisitionStampType {
  return (ACQUISITION_STAMP_TYPES as readonly string[]).includes(type);
}

// A Language Stamp defaults to the standard Language price; a Faction
// Training has no standard price, so its Stamp starts at zero.
export const ACQUISITION_STAMP_DEFAULT_COST: Record<AcquisitionStampType, number> = {
  language: STANDARD_LANGUAGE_COST,
  factionTraining: 0,
};

// The Stamp's acquisition cost as stored; anything malformed is the
// type's default rather than a guess.
export function stampCost(type: AcquisitionStampType, system: unknown): number {
  const cost = (system as { xpCost?: unknown } | null)?.xpCost;
  return typeof cost === "number" && Number.isSafeInteger(cost) && cost >= 0 ? cost : ACQUISITION_STAMP_DEFAULT_COST[type];
}

// The Stamp editor's template context: what the browser tier renders.
export function acquisitionStampContext(item: { name: string; img: string; type: AcquisitionStampType; system: unknown }, sheetId: string) {
  return {
    item,
    sheetId,
    xpCost: stampCost(item.type, item.system),
    typeLabelKey: `TYPES.Item.${item.type}`,
    hintKey: `DOS100.acquisitionStamp.hint.${item.type}`,
  };
}
