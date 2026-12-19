// How Sable-127 is built, in order: the player's choices, nothing more.
// world-items.json holds the standalone content the GM's world already has
// (each Item's id kept from the world Sable was first built in, so the Item
// links and Change sources it carries resolve as they did there). The spec
// (sable-127.spec.ts) performs these steps through the sheet, in this
// order; the XP ledger it produces is therefore in this order too.
//
// Nothing here is read from reference.json: the reference is only ever the
// expected result.

export const ACTOR_NAME = "Sable-127";

export const BASICS = {
  height: "209",
  weight: "176",
  age: "41",
  gender: "Female",
};

export const SOLDIER_TYPE = "Spartan-II";

export const STARTING_XP = { description: "Starting XP", value: "20000" };

// Characteristic points allotted at creation (Record → Basics).
export const CREATION = {
  str: 10,
  tou: 14,
  agi: 9,
  wfr: 12,
  wfm: 8,
  int: 11,
  per: 7,
  crg: 6,
  cha: 4,
  ldr: 4,
} as const;

// Advancements bought with XP, in purchase order, at their standard cost.
export const ADVANCES = [
  "str",
  "str",
  "tou",
  "agi",
  "wfr",
  "wfr",
  "wfm",
  "int",
  "per",
] as const;

// Languages acquired by dropping their Stamps; English is the free one.
export const LANGUAGES = [
  { name: "English", amount: "0" },
  { name: "Japanese", amount: null },
  { name: "Sangheili", amount: null },
] as const;

export const WOUND_UPGRADES = 2;
export const LUCK_UPGRADES = 1;

// Free Weapon and Faction Trainings, bought at 0 XP (their zero-value
// ledger entries are then deleted: the character paid nothing for them).
export const WEAPON_TRAININGS = [
  "basic",
  "infantry",
  "heavy",
  "advanced",
  "launcher",
  "longRange",
  "ordnance",
  "cannon",
  "melee",
] as const;
export const FACTION_TRAININGS = ["UNSC", "Covenant", "Forerunner"] as const;

// Skills dropped onto the sheet, then trained. `free` steps are skipped at
// the XP prompt (starting training); `paid` ones are recorded at the
// prompt's default cost.
export const SKILLS = [
  "Investigation",
  "Evasion",
  "Technology (Human)",
  "Camouflage",
  "Athletics",
  "Intimidation",
  "Survival",
  "Command",
  "Medication (Human)",
  "Security",
] as const;
// The world's Security Skill is a blank stub (made in passing for
// Computer Security's Skill list); the character's own record is filled
// in afterwards with the Skills tab's Edit dialog, and its Test
// Characteristic chosen.
export const SKILL_EDITS = [
  {
    id: "security",
    difficulty: "advanced",
    cost: { trained: "300", plus10: "500", plus20: "700" },
    types: ["fieldcraft"],
    characteristics: ["int"],
    characteristic: "int",
  },
] as const;

export const SKILL_TRAINING: Array<{
  id: string;
  to: string;
  xp: "skip" | "record";
}> = [
  { id: "investigation", to: "plus10", xp: "skip" },
  { id: "evasion", to: "plus10", xp: "skip" },
  { id: "technologyHuman", to: "plus10", xp: "skip" },
  { id: "camouflage", to: "plus10", xp: "skip" },
  { id: "athletics", to: "trained", xp: "skip" },
  { id: "intimidation", to: "trained", xp: "skip" },
  { id: "survival", to: "trained", xp: "skip" },
  { id: "investigation", to: "plus20", xp: "record" },
  { id: "athletics", to: "plus10", xp: "record" },
  { id: "command", to: "trained", xp: "record" },
  { id: "medicationHuman", to: "trained", xp: "record" },
];

// Educations dropped onto the sheet (recorded at +5), Aeronautics then
// raised to +10, and its Skill target chosen.
export const EDUCATIONS = [
  "Aeronautics",
  "Armor Smithing",
  "Bartering",
  "Computer Security",
] as const;
export const EDUCATION_TRAINING = [
  { id: "aeronautics", to: "plus10" },
] as const;
export const EDUCATION_TARGETS = [
  { id: "aeronautics", skill: "evasion" },
] as const;

export const PINNED_SKILLS = ["evasion"] as const;
export const PINNED_EDUCATIONS = ["aeronautics"] as const;

// Templates, then Traits: no XP prompt. Broken and Augmented (Spartan-II)
// bring their granted Items with them.
export const TEMPLATES = [
  "Upbringing: Military",
  "Environment: Country",
  "Lifestyle: Hunter (1-5)",
  "Lifestyle: Patient (1-6)",
  "Lifestyle: Wild (6-9)",
] as const;
export const TRAITS = [
  "Broken",
  "Augmented (Spartan-II)",
  "Forte",
  "Robust",
  "Vigorous",
  "Support Points",
  "Carry Weight",
] as const;

// On the owned Lifestyle: Hunter, the Warfare Range Change is retargeted
// from WFR Tests to the WFR Characteristic itself.
export const RETARGET = {
  item: "Lifestyle: Hunter (1-5)",
  from: "wfrTests",
  category: "characteristics",
  to: "wfr",
} as const;

// Support Points is pinned to Quick Use and shown in the Combat tab.
export const SUPPORT_POINTS = "Support Points";

// Abilities: the Spartan-II augmentation Abilities came free (skipped);
// the rest are bought at their listed cost.
export const ABILITIES: Array<{ name: string; xp: "skip" | "record" }> = [
  { name: "Gather Senses", xp: "skip" },
  { name: "Mobile Fire", xp: "skip" },
  { name: "Rapid Reload", xp: "skip" },
  { name: "Eagle Eye", xp: "record" },
  { name: "Evasive Maneuvers", xp: "record" },
  { name: "Quickdraw", xp: "record" },
  { name: "Hand-To-Hand Basic", xp: "record" },
  { name: "Modern Army Combative", xp: "record" },
];

export const ARMOR = "Compass MJOLNIR Mk VI";

// Current resources once everything is bought.
export const CURRENT = { wounds: "102", luck: "4" };

// Medical history: each control and Body Location was set and then
// returned to normal. The controls' tracker Effects remain (they are kept
// once created), and the Body Locations touched keep a healthy record.
export const MEDICAL_CONTROLS: Array<{
  control: string;
  state: string;
  then?: { field: string; value: string };
}> = [
  { control: "bleedout", state: "active" },
  { control: "bleedout", state: "inactive" },
  {
    control: "consciousness",
    state: "unconscious",
    then: { field: "system.medical.consciousness.unit", value: "round" },
  },
  { control: "consciousness", state: "conscious" },
];
export const BODY_LOCATIONS: Array<{ location: string; condition: string }> = [
  { location: "head", condition: "destroyed" },
  { location: "head", condition: "healthy" },
  { location: "torso", condition: "destroyed" },
  { location: "torso", condition: "healthy" },
  { location: "leftArm", condition: "broken" },
  { location: "leftArm", condition: "healthy" },
];
