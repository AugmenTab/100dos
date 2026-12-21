import type { CharacteristicId } from "../characteristic.js";
import type { TestOption } from "../items/action-authoring.js";
import {
  type EducationChoice,
  type TestActorView,
  type TestBase,
  type TestSelection,
  educationChoices,
  prepareTestBase,
  skillCharacteristics,
} from "../test-resolution/selection.js";

// ── An Action's initiating Test through the 19.2 resolver ───────────────
//
// An Action's Test option names a Characteristic, or a Skill with the
// Characteristics the Action allows it to be tested with. A Skill option
// can use only what both the Skill and the Action allow, and resolve now;
// a Skill's own default outside that set is never used. The chosen
// Characteristic and any applicable Education resolve exactly as a 19.2
// Test does (scoped Changes, the Education's bonus, Conditional Notes,
// the Characteristic's modifier for its critical floor). Pure.

export type ActionTestChoice = { characteristic: CharacteristicId | null; education: string | null };

export type ActionTest = {
  // The Characteristics this option can be tested with now (one for a
  // Characteristic option), in the Skill's own order.
  characteristics: CharacteristicId[];
  characteristic: CharacteristicId | null;
  educations: EducationChoice[];
  education: string | null;
  // The prepared base, or null when nothing allowed resolves (the Actor
  // lacks the Skill, or no allowed Characteristic resolves).
  base: TestBase | null;
};

// The Characteristics an option allows, before asking what resolves:
// a Skill option's own list, or every one the Skill allows when it lists
// none.
export function optionCharacteristics(option: TestOption, skillAllows: readonly CharacteristicId[]): CharacteristicId[] {
  if (option.basis.type === "characteristic") return [option.basis.characteristic];
  const own = option.basis.characteristics;
  return own.length > 0 ? skillAllows.filter((id) => own.includes(id)) : [...skillAllows];
}

export function actionTest(view: TestActorView, option: TestOption, choice: ActionTestChoice): ActionTest {
  let selection: Omit<TestSelection, "education">;
  let characteristics: CharacteristicId[];
  if (option.basis.type === "characteristic") {
    const id = option.basis.characteristic;
    characteristics = view.derivation.tests.characteristicTests[id].value === null ? [] : [id];
    selection = { entry: { kind: "characteristic", id }, skill: null, characteristic: id };
  } else {
    const identifier = option.basis.identifier;
    characteristics = optionCharacteristics(option, skillCharacteristics(view, identifier));
    const own = (Object.hasOwn(view.skills, identifier) ? view.skills[identifier]?.characteristic : undefined) ?? null;
    const characteristic = choice.characteristic && characteristics.includes(choice.characteristic) ? choice.characteristic : own && characteristics.includes(own) ? own : (characteristics[0] ?? null);
    if (!characteristic) return { characteristics, characteristic: null, educations: [], education: null, base: null };
    selection = { entry: { kind: "skill", identifier }, skill: identifier, characteristic };
  }
  if (characteristics.length === 0) return { characteristics, characteristic: null, educations: [], education: null, base: null };
  const educations = educationChoices(view, selection);
  const education = choice.education && educations.some((e) => e.identifier === choice.education) ? choice.education : null;
  const base = prepareTestBase(view, { ...selection, education });
  return { characteristics, characteristic: selection.characteristic, educations, education, base };
}

// Whether a choice made in the dialog still stands as made: a stale
// Characteristic or Education is never replaced by another at submission.
export function choiceStands(test: ActionTest, choice: ActionTestChoice): boolean {
  if (choice.characteristic !== null && test.characteristic !== choice.characteristic) return false;
  if (choice.education !== null && test.education !== choice.education) return false;
  return test.base !== null;
}
