import {
  CHARACTERISTIC_IDS,
  type CharacteristicId,
  isCharacteristicId,
} from "./characteristic.js";
import type {
  SkillCharacteristicTarget,
  SkillTypeCharacteristicTarget,
  SkillTypeTarget,
} from "./change.js";
import { SKILL_TYPES, type SkillType } from "./skill.js";

// The Skill scopes narrower than a Characteristic's Skills, shared by
// Changes and Conditional Notes:
// - a Skill type: socialSkills, movementSkills, fieldcraftSkills;
// - a Skill type tested with one Characteristic: ldrSocialSkills is a
//   Social Skill tested with Leadership;
// - one Skill tested with one Characteristic:
//   skillCharacteristic:investigation.per.
// Each matches only while the Skill is tested with that Characteristic, so
// switching the Characteristic switches the scope.

export function skillTypeTarget(type: SkillType): SkillTypeTarget {
  return `${type}Skills`;
}

export function skillTypeCharacteristicTarget(
  id: CharacteristicId,
  type: SkillType,
): SkillTypeCharacteristicTarget {
  return `${id}${(type.charAt(0).toUpperCase() + type.slice(1)) as Capitalize<SkillType>}Skills`;
}

export const SKILL_TYPE_TARGETS: readonly SkillTypeTarget[] =
  SKILL_TYPES.map(skillTypeTarget);

// Characteristic-major, in the sheet's Characteristic order.
export const SKILL_TYPE_CHARACTERISTIC_TARGETS: readonly SkillTypeCharacteristicTarget[] =
  CHARACTERISTIC_IDS.flatMap((id) =>
    SKILL_TYPES.map((type) => skillTypeCharacteristicTarget(id, type)),
  );

const SKILL_CHARACTERISTIC_PREFIX = "skillCharacteristic:";

export function skillCharacteristicTarget(
  identifier: string,
  id: CharacteristicId,
): SkillCharacteristicTarget {
  return `${SKILL_CHARACTERISTIC_PREFIX}${identifier}.${id}`;
}

// The Skill and Characteristic a skillCharacteristic: target names, or null
// when it isn't one or is malformed.
export function parseSkillCharacteristicTarget(
  target: string,
): { identifier: string; characteristic: CharacteristicId } | null {
  if (!target.startsWith(SKILL_CHARACTERISTIC_PREFIX)) return null;
  const rest = target.slice(SKILL_CHARACTERISTIC_PREFIX.length);
  const dot = rest.lastIndexOf(".");
  if (dot <= 0) return null;
  const identifier = rest.slice(0, dot);
  const characteristic = rest.slice(dot + 1);
  if (identifier.includes(".") || !isCharacteristicId(characteristic))
    return null;
  return { identifier, characteristic };
}

// Every scope a Skill tested with this Characteristic matches beyond the
// broad ones (allSkills, training, difficulty, <id>Skills, skill:<id>), in
// order: its types, its types with this Characteristic, then itself with it.
export function narrowSkillTargets(
  identifier: string,
  types: readonly SkillType[],
  id: CharacteristicId,
): (
  | SkillTypeTarget
  | SkillTypeCharacteristicTarget
  | SkillCharacteristicTarget
)[] {
  const unique = SKILL_TYPES.filter((type) => types.includes(type));
  return [
    ...unique.map(skillTypeTarget),
    ...unique.map((type) => skillTypeCharacteristicTarget(id, type)),
    skillCharacteristicTarget(identifier, id),
  ];
}
