import { isCharacteristicId } from "./characteristic.js";
import type { ChangeTarget, StaticChangeTarget } from "./change.js";
import {
  SKILL_TYPE_CHARACTERISTIC_TARGETS,
  SKILL_TYPE_TARGETS,
  parseSkillCharacteristicTarget,
  skillCharacteristicTarget,
} from "./skill-targets.js";

export type ChangeTargetCategoryId =
  | "characteristicTests"
  | "characteristics"
  | "attack"
  | "damage"
  | "defense"
  | "health"
  | "miscellaneous"
  | "skills"
  | "skillTypes"
  | "speed";

export type ChangeTargetEntry = {
  target: string;
  label: string;
};

export type ChangeTargetCategory = {
  id: ChangeTargetCategoryId;
  label: string;
  targets: ChangeTargetEntry[];
};

export type ActorContext = {
  system: {
    skills?: Record<string, { name: string; characteristics?: readonly string[] }>;
    dr?: Record<string, { label: string; sourceItemId: string }>;
  };
} | null;

type StaticCategoryDef = {
  id: ChangeTargetCategoryId;
  labelKey: string;
  targets: readonly StaticChangeTarget[];
};

const STATIC_CATEGORY_DEFS: readonly StaticCategoryDef[] = [
  {
    id: "characteristicTests",
    labelKey: "DOS100.item.changeTargetCategory.characteristicTests",
    targets: [
      "allCharacteristicTests",
      "strTests", "touTests", "agiTests", "wfrTests", "wfmTests",
      "intTests", "perTests", "crgTests", "chaTests", "ldrTests",
    ],
  },
  {
    id: "characteristics",
    labelKey: "DOS100.item.changeTargetCategory.characteristics",
    targets: [
      "str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr",
      "strModifier", "touModifier", "agiModifier", "wfrModifier", "wfmModifier",
      "intModifier", "perModifier", "crgModifier", "chaModifier", "ldrModifier",
      "mythicStr", "mythicTou", "mythicAgi",
    ],
  },
  {
    id: "attack",
    labelKey: "DOS100.item.changeTargetCategory.attack",
    targets: [
      "allAttacks", "weaponAttacks", "meleeAttacks", "naturalAttacks", "rangedAttacks", "thrownAttacks",
      "allInboundAttacks", "inboundWeaponAttacks", "inboundMeleeAttacks", "inboundNaturalAttacks",
      "inboundRangedAttacks", "inboundThrownAttacks",
    ],
  },
  {
    id: "damage",
    labelKey: "DOS100.item.changeTargetCategory.damage",
    targets: [
      "allDamage", "weaponDamage", "meleeWeaponDamage", "naturalAttackDamage",
      "rangedWeaponDamage", "thrownWeaponDamage", "allMeleeDamage", "allRangedDamage",
      "allInboundDamage", "inboundWeaponDamage", "inboundMeleeWeaponDamage",
      "inboundNaturalAttackDamage", "inboundRangedWeaponDamage", "inboundThrownWeaponDamage",
      "allInboundMeleeDamage", "allInboundRangedDamage",
      "specialDamage", "inboundSpecialDamage",
    ],
  },
  {
    id: "defense",
    labelKey: "DOS100.item.changeTargetCategory.defense",
    targets: [
      "allDamageResistance", "allHeadDamageResistance", "allTorsoDamageResistance",
      "allArmDamageResistance", "allLegDamageResistance", "allWingDamageResistance",
      "allTailDamageResistance", "naturalArmor", "energyShieldIntegrity", "energyShieldDelay", "energyShieldRechargeRate",
    ],
  },
  {
    id: "health",
    labelKey: "DOS100.item.changeTargetCategory.health",
    targets: [
      "wounds", "fatigue",
      "deathThreshold", "unconsciousThreshold", "comaThreshold",
      "naturalHealing", "assistedHealing", "bleedoutRate", "breathCapacity",
      "loomingDeathBonus", "unconsciousDuration", "fatigueRecovery", "fullFatigueRecovery",
    ],
  },
  {
    id: "miscellaneous",
    labelKey: "DOS100.item.changeTargetCategory.miscellaneous",
    targets: ["luck", "size", "reach", "initiative", "carryWeight", "perceptiveRange", "educationLimit", "languageLimit"],
  },
  {
    id: "skills",
    labelKey: "DOS100.item.changeTargetCategory.skills",
    targets: [
      "allSkills", "untrainedSkills", "basicSkills", "advancedSkills",
      "strSkills", "touSkills", "agiSkills", "wfrSkills", "wfmSkills",
      "intSkills", "perSkills", "crgSkills", "chaSkills", "ldrSkills",
    ],
  },
  {
    id: "skillTypes",
    labelKey: "DOS100.item.changeTargetCategory.skillTypes",
    targets: [...SKILL_TYPE_TARGETS, ...SKILL_TYPE_CHARACTERISTIC_TARGETS],
  },
  {
    id: "speed",
    labelKey: "DOS100.item.changeTargetCategory.speed",
    targets: [
      "allSpeeds",
      "allLandSpeeds", "landHalf", "landFull", "landCharge", "landRun", "landSprint",
      "jump", "leap", "climb", "swim",
      "allClimbSpeeds", "climbHalf", "climbFull", "climbCharge", "climbRun", "climbSprint",
      "allSwimSpeeds", "swimHalf", "swimFull", "swimCharge", "swimRun", "swimSprint",
      "allFlightSpeeds", "flightHalf", "flightFull", "flightCharge", "flightRun", "flightSprint",
      "allBurrowSpeeds", "burrowHalf", "burrowFull", "burrowCharge", "burrowRun", "burrowSprint",
    ],
  },
];

// Every static Change target, for validating authored data.
export const STATIC_CHANGE_TARGETS: ReadonlySet<string> = new Set(STATIC_CATEGORY_DEFS.flatMap((def) => def.targets));

export const DYNAMIC_CHANGE_TARGET_PREFIXES = ["skill:", "skillCharacteristic:", "drLocation:"] as const;

// Every owned Skill, and each Skill with each Characteristic it allows, as
// picker entries: "Investigation", "Investigation (Perception)". Sorted by
// label, so a Skill's pairings follow it.
export function skillTargetEntries(
  localize: (key: string) => string,
  skills: NonNullable<NonNullable<ActorContext>["system"]["skills"]>,
): ChangeTargetEntry[] {
  return Object.entries(skills)
    .flatMap(([key, skill]) => [
      { target: `skill:${key}`, label: skill.name },
      ...[...new Set(skill.characteristics ?? [])]
        .filter(isCharacteristicId)
        .map((id) => ({ target: skillCharacteristicTarget(key, id), label: skillCharacteristicLabel(localize, skill.name, id) })),
    ])
    .sort((a, b) => a.label.localeCompare(b.label));
}

function skillCharacteristicLabel(localize: (key: string) => string, skill: string, id: string): string {
  return `${skill} (${localize(`DOS100.characteristic.${id}.full`)})`;
}

// A skillCharacteristic: target's label, or null when it isn't one; the raw
// target when the Skill isn't the Actor's.
export function resolveSkillCharacteristicLabel(target: string, localize: (key: string) => string, actor: ActorContext): string | null {
  if (!target.startsWith("skillCharacteristic:")) return null;
  const parsed = parseSkillCharacteristicTarget(target);
  const skill = parsed ? actor?.system.skills?.[parsed.identifier] : undefined;
  return parsed && skill ? skillCharacteristicLabel(localize, skill.name, parsed.characteristic) : target;
}

// An exact-location Damage Resistance target names the location by its
// anatomy source (the owned Race or Soldier Type supplying Body Locations)
// and the location's id within it: `drLocation:<sourceItemId>.<locationId>`.
// Location ids are only unique within one source, so two anatomies sharing
// a local id (a duplicated Race, say) never share a target. Ids are
// document keys, which never contain ".".
export function drLocationTarget(sourceItemId: string, locationId: string): `drLocation:${string}` {
  return `drLocation:${sourceItemId}.${locationId}`;
}

export function parseDrLocationTarget(target: string): { sourceItemId: string; locationId: string } | null {
  if (!target.startsWith("drLocation:")) return null;
  const rest = target.slice("drLocation:".length);
  const dot = rest.indexOf(".");
  if (dot <= 0 || dot === rest.length - 1) return null;
  return { sourceItemId: rest.slice(0, dot), locationId: rest.slice(dot + 1) };
}

// Whether a stored target names something in the vocabulary: a static
// target, or a dynamic prefix with a nonempty key. Whether the key exists
// on a given Actor is the consuming stage's question.
export function isChangeTarget(target: string): target is ChangeTarget {
  if (STATIC_CHANGE_TARGETS.has(target)) return true;
  if (target.startsWith("skillCharacteristic:")) return parseSkillCharacteristicTarget(target) !== null;
  return DYNAMIC_CHANGE_TARGET_PREFIXES.some((prefix) => target.startsWith(prefix) && target.length > prefix.length);
}

export function buildChangeTargetCategories(
  localize: (key: string) => string,
  actor: ActorContext = null,
): ChangeTargetCategory[] {
  return STATIC_CATEGORY_DEFS.map(def => {
    const targets: ChangeTargetEntry[] = def.targets.map(t => ({
      target: t,
      label: localize(`DOS100.item.changeTarget.${t}`),
    }));

    if (def.id === "skills" && actor?.system.skills) targets.push(...skillTargetEntries(localize, actor.system.skills));

    if (def.id === "defense" && actor?.system.dr) {
      const dynamic = Object.entries(actor.system.dr)
        .map(([key, loc]) => ({ target: drLocationTarget(loc.sourceItemId, key), label: `${loc.label} Damage Resistance` }))
        .sort((a, b) => a.label.localeCompare(b.label));
      targets.push(...dynamic);
    }

    return {
      id: def.id,
      label: localize(def.labelKey),
      targets,
    };
  });
}

export function findCategoryForTarget(
  target: string,
  categories: ChangeTargetCategory[],
): ChangeTargetCategoryId | null {
  for (const category of categories) {
    if (category.targets.some(t => t.target === target)) {
      return category.id;
    }
  }
  return null;
}

export function resolveTargetLabel(
  target: string,
  localize: (key: string) => string,
  actor: ActorContext = null,
): string {
  if (!target) return localize("DOS100.item.changeEditor.targetNone");
  const pairing = resolveSkillCharacteristicLabel(target, localize, actor);
  if (pairing !== null) return pairing;
  if (target.startsWith("skill:")) {
    const key = target.slice("skill:".length);
    return actor?.system.skills?.[key]?.name ?? target;
  }
  if (target.startsWith("drLocation:")) {
    const parsed = parseDrLocationTarget(target);
    const loc = parsed ? actor?.system.dr?.[parsed.locationId] : undefined;
    return loc && parsed && loc.sourceItemId === parsed.sourceItemId ? `${loc.label} Damage Resistance` : target;
  }
  return localize(`DOS100.item.changeTarget.${target}`);
}
