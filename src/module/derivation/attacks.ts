import type { ChangeTarget, ConditionalNoteTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import { ATTACK_ACTION_TYPES, ATTACK_CHARACTERISTIC_DEFAULTS, type ActionType } from "../items/action.js";
import type { ActorCollection } from "./collect.js";
import { applyChanges, changesFor } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { evaluateFormula } from "./formula.js";
import type { DerivationLabels } from "./labels.js";
import type { PreparedTest, SkillStage } from "./skills.js";

// ── Attacks: the static part of each Attack Test ────────────────────────
//
// For every Attack Action on a usable Item (not deactivated, not
// depleted):
//   the Attack's own Characteristic's Test target (WFR for ranged, WFM
//   for melee, natural and thrown by default; the authored choice is
//   authoritative)
//   + its authored Attack Bonus formula
//   + outbound Attack Changes: allAttacks, weaponAttacks (on a Weapon),
//     and the Action type's own key, each Change once
// rounded down once, never clamped.
//
// Everything that depends on the moment of the Attack stays out: aim,
// range band, recoil, cover, the target and its inbound modifiers, firing
// mode and burst choice, handedness, Action cost, and all damage
// (including Mythic STR on melee damage, p.8). Those are execution inputs.
//
// `equipped` separates possession from readiness: an unequipped Weapon's
// Attacks are prepared too, so a sheet can show them as not in hand.
// Nothing here enforces retrieval or the action economy.

export type PreparedAttack = {
  itemId: string;
  actionId: string;
  // The Item as combat shows it: its nickname when it has one.
  source: string;
  name: string;
  type: ActionType;
  equipped: boolean;
  test: PreparedTest;
};

// Each family key is both a Change target and a Conditional Note target.
type AttackFamily = "meleeAttacks" | "naturalAttacks" | "rangedAttacks" | "thrownAttacks";

const TYPE_TARGET: Partial<Record<ActionType, AttackFamily>> = {
  meleeAttack: "meleeAttacks",
  naturalAttack: "naturalAttacks",
  rangedAttack: "rangedAttacks",
  thrownAttack: "thrownAttacks",
};

export const ATTACK_STAGE_TARGETS: readonly string[] = ["allAttacks", "weaponAttacks", ...Object.values(TYPE_TARGET)];

export function prepareAttacks(
  collection: ActorCollection,
  stage: CharacteristicStage,
  tests: SkillStage,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): PreparedAttack[] {
  const attacks: PreparedAttack[] = [];
  for (const { itemId, actionId, action } of collection.actions) {
    if (!ATTACK_ACTION_TYPES.has(action.type) || !action.attack) continue;
    const item = collection.itemsById.get(itemId)!;
    const weapon = item.type === "weapon";
    const nickname = (item.system as { nickname?: string }).nickname;
    const typeTarget = TYPE_TARGET[action.type]!;
    // A partially written attack (one field authored through the sheet, the
    // rest never stored) reads the sheet's defaults for the rest.
    const characteristic = action.attack.characteristic ?? ATTACK_CHARACTERISTIC_DEFAULTS[action.type] ?? "wfm";
    const base = tests.characteristicTests[characteristic];
    const noteTargets: ConditionalNoteTarget[] = [...base.noteTargets, "allAttacks", ...(weapon ? (["weaponAttacks"] as const) : []), typeTarget];
    const prepared = (test: PreparedTest): PreparedAttack => ({
      itemId,
      actionId,
      source: nickname || item.name,
      // The Action's own name is the attack's only name (ActionAttack).
      name: action.name,
      type: action.type,
      equipped: collection.contributing.has(itemId),
      test,
    });

    if (base.value === null) {
      attacks.push(prepared({ value: null, contributions: [], noteTargets }));
      continue;
    }
    const contributions: Contribution[] = [...base.contributions];
    const bonus = (action.attack.bonus ?? "").trim();
    if (bonus !== "") {
      const result = evaluateFormula(bonus, stage.scope);
      if (result.ok) {
        if (result.value !== 0) contributions.push({ label: labels.term("attackBonus"), value: result.value });
      } else {
        // An unreadable bonus leaves the target unresolved rather than
        // quietly ignoring part of the Attack.
        diagnostics.push({ code: "invalidAttackBonus", itemId, target: action.name, detail: bonus });
        attacks.push(prepared({ value: null, contributions: [], noteTargets }));
        continue;
      }
    }
    const targets: ChangeTarget[] = ["allAttacks", ...(weapon ? (["weaponAttacks"] as const) : []), typeTarget];
    const total = contributions.reduce((sum, entry) => sum + entry.value, 0);
    const result = applyChanges({ value: total, contributions }, changesFor(collection.changes, targets), {
      scope: stage.scope,
      labels: labels.changes,
      diagnostics,
      integer: true,
    });
    attacks.push(prepared({ value: result.value, contributions: result.contributions, noteTargets }));
  }
  return attacks;
}
