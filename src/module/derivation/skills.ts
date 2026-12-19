import { CHARACTERISTIC_IDS, type CharacteristicId, isCharacteristicId } from "../characteristic.js";
import type { ChangeTarget, ConditionalNoteTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import type { ActorEducationSource as ActorEducation, ActorEducationsSource as ActorEducations } from "../education.js";
import type { ActorSkillSource as ActorSkill, ActorSkillsSource as ActorSkills, SkillTraining } from "../skill.js";
import { SKILL_TYPE_CHARACTERISTIC_TARGETS, SKILL_TYPE_TARGETS, narrowSkillTargets, parseSkillCharacteristicTarget } from "../skill-targets.js";
import type { ChangeIndex, ConditionalNoteIndex } from "./collect.js";
import { applyChanges, changesFor } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import { notesFor } from "./conditional-notes.js";
import type { Diagnostics } from "./diagnostics.js";
import type { DerivationLabels } from "./labels.js";
import type { LoadStage } from "./load.js";
import type { ResourceStage } from "./resources.js";

// ── Skills (Mythic p.90) and Educations (p.105) ─────────────────────────
//
// A Skill's Test target, prepared arithmetic only (no roll, no clamping):
//   selected Characteristic's value
//   + training (untrained Basic −20, untrained Advanced −40, trained 0,
//     +10, +20)
//   + the Characteristic's own Test Changes (allCharacteristicTests,
//     <id>Tests), as for any Test of it
//   + Fatigue, once
//   + the load's physical-movement penalty, for Movement-type Skills
//   + Skill Changes: allSkills, untrainedSkills, basic/advancedSkills,
//     <id>Skills for the selected Characteristic, skill:<identifier>, each
//     of its types (socialSkills), each type with the Characteristic
//     (ldrSocialSkills) and the Skill with the Characteristic
//     (skillCharacteristic:<identifier>.<id>); a Change matched by several
//     selectors applies once. Conditional Notes follow the same scopes.
// then rounded down once. The swimming penalty depends on what the Test is
// for, so it stays a named situational modifier (load.tests.swim).
//
// A record whose selected Characteristic isn't one it allows is invalid: it
// stays editable, but has no target (null) and is diagnosed.
//
// An Education's target is the selected Characteristic's Test target or
// the selected Skill's target, plus +5 or +10. Everything in the
// underlying target is kept (including an untrained Advanced −40), and
// Fatigue isn't added again. An invalid selection is unresolved, never
// replaced. `education.value` counts purchased records; going over the
// limit is diagnosed, nothing is removed.

export type PreparedTest = {
  value: number | null;
  contributions: Contribution[];
  // The Conditional Note keys that apply to this Test, in order.
  noteTargets: ConditionalNoteTarget[];
};

export type SkillStage = {
  characteristicTests: Record<CharacteristicId, PreparedTest>;
  skills: Record<string, PreparedTest>;
  educations: Record<string, PreparedTest>;
  educationCount: number;
};

export const SKILL_STAGE_TARGETS: readonly string[] = [
  "allSkills",
  "untrainedSkills",
  "basicSkills",
  "advancedSkills",
  ...CHARACTERISTIC_IDS.map((id) => `${id}Skills`),
  ...SKILL_TYPE_TARGETS,
  ...SKILL_TYPE_CHARACTERISTIC_TARGETS,
];

const TRAINING_MODIFIER: Record<Exclude<SkillTraining, "none">, number> = { trained: 0, plus10: 10, plus20: 20 };

const UNAVAILABLE = (noteTargets: ConditionalNoteTarget[]): PreparedTest => ({ value: null, contributions: [], noteTargets });

export function prepareSkills(
  skills: ActorSkills,
  educations: ActorEducations,
  stage: CharacteristicStage,
  resources: ResourceStage,
  load: LoadStage,
  changes: ChangeIndex,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): SkillStage {
  // skill:<identifier> Changes naming a Skill this Actor doesn't have, and
  // skillCharacteristic: Changes naming one it doesn't have or pairing it
  // with a Characteristic it doesn't allow.
  for (const target of changes.keys()) {
    const pairing = parseSkillCharacteristicTarget(target);
    const known = pairing
      ? skills[pairing.identifier]?.characteristics.includes(pairing.characteristic)
      : !target.startsWith("skill:") || Boolean(skills[target.slice("skill:".length)]);
    if (known) continue;
    for (const change of changes.get(target) ?? []) diagnostics.push({ code: "unknownSkillTarget", itemId: change.itemId, changeId: change.id, target });
  }

  const fatigue = resources.tests.fatigue;
  const characteristicTests = Object.fromEntries(
    CHARACTERISTIC_IDS.map((id) => {
      const noteTargets: ConditionalNoteTarget[] = ["allCharacteristicTests", `${id}Tests`];
      const characteristic = stage.characteristics[id];
      if (characteristic.value === null) return [id, UNAVAILABLE(noteTargets)];
      const contributions: Contribution[] = [{ label: labels.text.localize(`DOS100.characteristic.${id}.full`), value: characteristic.value }];
      contributions.push(...resources.tests.characteristics[id].contributions);
      if (fatigue.value !== 0) contributions.push({ label: labels.term("fatigue"), value: fatigue.value });
      return [id, { value: sum(contributions), contributions, noteTargets }];
    }),
  ) as Record<CharacteristicId, PreparedTest>;

  const prepared: Record<string, PreparedTest> = {};
  for (const identifier of Object.keys(skills).sort()) {
    prepared[identifier] = prepareSkill(identifier, skills[identifier]!, characteristicTests, load, changes, stage, labels, diagnostics);
  }

  const preparedEducations: Record<string, PreparedTest> = {};
  for (const identifier of Object.keys(educations).sort()) {
    preparedEducations[identifier] = prepareEducation(identifier, educations[identifier]!, characteristicTests, prepared, labels, diagnostics);
  }

  const educationCount = Object.keys(educations).length;
  const limit = resources.educationLimit.value;
  if (limit !== null && educationCount > limit) diagnostics.push({ code: "educationOverLimit", detail: String(educationCount) });

  return { characteristicTests, skills: prepared, educations: preparedEducations, educationCount };
}

function prepareSkill(
  identifier: string,
  skill: ActorSkill,
  characteristicTests: Record<CharacteristicId, PreparedTest>,
  load: LoadStage,
  changes: ChangeIndex,
  stage: CharacteristicStage,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): PreparedTest {
  return skillTestFor(identifier, skill, skill.characteristic, { characteristicTests, load, changes, scope: stage.scope, labels, diagnostics });
}

// What a Skill's Test target needs from the earlier stages. A Test made
// later (the Test dialog) passes the Actor's finished derivation, so it
// resolves exactly what the sheet resolves.
export type SkillTestContext = {
  characteristicTests: Record<CharacteristicId, PreparedTest>;
  load: LoadStage;
  changes: ChangeIndex;
  scope: CharacteristicStage["scope"];
  labels: DerivationLabels;
  diagnostics: Diagnostics;
};

// A Skill's Test target with the given Characteristic: the record's
// selected one when preparing the Actor, or any other it allows when a
// Test is made with another. Every Change and Conditional Note scoped to
// that Characteristic is resolved afresh from its source, never adjusted
// from another Characteristic's total.
export function skillTestFor(identifier: string, skill: ActorSkill, id: CharacteristicId, context: SkillTestContext): PreparedTest {
  const { characteristicTests, load, changes, labels, diagnostics } = context;
  const training = skill.training;
  const untrained = training === "none";
  // Its types, its types with this Characteristic, itself with it.
  const narrow = narrowSkillTargets(identifier, skill.type, id);
  const noteTargets: ConditionalNoteTarget[] = [
    "allCharacteristicTests",
    `${id}Tests`,
    "allSkills",
    ...(untrained ? (["untrainedSkills"] as const) : []),
    skill.difficulty === "advanced" ? "advancedSkills" : "basicSkills",
    `skill:${identifier}`,
    ...narrow,
  ];
  if (!skill.characteristics.includes(id)) {
    diagnostics.push({ code: "invalidSkillCharacteristic", target: skill.name || identifier, detail: id });
    return UNAVAILABLE(noteTargets);
  }
  const base = characteristicTests[id];
  if (base.value === null) {
    diagnostics.push({ code: "unavailableInput", target: skill.name || identifier, detail: id });
    return UNAVAILABLE(noteTargets);
  }

  const contributions = [...base.contributions];
  if (training === "none") contributions.push({ label: labels.term(`untrained.${skill.difficulty}`), value: skill.difficulty === "advanced" ? -40 : -20 });
  else if (training !== "trained") contributions.push({ label: labels.text.localize(`DOS100.skills.training.${training}`), value: TRAINING_MODIFIER[training] });
  const movement = load.tests.movement;
  if (skill.type.includes("movement") && movement.value !== 0) contributions.push(...movement.contributions);

  const targets: ChangeTarget[] = [
    "allSkills",
    ...(untrained ? (["untrainedSkills"] as const) : []),
    skill.difficulty === "advanced" ? "advancedSkills" : "basicSkills",
    `${id}Skills`,
    `skill:${identifier}`,
    ...narrow,
  ];
  const result = applyChanges({ value: sum(contributions), contributions }, changesFor(changes, targets), {
    scope: context.scope,
    labels: labels.changes,
    diagnostics,
    integer: true,
  });
  return { value: result.value, contributions: result.contributions, noteTargets };
}

function prepareEducation(
  identifier: string,
  education: ActorEducation,
  characteristicTests: Record<CharacteristicId, PreparedTest>,
  skills: Record<string, PreparedTest>,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): PreparedTest {
  const selected = education.selected;
  const allowed = isCharacteristicId(selected) ? education.characteristics.includes(selected) : education.skills.some((skill) => skill.identifier === selected);
  const base = !allowed ? null : isCharacteristicId(selected) ? characteristicTests[selected] : (skills[selected] ?? null);
  if (!base) {
    diagnostics.push({ code: "invalidEducationSelection", target: education.name || identifier, detail: selected });
    return UNAVAILABLE([]);
  }
  // The underlying Test's notes, not added again.
  if (base.value === null) return UNAVAILABLE(base.noteTargets);
  const bonus = educationBonus(education);
  const contributions = [...base.contributions, { label: labels.text.localize(`DOS100.educations.training.${education.training}`), value: bonus }];
  return { value: base.value + bonus, contributions, noteTargets: base.noteTargets };
}

// What an Education adds to the Test it augments: +5 or +10 by training.
export function educationBonus(education: Pick<ActorEducation, "training">): number {
  return education.training === "plus10" ? 10 : 5;
}

const sum = (contributions: readonly Contribution[]) => contributions.reduce((total, entry) => total + entry.value, 0);

// The Conditional Notes for one prepared Test, from the already-indexed
// buckets: each note once, in the Test's key order.
export function notesForTest(index: ConditionalNoteIndex, test: PreparedTest) {
  return notesFor(index, test.noteTargets);
}
