import type { CharacteristicId } from "./characteristic.js";
import type { SkillType } from "./skill.js";

export type ChangeMode = "add" | "set";

// A Change never touches a current value, only a maximum or other derived
// value. Resource targets therefore mean the maximum: "wounds" is max
// Wounds, "luck" is max Luck, "fatigue" is max Fatigue.
export type StaticChangeTarget =
  // Characteristic Tests
  | "allCharacteristicTests"
  | "strTests"
  | "touTests"
  | "agiTests"
  | "wfrTests"
  | "wfmTests"
  | "intTests"
  | "perTests"
  | "crgTests"
  | "chaTests"
  | "ldrTests"

  // Characteristics
  | "str"
  | "tou"
  | "agi"
  | "wfr"
  | "wfm"
  | "int"
  | "per"
  | "crg"
  | "cha"
  | "ldr"
  | "strModifier"
  | "touModifier"
  | "agiModifier"
  | "wfrModifier"
  | "wfmModifier"
  | "intModifier"
  | "perModifier"
  | "crgModifier"
  | "chaModifier"
  | "ldrModifier"
  // Mythic Characteristics. Unlike an ordinary Characteristic Change, a
  // positive one can establish a Mythic Characteristic the foundation
  // lacks (powered armor granting Mythic STR).
  | "mythicStr"
  | "mythicTou"
  | "mythicAgi"

  // Attack
  | "allAttacks"
  | "weaponAttacks"
  | "meleeAttacks"
  | "naturalAttacks"
  | "rangedAttacks"
  | "thrownAttacks"
  | "allInboundAttacks"
  | "inboundWeaponAttacks"
  | "inboundMeleeAttacks"
  | "inboundNaturalAttacks"
  | "inboundRangedAttacks"
  | "inboundThrownAttacks"

  // Damage
  | "allDamage"
  | "weaponDamage"
  | "meleeWeaponDamage"
  | "naturalAttackDamage"
  | "rangedWeaponDamage"
  | "thrownWeaponDamage"
  | "allMeleeDamage"
  | "allRangedDamage"
  | "allInboundDamage"
  | "inboundWeaponDamage"
  | "inboundMeleeWeaponDamage"
  | "inboundNaturalAttackDamage"
  | "inboundRangedWeaponDamage"
  | "inboundThrownWeaponDamage"
  | "allInboundMeleeDamage"
  | "allInboundRangedDamage"
  | "specialDamage"
  | "inboundSpecialDamage"

  // Defense
  | "allDamageResistance"
  | "allHeadDamageResistance"
  | "allTorsoDamageResistance"
  | "allArmDamageResistance"
  | "allLegDamageResistance"
  | "allWingDamageResistance"
  | "allTailDamageResistance"
  | "naturalArmor"
  | "energyShieldIntegrity"
  | "energyShieldDelay"
  | "energyShieldRechargeRate"

  // Health
  | "wounds"
  | "fatigue"
  // Medical statistics (derivation/medical.ts): thresholds, recovery rates
  // and the base figures the Medical controls show.
  | "deathThreshold"
  | "unconsciousThreshold"
  | "comaThreshold"
  | "naturalHealing"
  | "assistedHealing"
  | "bleedoutRate"
  | "breathCapacity"
  | "loomingDeathBonus"
  | "unconsciousDuration"
  | "fatigueRecovery"
  | "fullFatigueRecovery"

  // Miscellaneous
  | "luck"
  | "size"
  | "reach"
  | "initiative"
  | "carryWeight"
  // Static Perceptive Range modifiers (metres), not situational vision.
  | "perceptiveRange"
  // How many Educations the character may hold.
  | "educationLimit"
  // How many Languages the character may know.
  | "languageLimit"

  // Skills
  | "allSkills"
  | "untrainedSkills"
  | "basicSkills"
  | "advancedSkills"
  | "strSkills"
  | "touSkills"
  | "agiSkills"
  | "wfrSkills"
  | "wfmSkills"
  | "intSkills"
  | "perSkills"
  | "crgSkills"
  | "chaSkills"
  | "ldrSkills"
  // A Skill type, and a Skill type tested with one Characteristic
  // (socialSkills; ldrSocialSkills: a Social Skill tested with Leadership).
  | SkillTypeTarget
  | SkillTypeCharacteristicTarget

  // Speed
  | "allSpeeds"
  | "allLandSpeeds"
  | "landHalf"
  | "landFull"
  | "landCharge"
  | "landRun"
  | "landSprint"
  | "jump"
  | "leap"
  | "climb"
  | "swim"
  | "allClimbSpeeds"
  | "climbHalf"
  | "climbFull"
  | "climbCharge"
  | "climbRun"
  | "climbSprint"
  | "allSwimSpeeds"
  | "swimHalf"
  | "swimFull"
  | "swimCharge"
  | "swimRun"
  | "swimSprint"
  | "allFlightSpeeds"
  | "flightHalf"
  | "flightFull"
  | "flightCharge"
  | "flightRun"
  | "flightSprint"
  | "allBurrowSpeeds"
  | "burrowHalf"
  | "burrowFull"
  | "burrowCharge"
  | "burrowRun"
  | "burrowSprint";

export type SkillTypeTarget = `${SkillType}Skills`;
export type SkillTypeCharacteristicTarget = `${CharacteristicId}${Capitalize<SkillType>}Skills`;

export type SkillChangeTarget = `skill:${string}`;
// One Skill tested with one Characteristic:
// `skillCharacteristic:<identifier>.<characteristicId>` (identifiers never
// contain ".").
export type SkillCharacteristicTarget = `skillCharacteristic:${string}`;
export type DrLocationChangeTarget = `drLocation:${string}`;

export type DynamicChangeTarget =
  | SkillChangeTarget
  | SkillCharacteristicTarget
  | DrLocationChangeTarget;

// A Change target is a constrained identifier, not a dotted data path — each
// value maps to a localization key (DOS100.item.changeTarget.*) for display.
// Dynamic targets use a namespaced prefix (skill:, drLocation:) with the
// stable keyed identity of the relevant Actor data as the suffix.
export type ChangeTarget =
  | StaticChangeTarget
  | DynamicChangeTarget;

export type StaticConditionalNoteTarget =
  // Characteristic Tests
  | "allCharacteristicTests"
  | "strTests"
  | "touTests"
  | "agiTests"
  | "wfrTests"
  | "wfmTests"
  | "intTests"
  | "perTests"
  | "crgTests"
  | "chaTests"
  | "ldrTests"

  // Attack
  | "allAttacks"
  | "weaponAttacks"
  | "meleeAttacks"
  | "naturalAttacks"
  | "rangedAttacks"
  | "thrownAttacks"
  | "allInboundAttacks"

  // Defense
  | "damageResistance"
  | "energyShields"

  // Miscellaneous
  | "initiative"

  // Skills
  | "allSkills"
  | "untrainedSkills"
  | "basicSkills"
  | "advancedSkills"
  | SkillTypeTarget
  | SkillTypeCharacteristicTarget

  // Speed
  | "allSpeeds"
  | "land"
  | "climb"
  | "swim"
  | "flight"
  | "burrow";

export type SkillConditionalNoteTarget = `skill:${string}`;

export type ConditionalNoteTarget =
  | StaticConditionalNoteTarget
  | SkillConditionalNoteTarget
  | SkillCharacteristicTarget;

export type ChangeSourceRef = {
  id: string;
  name: string;
};

export type ChangeData = {
  readonly id: string;
  enabled: boolean;
  target: ChangeTarget;
  mode: ChangeMode;
  formula: string;
  source: ChangeSourceRef;
};

export type ConditionalChangeData = {
  readonly id: string;
  enabled: boolean;
  target: ConditionalNoteTarget;
  value: string;
  // The whole number a player may choose to add to a Test it applies to
  // (test-resolution/conditionals.ts); null for a reminder. Zero is a
  // number. Never applied by preparation, never read out of `value`.
  modifier: number | null;
  source: ChangeSourceRef;
};

export type Changes = {
  computed: ChangeData[];
  conditional: ConditionalChangeData[];
};

export function changesField(): foundry.data.fields.SchemaField {
  const { SchemaField, ArrayField, BooleanField, NumberField, StringField } = foundry.data.fields;
  const sourceSchema = () =>
    new SchemaField({
      id: new StringField({ required: true, initial: "" }),
      name: new StringField({ required: true, initial: "" }),
    });
  return new SchemaField({
    computed: new ArrayField(
      new SchemaField({
        id: new StringField({ required: true, initial: () => foundry.utils.randomID() }),
        enabled: new BooleanField({ required: true, initial: true }),
        target: new StringField({ required: true, initial: "" }),
        mode: new StringField({ required: true, initial: "add" }),
        formula: new StringField({ required: true, initial: "" }),
        source: sourceSchema(),
      }),
    ),
    conditional: new ArrayField(
      new SchemaField({
        id: new StringField({ required: true, initial: () => foundry.utils.randomID() }),
        enabled: new BooleanField({ required: true, initial: true }),
        target: new StringField({ required: true, initial: "" }),
        value: new StringField({ required: true, initial: "" }),
        modifier: new NumberField({ required: true, nullable: true, integer: true, initial: null }),
        source: sourceSchema(),
      }),
    ),
  });
}
