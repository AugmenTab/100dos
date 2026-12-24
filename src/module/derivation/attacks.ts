import type { ChangeTarget, ConditionalNoteTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import { ATTACK_ACTION_TYPES, ATTACK_CHARACTERISTIC_DEFAULTS, type ActionType } from "../items/action.js";
import { type TestOption, effectiveTests } from "../items/action-authoring.js";
import type { ActorCollection } from "./collect.js";
import { applyChanges, changesFor } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { type FormulaScope, evaluateFormula } from "./formula.js";
import type { DerivationLabels } from "./labels.js";
import { type PreparedTest, type SkillStage, type SkillTestContext, skillTestFor } from "./skills.js";
import type { CharacteristicId } from "../characteristic.js";
import type { ActorSkillsSource } from "../skill.js";

// ── Attacks: the static part of each Attack Test ────────────────────────
//
// For every Attack Action on a usable Item (not deactivated, not
// depleted):
//   its default initiating Test's target: the first of its Test
//   alternatives (WFR for ranged, WFM for melee, natural and thrown by
//   default; the authored choice is authoritative). Execution may choose
//   another alternative; Combat shows the default.
//   + that Test's bonus formula
//   + outbound Attack Changes: allAttacks, weaponAttacks (on a Weapon),
//     and the Action type's own key, each Change once
// rounded down once, never clamped.
//
// Everything that depends on the moment of the Attack stays out: aim,
// range band, recoil, cover, the target and its inbound modifiers, firing
// mode and burst choice, handedness, Action cost, and all damage changes.
// Those are execution inputs. The target's inbound Attack Changes are
// resolved here too (inboundAttack), for execution to add to the Tests
// aimed at it.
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

const INBOUND_TARGET: Partial<Record<ActionType, ChangeTarget>> = {
  meleeAttack: "inboundMeleeAttacks",
  naturalAttack: "inboundNaturalAttacks",
  rangedAttack: "inboundRangedAttacks",
  thrownAttack: "inboundThrownAttacks",
};

// Consumed when an Attack is executed against the Actor, not by any stage
// of its own preparation.
export const INBOUND_ATTACK_TARGETS: readonly ChangeTarget[] = ["allInboundAttacks", "inboundWeaponAttacks", ...Object.values(INBOUND_TARGET)];

// What an Actor's own Changes do to one Attack made against it (a Tracer's
// Traced: +5 to ranged Attacks against its target): the modifiers for
// every inbound key that covers the Attack, each Change once, evaluated
// with the target's own Characteristics.
export function inboundAttack(target: { changes: ActorCollection["changes"]; scope: FormulaScope }, attack: { type: ActionType; weapon: boolean }, labels: DerivationLabels): Contribution[] {
  const own = INBOUND_TARGET[attack.type];
  if (!own) return [];
  const changes = changesFor(target.changes, ["allInboundAttacks", ...(attack.weapon ? (["inboundWeaponAttacks"] as const) : []), own]);
  // A Change that can't be read is already reported on the target itself.
  return applyChanges({ value: 0, contributions: [] }, changes, { scope: target.scope, labels: labels.changes, diagnostics: [], integer: true }).contributions;
}

// A Skill's prepared Test with the first Characteristic both it and the
// Action allow (its own selection when allowed), or null: never one the
// Action excludes.
export type SkillBase = (identifier: string, allowed: readonly CharacteristicId[]) => PreparedTest | null;

export function restrictedSkillBase(skills: ActorSkillsSource, context: SkillTestContext, prepared: Record<string, PreparedTest>): SkillBase {
  return (identifier, allowed) => {
    const skill = Object.hasOwn(skills, identifier) ? skills[identifier] : undefined;
    if (!skill) return null;
    const permitted = allowed.length > 0 ? skill.characteristics.filter((id) => allowed.includes(id)) : [...skill.characteristics];
    if (permitted.includes(skill.characteristic)) return prepared[identifier] ?? null;
    const id = permitted[0];
    return id ? skillTestFor(identifier, skill, id, { ...context, diagnostics: [] }) : null;
  };
}

// One initiating Test option's static Attack target: its Characteristic
// or Skill, its bonus, and the outbound Attack Changes, each once. The
// default (first) option is what Combat shows; execution resolves the
// option the user chose through this same function. A Skill Test starts
// from the Actor's prepared Skill; one the Actor lacks is unresolved, as
// is an unreadable bonus (reported when `diagnostics` is given).
export function attackTestFor(
  option: TestOption,
  action: { type: ActionType; name: string },
  item: { id: string; weapon: boolean },
  collection: Pick<ActorCollection, "changes">,
  stage: CharacteristicStage,
  tests: SkillStage,
  labels: DerivationLabels,
  diagnostics: Diagnostics | null,
  // The option's prepared base when the caller resolved it (a Skill with
  // the Characteristic the Action allows and the user chose, through the
  // 19.2 resolver); otherwise the Characteristic's, or the Skill's default
  // as `skillBase` restricts it.
  prepared?: PreparedTest | null,
  skillBase?: SkillBase,
): PreparedTest {
  const typeTarget = TYPE_TARGET[action.type]!;
  const characteristic = option.basis.type === "characteristic" ? option.basis.characteristic : (ATTACK_CHARACTERISTIC_DEFAULTS[action.type] ?? "wfm");
  const unavailable = { value: null, contributions: [], noteTargets: tests.characteristicTests[characteristic].noteTargets };
  const base: PreparedTest = prepared
    ?? (option.basis.type === "characteristic"
      ? tests.characteristicTests[characteristic]
      : ((skillBase ? skillBase(option.basis.identifier, option.basis.characteristics) : tests.skills[option.basis.identifier]) ?? unavailable));
  const noteTargets: ConditionalNoteTarget[] = [...base.noteTargets, "allAttacks", ...(item.weapon ? (["weaponAttacks"] as const) : []), typeTarget];
  if (base.value === null) return { value: null, contributions: [], noteTargets };
  const contributions: Contribution[] = [...base.contributions];
  const bonus = option.bonus.trim();
  if (bonus !== "") {
    const result = evaluateFormula(bonus, stage.scope);
    if (!result.ok) {
      diagnostics?.push({ code: "invalidAttackBonus", itemId: item.id, target: action.name, detail: bonus });
      return { value: null, contributions: [], noteTargets };
    }
    if (result.value !== 0) contributions.push({ label: labels.term("attackBonus"), value: result.value });
  }
  const targets: ChangeTarget[] = ["allAttacks", ...(item.weapon ? (["weaponAttacks"] as const) : []), typeTarget];
  const total = contributions.reduce((sum, entry) => sum + entry.value, 0);
  const result = applyChanges({ value: total, contributions }, changesFor(collection.changes, targets), {
    scope: stage.scope,
    labels: labels.changes,
    diagnostics: diagnostics ?? [],
    integer: true,
  });
  return { value: result.value, contributions: result.contributions, noteTargets };
}

export function prepareAttacks(
  collection: ActorCollection,
  stage: CharacteristicStage,
  tests: SkillStage,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
  skillBase?: SkillBase,
): PreparedAttack[] {
  const attacks: PreparedAttack[] = [];
  for (const { itemId, actionId, action } of collection.actions) {
    if (!ATTACK_ACTION_TYPES.has(action.type) || !action.attack) continue;
    const item = collection.itemsById.get(itemId)!;
    const nickname = (item.system as { nickname?: string }).nickname;
    // The default (first) initiating Test (action-authoring.ts): a
    // pre-19.4 attack's own Characteristic and bonus, or its type's
    // default, until its Tests are edited. An Attack whose Tests were all
    // removed has nothing to prepare.
    const [first] = effectiveTests(action);
    if (!first) continue;
    attacks.push({
      itemId,
      actionId,
      source: nickname || item.name,
      // The Action's own name is the attack's only name (ActionAttack).
      name: action.name,
      type: action.type,
      equipped: collection.contributing.has(itemId),
      test: attackTestFor(first, action, { id: itemId, weapon: item.type === "weapon" }, collection, stage, tests, labels, diagnostics, null, skillBase),
    });
  }
  return attacks;
}
