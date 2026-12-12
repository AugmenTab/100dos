import type { CollectedDefense } from "./collect.js";
import { type Defense, type DefenseClassification, TARGET_RULES } from "../defense.js";
import { identityKey } from "../identity.js";

// ── Defenses (preparation stage 13) ─────────────────────────────────────
//
// The Actor's defensive capabilities, from its contributing Items, with
// provenance. Nothing is applied: no attack is imagined, nothing rolled,
// nothing written. Combat will read this stage.
//
// Defenses sharing a stacking identity are one rule: the first (in Item
// order) represents the group and the rest are listed as its other
// sources, so equivalent rules aren't counted again for each Item that
// grants them. Which member wins when their strengths differ is Combat's
// to decide; every member is kept whole. Without an identity a Defense stands
// alone. Equivalence is never read from names.

// The presentation group a Defense falls in.
export type DefenseSection =
  | `damage.${DefenseClassification}`
  | `specialRule.${DefenseClassification}`
  | `condition.${DefenseClassification}`
  | "descriptive";

export const DEFENSE_SECTIONS: readonly DefenseSection[] = [
  "damage.resistance",
  "damage.immunity",
  "damage.vulnerability",
  "specialRule.resistance",
  "specialRule.immunity",
  "specialRule.vulnerability",
  "condition.resistance",
  "condition.immunity",
  "condition.vulnerability",
  "descriptive",
];

// A stacking group's member with its whole definition: members may be
// authored differently, and Combat (and Basics) need each as written.
export type DefenseSourceRef = { itemId: string; defenseId: string; sourceLabel: string; defense: Defense };

export type PreparedDefense = {
  itemId: string;
  sourceLabel: string;
  defense: Defense;
  section: DefenseSection;
  // The group it represents, with every member (itself first); null
  // without a stacking identity.
  stacking: { key: string; members: DefenseSourceRef[] } | null;
};

export type DefenseStage = {
  // One per Defense, or per stacking group.
  defenses: PreparedDefense[];
};

export function defenseSection(defense: Defense): DefenseSection {
  if (defense.target === "descriptive") return "descriptive";
  if (defense.target === "specialRule") return `specialRule.${defense.classification}`;
  const domain = TARGET_RULES[defense.target].domain;
  // Environmental exposure reads with the conditions it resembles.
  return domain === "attack" ? `damage.${defense.classification}` : `condition.${defense.classification}`;
}

export function prepareDefenses(collected: readonly CollectedDefense[]): DefenseStage {
  const groups = new Map<string, PreparedDefense>();
  const defenses: PreparedDefense[] = [];
  for (const { itemId, sourceLabel, defense } of collected) {
    const ref = { itemId, defenseId: defense.id, sourceLabel, defense };
    const key = defense.stacking === null ? "" : identityKey(defense.stacking);
    if (key === "") {
      defenses.push({ itemId, sourceLabel, defense, section: defenseSection(defense), stacking: null });
      continue;
    }
    const group = groups.get(key);
    if (group) {
      group.stacking!.members.push(ref);
      continue;
    }
    const prepared: PreparedDefense = { itemId, sourceLabel, defense, section: defenseSection(defense), stacking: { key, members: [ref] } };
    groups.set(key, prepared);
    defenses.push(prepared);
  }
  return { defenses };
}
