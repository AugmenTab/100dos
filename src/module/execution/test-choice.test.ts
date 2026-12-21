import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS, type CharacteristicId } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import type { ActorEducationSource } from "../education.js";
import type { ActorSkillSource } from "../skill.js";
import { PLAIN_TEXT, derivationLabels } from "../derivation/labels.js";
import { preparePc } from "../derivation/prepare-pc.js";
import { restrictedSkillBase } from "../derivation/attacks.js";
import { active, blankPcSource, change, note } from "../derivation/test-items.js";
import type { TestOption } from "../items/action-authoring.js";
import type { TestActorView } from "../test-resolution/selection.js";
import { actionTest, choiceStands, optionCharacteristics } from "./test-choice.js";

// LDR 50 and CHA 9; PER 59 with +30 to Perception Skill Tests and a note.
const VALUES: Partial<Record<CharacteristicId, number>> = { ldr: 50, cha: 9, per: 59, int: 33 };
const race = active("race", "race", {
  name: "Human",
  system: { advances: emptyAdvances(), baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, VALUES[id] ?? 40])), baseMythicCharacteristics: { str: null, tou: null, agi: null }, baseSize: "normal", bodyLocations: { head: {} } },
});
const compass = active("compass", "ability", { name: "Compass", changes: [change("perSkills", "30")] });
const eagle = active("eagle", "ability", { name: "Eagle Eye", notes: [note("perTests", "+10 Visual.")] });

const skill = (o: Partial<ActorSkillSource>): ActorSkillSource => ({ name: "Skill", difficulty: "basic", type: [], training: "trained", characteristic: "int", characteristics: ["int"], pinned: false, description: "", cost: { trained: 0, plus10: 0, plus20: 0 }, ...o });
const SKILLS = {
  // Defaults to Leadership; also allows Charisma.
  command: skill({ name: "Command", characteristic: "ldr", characteristics: ["ldr", "cha"] }),
  investigation: skill({ name: "Investigation", training: "plus20", characteristic: "int", characteristics: ["int", "per", "cha"] }),
};
const EDUCATIONS: Record<string, ActorEducationSource> = {
  bartering: { name: "Bartering", difficulty: "basic", training: "plus5", selected: "investigation", characteristics: [], skills: [{ identifier: "investigation", name: "Investigation" }], pinned: false, description: "", cost: { plus5: 0, plus10: 0 } },
};

const source = blankPcSource({ skills: SKILLS, educations: EDUCATIONS });
const derivation = preparePc({ items: [race, compass, eagle], source });
const view: TestActorView = { skills: SKILLS, educations: EDUCATIONS, derivation, labels: derivationLabels(PLAIN_TEXT) };

const option = (identifier: string, characteristics: CharacteristicId[]): TestOption => ({ id: identifier, basis: { type: "skill", name: identifier, identifier, characteristics }, bonus: "", critical: { success: 1, failure: 100 } });
const none = { characteristic: null, education: null };

describe("an Action's Skill Test through the 19.2 resolver", () => {
  it("never uses a Skill default the Action excludes: Command restricted to Charisma is CHA, not LDR", () => {
    const test = actionTest(view, option("command", ["cha"]), none);
    expect([test.characteristics, test.characteristic, test.base?.value, test.base?.characteristicModifier]).toEqual([["cha"], "cha", 9, 0]);
    // Leadership is refused even when asked for.
    expect(actionTest(view, option("command", ["cha"]), { characteristic: "ldr", education: null }).characteristic).toBe("cha");
    expect(choiceStands(test, { characteristic: "ldr", education: null })).toBe(false);
    // The Combat default is restricted the same way.
    const base = restrictedSkillBase(SKILLS, { characteristicTests: derivation.tests.characteristicTests, load: derivation.load, changes: derivation.collection.changes, scope: derivation.characteristics.scope, labels: view.labels, diagnostics: [] }, derivation.tests.skills);
    expect([base("command", ["cha"])?.value, base("command", [])?.value, base("command", ["agi"])]).toEqual([9, 50, null]);
  });

  it("switches between two allowed Characteristics with their scoped Changes, Education and notes", () => {
    const restricted = option("investigation", ["per", "cha"]);
    expect(optionCharacteristics(restricted, ["int", "per", "cha"])).toEqual(["per", "cha"]);
    // The Skill's own INT isn't allowed: the first allowed, Perception.
    const per = actionTest(view, restricted, none);
    expect([per.characteristic, per.base?.value]).toEqual(["per", 59 + 20 + 30]);
    expect(per.base?.notes.map((n) => n.text)).toEqual(["+10 Visual."]);
    const cha = actionTest(view, restricted, { characteristic: "cha", education: "bartering" });
    expect([cha.characteristic, cha.education, cha.base?.value, cha.base?.notes]).toEqual(["cha", "bartering", 9 + 20 + 5, []]);
    expect(choiceStands(cha, { characteristic: "cha", education: "bartering" })).toBe(true);
  });

  it("leaves a Skill the Actor lacks unresolved, and a Characteristic option as itself", () => {
    expect(actionTest(view, option("piloting", []), none)).toMatchObject({ characteristic: null, base: null });
    const ldr: TestOption = { id: "ldr", basis: { type: "characteristic", characteristic: "ldr" }, bonus: "", critical: { success: 1, failure: 100 } };
    expect(actionTest(view, ldr, none)).toMatchObject({ characteristics: ["ldr"], characteristic: "ldr", base: { value: 50 } });
  });
});
