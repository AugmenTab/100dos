import { CHARACTERISTIC_IDS, type CharacteristicId } from "./characteristic.js";
import { type Contributions } from "./contribution.js";

export type SkillDifficulty = "basic" | "advanced";
export const SKILL_DIFFICULTIES: SkillDifficulty[] = ["basic", "advanced"];

export type SkillType = "social" | "movement" | "fieldcraft";
export const SKILL_TYPES: SkillType[] = ["social", "movement", "fieldcraft"];

export type SkillTraining = "none" | "trained" | "plus10" | "plus20";
export const SKILL_TRAININGS: SkillTraining[] = ["none", "trained", "plus10", "plus20"];

export type SkillIdentifier = string;

export type SkillCost = {
  trained: number;
  plus10: number;
  plus20: number;
};

// The record key under system.skills is the Skill's stable identity — not
// duplicated here. A later name change must not imply re-keying the
// record.
export type ActorSkill = {
  name: string;
  difficulty: SkillDifficulty;
  type: SkillType[];
  training: SkillTraining;
  // The Actor's currently selected Characteristic for this Skill, and the
  // ordered set of Characteristics valid to select — two different fields
  // for two different jobs. A selection outside the allowed set stays
  // editable but has no Test target (derivation/skills.ts).
  characteristic: CharacteristicId;
  characteristics: CharacteristicId[];
  pinned: boolean;
  description: string;
  cost: SkillCost;
  // Prepared, never stored: the Test target (null when the record is
  // invalid or its Characteristic unavailable) and its breakdown
  // (derivation/skills.ts).
  value: number | null;
  contributions: Contributions;
};

// What a record stores.
export type ActorSkillSource = Omit<ActorSkill, "value" | "contributions">;

export type ActorSkills = Record<SkillIdentifier, ActorSkill>;
export type ActorSkillsSource = Record<SkillIdentifier, ActorSkillSource>;

// The definition fields an Actor Skill is stamped from or manually authored.
// Actor-only fields (training, characteristic, pinned) are not part of the
// definition.
export type ActorSkillDefinition = {
  name: string;
  difficulty: SkillDifficulty;
  type: SkillType[];
  characteristics: CharacteristicId[];
  description: string;
  cost: SkillCost;
  identifier: string;
};

// Shared creation path used by both the Skill Stamp drop and manual Actor
// Skill creation. Actor-only fields are initialized to their established
// defaults. Arrays and cost are independent copies, not references to the
// source definition.
export function createActorSkillRecord(def: ActorSkillDefinition): ActorSkillSource {
  return {
    name: def.name,
    difficulty: def.difficulty,
    type: [...def.type],
    characteristics: [...def.characteristics],
    description: def.description,
    cost: { ...def.cost },
    training: SKILL_TRAININGS[0],
    characteristic: def.characteristics[0] ?? CHARACTERISTIC_IDS[0],
    pinned: false,
  };
}

function actorSkillField(): foundry.data.fields.SchemaField {
  const { SchemaField, StringField, NumberField, BooleanField, HTMLField, ArrayField } = foundry.data.fields;
  return new SchemaField({
    name: new StringField({ required: true, initial: "" }),
    difficulty: new StringField({ required: true, initial: SKILL_DIFFICULTIES[0], choices: SKILL_DIFFICULTIES }),
    // A Skill may belong to more than one Type (e.g. both Social and
    // Fieldcraft) — a set, not a single category. Defaults empty, same as
    // `characteristics` below: nothing here assumes a Skill has been fully
    // populated yet.
    type: new ArrayField(new StringField({ required: true, choices: SKILL_TYPES }), { required: true, initial: [] }),
    training: new StringField({ required: true, initial: SKILL_TRAININGS[0], choices: SKILL_TRAININGS }),
    // No universal default Characteristic is meaningful — this
    // leftmost-literal initial exists only to satisfy the field system,
    // matching every other enum field in this schema, and is never
    // exercised while system.skills starts empty.
    characteristic: new StringField({ required: true, initial: CHARACTERISTIC_IDS[0], choices: CHARACTERISTIC_IDS }),
    characteristics: new ArrayField(new StringField({ required: true, choices: CHARACTERISTIC_IDS }), {
      required: true,
      initial: [],
    }),
    pinned: new BooleanField({ required: true, initial: false }),
    description: new HTMLField({ required: true, initial: "" }),
    cost: new SchemaField({
      trained: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
      plus10: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
      plus20: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
    }),
  });
}

// Returns the net XP cost (positive) or refund (negative) for a training
// level change. Each cost field represents crossing one tier boundary:
//   cost.trained  = none → trained
//   cost.plus10   = trained → +10
//   cost.plus20   = +10 → +20
// Multi-level transitions sum every boundary crossed.
export function trainingCostDelta(
  previous: SkillTraining,
  next: SkillTraining,
  cost: SkillCost,
): number {
  const prevIdx = SKILL_TRAININGS.indexOf(previous);
  const nextIdx = SKILL_TRAININGS.indexOf(next);
  const tierCosts = [cost.trained, cost.plus10, cost.plus20];
  let delta = 0;
  if (nextIdx > prevIdx) {
    for (let i = prevIdx; i < nextIdx; i++) delta += tierCosts[i];
  } else {
    for (let i = nextIdx; i < prevIdx; i++) delta -= tierCosts[i];
  }
  return delta;
}

// A keyed collection of arbitrary Skill identifiers, not a fixed set of
// named fields — every Actor's Skill list is arbitrary, so there's nothing
// to default to. TODO: empty by design; core Skill seeding is a future task.
export function skillsField(): foundry.data.fields.TypedObjectField {
  const { TypedObjectField } = foundry.data.fields;
  return new TypedObjectField(actorSkillField(), { required: true, initial: {} });
}
