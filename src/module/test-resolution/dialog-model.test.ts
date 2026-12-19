import { describe, expect, it } from "vitest";
import {
  CHARACTERISTIC_IDS,
  type CharacteristicId,
} from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import type { ActorEducationSource } from "../education.js";
import type { ActorSkillSource } from "../skill.js";
import { PLAIN_TEXT, derivationLabels } from "../derivation/labels.js";
import { preparePc } from "../derivation/prepare-pc.js";
import { active, blankPcSource, note } from "../derivation/test-items.js";
import {
  changeDialogState,
  initialDialogState,
  testDialogModel,
} from "./dialog-model.js";
import type { TestActorView, TestEntry } from "./selection.js";

const VALUES: Partial<Record<CharacteristicId, number>> = {
  int: 33,
  per: 59,
  agi: 74,
  cha: 9,
};
const race = active("race", "race", {
  system: {
    advances: emptyAdvances(),
    baseCharacteristics: Object.fromEntries(
      CHARACTERISTIC_IDS.map((id) => [id, VALUES[id] ?? 50]),
    ),
    baseMythicCharacteristics: { str: null, tou: null, agi: 3 },
    baseSize: "normal",
    bodyLocations: { head: {} },
  },
});
const eagleEye = active("eagle", "ability", {
  name: "Eagle Eye",
  notes: [note("perTests", "+10 Visual.")],
});

const skill = (o: Partial<ActorSkillSource>): ActorSkillSource => ({
  name: "",
  difficulty: "basic",
  type: [],
  training: "none",
  characteristic: "int",
  characteristics: ["int"],
  pinned: false,
  description: "",
  cost: { trained: 0, plus10: 0, plus20: 0 },
  ...o,
});
const education = (o: Partial<ActorEducationSource>): ActorEducationSource => ({
  name: "",
  difficulty: "basic",
  training: "plus5",
  selected: "",
  characteristics: [],
  skills: [],
  pinned: false,
  description: "",
  cost: { plus5: 0, plus10: 0 },
  ...o,
});

const skills = {
  investigation: skill({
    name: "Investigation",
    training: "plus20",
    characteristics: ["int", "per", "cha"],
  }),
  evasion: skill({
    name: "Evasion",
    training: "plus10",
    characteristic: "agi",
    characteristics: ["agi", "wfm"],
  }),
  deception: skill({
    name: "Deception",
    characteristic: "cha",
    characteristics: ["cha"],
  }),
};
const educations = {
  bartering: education({
    name: "Bartering",
    selected: "investigation",
    skills: [
      { identifier: "investigation", name: "Investigation" },
      { identifier: "deception", name: "Deception" },
    ],
  }),
};
const view: TestActorView = {
  skills,
  educations,
  derivation: preparePc({
    items: [race, eagleEye],
    source: blankPcSource({ skills, educations }),
  }),
  labels: derivationLabels(PLAIN_TEXT),
};

const open = (entry: TestEntry) => {
  const state = initialDialogState(view, entry)!;
  return { state, model: testDialogModel(view, entry, state, PLAIN_TEXT) };
};

describe("the Test dialog", () => {
  it("opens Investigation at 53 with no Education, Challenging, one Test, and Investigation + Bartering at 58", () => {
    const { state, model } = open({
      kind: "skill",
      identifier: "investigation",
    });
    expect(state).toEqual({
      route: null,
      characteristic: "int",
      education: "",
      difficulty: "challenging",
      situational: "",
      applyMythic: true,
      count: "1",
      stackingPenalty: "0",
    });
    expect(model.target).toBe(53);
    expect(model.caption).toBe("DOS100.test.target");
    expect(model.rollLabel).toBe("DOS100.test.rollOne");
    expect(model.characteristicOptions.map((o) => o.value)).toEqual([
      "int",
      "per",
      "cha",
    ]);
    expect(model.educationOptions.map((o) => o.value)).toEqual(["bartering"]);
    expect(model.mythicLabel).toBeNull();
    const withBartering = changeDialogState(
      view,
      { kind: "skill", identifier: "investigation" },
      state,
      { education: "bartering" },
    );
    expect(
      testDialogModel(
        view,
        { kind: "skill", identifier: "investigation" },
        withBartering,
        PLAIN_TEXT,
      ).target,
    ).toBe(58);
  });

  it("opens Bartering through Investigation, keeps it fixed, and switches route to Deception's own Characteristic", () => {
    const entry = { kind: "education", identifier: "bartering" } as const;
    const { state, model } = open(entry);
    expect(state.route).toBe("skill:investigation");
    expect(model.fixedEducation).toBe("Bartering");
    expect(model.target).toBe(58);
    expect(model.routeOptions!.map((o) => o.value)).toEqual([
      "skill:deception",
      "skill:investigation",
      "characteristic:int",
    ]);
    const perception = changeDialogState(view, entry, state, {
      characteristic: "per",
    });
    const perModel = testDialogModel(view, entry, perception, PLAIN_TEXT);
    expect(perModel.target).toBe(59 + 20 + 5);
    expect(perModel.notes).toEqual(["DOS100.test.note"]);
    const deception = changeDialogState(view, entry, perception, {
      route: "skill:deception",
    });
    expect(deception.characteristic).toBe("cha");
    expect(testDialogModel(view, entry, deception, PLAIN_TEXT).notes).toEqual(
      [],
    );
    const direct = changeDialogState(view, entry, deception, {
      route: "characteristic:int",
    });
    expect(testDialogModel(view, entry, direct, PLAIN_TEXT).target).toBe(38);
  });

  it("clears an Education that no longer applies when the Characteristic changes, rather than swapping it", () => {
    const entry = { kind: "characteristic", id: "int" } as const;
    const { state } = open(entry);
    const chosen = changeDialogState(view, entry, state, {
      education: "bartering",
    });
    expect(testDialogModel(view, entry, chosen, PLAIN_TEXT).target).toBe(38);
    expect(
      changeDialogState(view, entry, chosen, { education: "ghost" }).education,
    ).toBe("");
  });

  it("labels several Tests, shows every target in order, and offers Mythic only where it applies", () => {
    const entry = { kind: "skill", identifier: "evasion" } as const;
    const { state, model } = open(entry);
    expect(model.mythicLabel).toBe("DOS100.test.applyMythic");
    const nine = testDialogModel(
      view,
      entry,
      { ...state, count: "9", stackingPenalty: "-10" },
      PLAIN_TEXT,
    );
    expect(nine.multiple).toBe(true);
    expect(nine.caption).toBe("DOS100.test.firstTarget");
    expect(nine.rollLabel).toBe("DOS100.test.rollMany");
    expect(nine.targets).toEqual([84, 74, 64, 54, 44, 34, 24, 14, 4]);
    expect(
      testDialogModel(
        view,
        entry,
        changeDialogState(view, entry, state, { characteristic: "wfm" }),
        PLAIN_TEXT,
      ).mythicLabel,
    ).toBeNull();
  });

  it("reports the invalid field and resolves nothing", () => {
    const entry = { kind: "skill", identifier: "evasion" } as const;
    const { state } = open(entry);
    expect(
      testDialogModel(view, entry, { ...state, count: "0" }, PLAIN_TEXT),
    ).toMatchObject({ invalid: "count", resolved: null, target: null });
    expect(
      testDialogModel(view, entry, { ...state, count: "100" }, PLAIN_TEXT)
        .invalid,
    ).toBe("count");
    expect(
      testDialogModel(view, entry, { ...state, situational: "1.5" }, PLAIN_TEXT)
        .invalid,
    ).toBe("situational");
    expect(
      testDialogModel(
        view,
        entry,
        { ...state, count: "3", stackingPenalty: "5" },
        PLAIN_TEXT,
      ).invalid,
    ).toBe("stackingPenalty");
    expect(
      testDialogModel(view, entry, { ...state, characteristic: "" }, PLAIN_TEXT)
        .invalid,
    ).toBe("selection");
  });

  it("starts every opening fresh, the same state a quick roll resolves", () => {
    const entry = { kind: "skill", identifier: "investigation" } as const;
    expect(initialDialogState(view, entry)).toEqual(
      initialDialogState(view, entry),
    );
    expect(
      initialDialogState(view, { kind: "skill", identifier: "missing" }),
    ).toBeNull();
  });

  it("explains the first target in an escaped breakdown that sums to it", () => {
    const entry = { kind: "skill", identifier: "evasion" } as const;
    const { state } = open(entry);
    const model = testDialogModel(
      view,
      entry,
      { ...state, difficulty: "hard", situational: "-15" },
      PLAIN_TEXT,
    );
    expect(model.target).toBe(79);
    expect(
      model.resolved!.contributions.reduce((sum, c) => sum + c.value, 0),
    ).toBe(79);
    expect(model.tooltipHtml).toContain("-15");
    expect(model.tooltipHtml).toContain("+30");
  });
});
