import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS, type CharacteristicId, type CharacteristicsSource } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import type { ActorSkillSource, ActorSkillsSource, SkillTraining } from "../skill.js";
import type { ActorEducationSource, ActorEducationsSource } from "../education.js";
import { type CollectableItem, collectActorItems } from "./collect.js";
import { resolveComposition } from "./composition.js";
import { prepareCharacteristics } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { prepareLoad } from "./load.js";
import { prepareResources } from "./resources.js";
import { notesForTest, prepareSkills } from "./skills.js";
import { active, change, note } from "./test-items.js";

const race = (values: Partial<Record<CharacteristicId, number>> = {}) =>
  active("race", "race", {
    system: {
      advances: emptyAdvances(),
      baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, values[id] ?? 50])),
      baseMythicCharacteristics: null,
      baseSize: "normal",
      bodyLocations: { head: {} },
    },
  });

const skill = (overrides: Partial<ActorSkillSource> = {}): ActorSkillSource => ({
  name: "Skill",
  difficulty: "basic",
  type: [],
  training: "none",
  characteristic: "str",
  characteristics: ["str", "agi"],
  pinned: false,
  description: "",
  cost: { trained: 0, plus10: 0, plus20: 0 },
  ...overrides,
});

const education = (overrides: Partial<ActorEducationSource> = {}): ActorEducationSource => ({
  name: "Education",
  difficulty: "basic",
  training: "plus5",
  selected: "int",
  characteristics: ["int"],
  skills: [{ identifier: "medicine", name: "Medicine" }],
  pinned: false,
  description: "",
  cost: { plus5: 0, plus10: 0 },
  ...overrides,
});

const authored = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource;

function prepare(items: CollectableItem[], skills: ActorSkillsSource, educations: ActorEducationsSource = {}, options: { fatigue?: number; felt?: number } = {}) {
  const diagnostics: Diagnostics = [];
  const labels = derivationLabels(PLAIN_TEXT);
  const collection = collectActorItems(items, diagnostics);
  const stage = prepareCharacteristics(resolveComposition(collection, diagnostics), authored, collection.changes, labels, diagnostics);
  const resources = prepareResources(
    stage,
    { wounds: { upgrades: 0 }, fatigue: { value: options.fatigue ?? 0 }, luck: { purchased: 0, burnt: 0 } },
    collection.changes,
    labels,
    diagnostics,
  );
  const load = prepareLoad(stage, options.felt ?? 0, false, collection.changes, labels, diagnostics);
  const before = structuredClone({ skills, educations });
  const result = prepareSkills(skills, educations, stage, resources, load, collection.changes, labels, diagnostics);
  expect({ skills, educations }).toEqual(before);
  return { ...result, diagnostics, codes: diagnostics.map((d) => d.code), collection };
}

const value = (training: SkillTraining, difficulty: "basic" | "advanced" = "basic") => prepare([race()], { s: skill({ training, difficulty }) }).skills["s"]!.value;

describe("Skill Test targets", () => {
  it("are STR 50 plus training: untrained Basic 30, untrained Advanced 10, trained 50, +10 60, +20 70", () => {
    expect([value("none"), value("none", "advanced"), value("trained"), value("plus10"), value("plus20")]).toEqual([30, 10, 50, 60, 70]);
  });

  it("use the selected Characteristic, and explain the target in order", () => {
    const { skills } = prepare([race({ agi: 35 })], { s: skill({ characteristic: "agi", training: "plus10" }) });
    expect(skills["s"]!.value).toBe(45);
    expect(skills["s"]!.contributions.map((c) => c.value)).toEqual([35, 10]);
  });

  it("add Fatigue and each Change once, even when several selectors match it", () => {
    const shared = change("allSkills", "5");
    const ability = active("a", "ability", { changes: [shared, change("strSkills", "3"), change("skill:s", "2"), change("strTests", "1")] });
    // The same Change under two keys (a duplicated selector on one Item).
    const twice = active("b", "ability", { changes: [change("basicSkills", "4", { id: "dup" }), change("untrainedSkills", "-1")] });
    const { skills } = prepare([race(), ability, twice], { s: skill() }, {}, { fatigue: 2 });
    // 50 − 20 untrained + 1 STR Tests − 10 Fatigue + 5 + 4 − 1 + 3 + 2
    expect(skills["s"]!.value).toBe(34);
  });

  it("only take the load's movement penalty for Movement Skills", () => {
    // STR 50, TOU 50: Carry Weight 50; felt 60 is over-encumbered (−20).
    const { skills } = prepare([race()], { run: skill({ type: ["movement"], training: "trained" }), talk: skill({ type: ["social"], training: "trained" }) }, {}, { felt: 60 });
    expect([skills["run"]!.value, skills["talk"]!.value]).toEqual([30, 50]);
  });

  it("keep signed and over-100 targets, rounding down only once at the end", () => {
    const { skills } = prepare([race({ str: 95 }), active("a", "ability", { changes: [change("allSkills", "10.5"), change("allSkills", "0.75")] })], { s: skill({ training: "plus20" }) });
    expect(skills["s"]!.value).toBe(126);
    expect(prepare([race({ str: 5 })], { s: skill({ difficulty: "advanced" }) }).skills["s"]!.value).toBe(-35);
  });

  it("are unresolved, not guessed, for a Characteristic the Skill doesn't allow", () => {
    const { skills, codes } = prepare([race()], { s: skill({ characteristic: "int" }) });
    expect(skills["s"]!.value).toBeNull();
    expect(codes).toContain("invalidSkillCharacteristic");
  });

  it("diagnose a Change to a Skill the Actor doesn't have, creating nothing", () => {
    const { skills, codes } = prepare([race(), active("a", "ability", { changes: [change("skill:ghost", "5")] })], { s: skill() });
    expect(Object.keys(skills)).toEqual(["s"]);
    expect(codes).toContain("unknownSkillTarget");
  });

  it("don't change the Characteristic itself", () => {
    const items = [race(), active("a", "ability", { changes: [change("allSkills", "5")] })];
    const collection = collectActorItems(items, []);
    const labels = derivationLabels(PLAIN_TEXT);
    const stage = prepareCharacteristics(resolveComposition(collection, []), authored, collection.changes, labels, []);
    expect(stage.characteristics.str.value).toBe(50);
  });
});

describe("Education Test targets", () => {
  it("keep an untrained Advanced Skill's −40, then add +5 or +10", () => {
    const skills = { medicine: skill({ difficulty: "advanced", characteristic: "int", characteristics: ["int"] }) };
    const educations = { a: education({ selected: "medicine" }), b: education({ selected: "medicine", training: "plus10" }) };
    const result = prepare([race()], skills, educations);
    expect([result.educations["a"]!.value, result.educations["b"]!.value]).toEqual([15, 20]);
    expect(result.educations["a"]!.contributions.map((c) => c.value)).toEqual([50, -40, 5]);
  });

  it("build on a Characteristic Test with Fatigue counted once", () => {
    const { educations } = prepare([race()], {}, { a: education() }, { fatigue: 1 });
    expect(educations["a"]!.value).toBe(50 - 5 + 5);
  });

  it("are unresolved for a selection the Education doesn't allow, or a Skill the Actor lacks", () => {
    const { educations, codes } = prepare([race()], {}, { a: education({ selected: "per" }), b: education({ selected: "medicine" }) });
    expect([educations["a"]!.value, educations["b"]!.value]).toEqual([null, null]);
    expect(codes.filter((c) => c === "invalidEducationSelection")).toHaveLength(2);
  });

  it("are counted, and going over the limit removes nothing", () => {
    // INT 10: limit 2 × 1 = 2.
    const educations = { a: education(), b: education(), c: education() };
    const result = prepare([race({ int: 10 })], {}, educations);
    expect(result.educationCount).toBe(3);
    expect(Object.keys(result.educations)).toEqual(["a", "b", "c"]);
    expect(result.codes).toContain("educationOverLimit");
  });
});

describe("Conditional Notes for a Test", () => {
  it("gather the Characteristic, general, difficulty, training and exact Skill notes once each", () => {
    const item = active("a", "ability", {
      notes: [note("strTests", "steady"), note("allSkills", "focus"), note("untrainedSkills", "guess"), note("advancedSkills", "never"), note("skill:s", "exact")],
    });
    const { skills, educations, collection } = prepare([race()], { s: skill() }, { e: education({ selected: "s", skills: [{ identifier: "s", name: "S" }] }) });
    const run = prepare([race(), item], { s: skill() }, { e: education({ selected: "s", skills: [{ identifier: "s", name: "S" }] }) });
    expect(notesForTest(run.collection.conditionalNotes, run.skills["s"]!).map((n) => n.value)).toEqual(["steady", "focus", "guess", "exact"]);
    // An Education inherits its Skill's notes, without adding them twice.
    expect(run.educations["e"]!.noteTargets).toEqual(run.skills["s"]!.noteTargets);
    expect(notesForTest(collection.conditionalNotes, skills["s"]!)).toEqual([]);
    expect(educations["e"]!.value).toBe(35);
  });
});
