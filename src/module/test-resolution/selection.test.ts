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
import {
  active,
  blankPcSource,
  change,
  note,
} from "../derivation/test-items.js";
import type { CollectableItem } from "../derivation/collect.js";
import {
  type TestActorView,
  type TestEntry,
  defaultSelection,
  educationChoices,
  educationRoutes,
  prepareTestBase,
  selectableCharacteristics,
  selectionForRoute,
  selectionValid,
} from "./selection.js";
import { resolveTest, testSnapshot } from "./resolve.js";
import type { TestChoices } from "./resolve.js";

// An isolated character shaped like the handoff's examples: INT 33,
// PER 59, AGI 74 with Mythic AGI 3, CHA 9.
const VALUES: Partial<Record<CharacteristicId, number>> = {
  int: 33,
  per: 59,
  agi: 74,
  cha: 9,
  wfm: 53,
};

const race = active("race", "race", {
  name: "Spartan",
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

const skill = (overrides: Partial<ActorSkillSource>): ActorSkillSource => ({
  name: "Skill",
  difficulty: "basic",
  type: [],
  training: "none",
  characteristic: "int",
  characteristics: ["int"],
  pinned: false,
  description: "",
  cost: { trained: 0, plus10: 0, plus20: 0 },
  ...overrides,
});

const education = (
  overrides: Partial<ActorEducationSource>,
): ActorEducationSource => ({
  name: "Education",
  difficulty: "basic",
  training: "plus5",
  selected: "",
  characteristics: [],
  skills: [],
  pinned: false,
  description: "",
  cost: { plus5: 0, plus10: 0 },
  ...overrides,
});

const SKILLS = {
  investigation: skill({
    name: "Investigation",
    type: ["social", "fieldcraft"],
    training: "plus20",
    characteristic: "int",
    characteristics: ["int", "per", "cha"],
  }),
  evasion: skill({
    name: "Evasion",
    type: ["movement"],
    training: "plus10",
    characteristic: "agi",
    characteristics: ["agi", "wfm"],
  }),
  deception: skill({
    name: "Deception",
    training: "none",
    characteristic: "cha",
    characteristics: ["cha"],
  }),
};

const EDUCATIONS = {
  bartering: education({
    name: "Bartering",
    selected: "investigation",
    skills: [
      { identifier: "investigation", name: "Investigation" },
      { identifier: "deception", name: "Deception" },
      { identifier: "appeal", name: "Appeal" },
    ],
  }),
  aeronautics: education({
    name: "Aeronautics",
    training: "plus10",
    selected: "evasion",
    skills: [{ identifier: "evasion", name: "Evasion" }],
  }),
  computerSecurity: education({
    name: "Computer Security",
    selected: "int",
    characteristics: ["int"],
  }),
  survival: education({
    name: "Survival",
    selected: "per",
    characteristics: ["per"],
  }),
};

// Scoped Changes for Perception Skill Tests (two sources), and a note.
const compass = active("compass", "ability", {
  name: "Compass",
  changes: [change("perSkills", "25")],
});
const scope = active("scope", "ability", {
  name: "Spotter",
  changes: [change("perSkills", "5")],
});
const eagleEye = active("eagle", "ability", {
  name: "Eagle Eye",
  notes: [note("perTests", "+10 Visual.")],
});

function actorView(
  items: CollectableItem[] = [race, compass, scope, eagleEye],
  skills: Record<string, ActorSkillSource> = SKILLS,
  educations: Record<string, ActorEducationSource> = EDUCATIONS,
): TestActorView {
  const source = blankPcSource({ skills, educations });
  const derivation = preparePc({ items, source });
  return {
    skills,
    educations,
    derivation,
    labels: derivationLabels(PLAIN_TEXT),
  };
}

const view = actorView();
const choices = (overrides: Partial<TestChoices> = {}): TestChoices => ({
  difficulty: "challenging",
  situational: 0,
  applyMythic: true,
  count: 1,
  stackingPenalty: 0,
  conditionals: [],
  ...overrides,
});
const labels = {
  difficulty: (key: string) => key,
  situational: "Situational Modifier",
  mythic: (id: string) => `Mythic ${id}`,
};

const base = (
  entry: TestEntry,
  patch: Partial<NonNullable<ReturnType<typeof defaultSelection>>> = {},
) => {
  const selection = defaultSelection(view, entry);
  return prepareTestBase(view, { ...selection!, ...patch });
};

describe("Investigation", () => {
  it("is INT 33 + training 20 = 53; Bartering +5 makes 58; direct INT with Bartering is 38", () => {
    expect(base({ kind: "skill", identifier: "investigation" })!.value).toBe(
      53,
    );
    expect(
      base(
        { kind: "skill", identifier: "investigation" },
        { education: "bartering" },
      )!.value,
    ).toBe(58);
    expect(
      base({ kind: "characteristic", id: "int" }, { education: "bartering" })!
        .value,
    ).toBe(38);
  });

  it("rolls 32 against 53 for 2 DoS and a margin of +21", () => {
    const snapshot = testSnapshot(
      resolveTest(
        base({ kind: "skill", identifier: "investigation" })!,
        choices(),
        labels,
      ),
      [32],
    );
    expect(snapshot.results).toEqual([
      {
        index: 1,
        roll: 32,
        target: 53,
        stacking: 0,
        outcome: "success",
        critical: false,
        degrees: 2,
        margin: 21,
        modifierFloor: false,
      },
    ]);
  });

  it("explains each target in order, adding the Education once", () => {
    const b = base(
      { kind: "skill", identifier: "investigation" },
      { education: "bartering" },
    )!;
    expect(b.contributions.map((c) => [c.label, c.value])).toEqual([
      ["DOS100.characteristic.int.full", 33],
      ["DOS100.skills.training.plus20", 20],
      ["Bartering", 5],
    ]);
    expect(b.contributions.reduce((sum, c) => sum + c.value, 0)).toBe(b.value);
  });
});

describe("switching Characteristic", () => {
  it("replaces scoped bonuses and notes with PER's, and adds nothing for Eagle Eye's text", () => {
    const per = base(
      { kind: "skill", identifier: "investigation" },
      { characteristic: "per" },
    )!;
    // PER 59 + 20 + Compass 25 + Spotter 5 (both perSkills sources).
    expect(per.value).toBe(109);
    expect(per.contributions.map((c) => c.label)).toEqual([
      "DOS100.characteristic.per.full",
      "DOS100.skills.training.plus20",
      "Compass",
      "Spotter",
    ]);
    expect(per.notes).toMatchObject([
      { source: "Eagle Eye", text: "+10 Visual.", modifier: null },
    ]);
    expect(per.contributions.reduce((sum, c) => sum + c.value, 0)).toBe(
      per.value,
    );
  });

  it("removes them again on the way back to INT", () => {
    const back = base(
      { kind: "skill", identifier: "investigation" },
      { characteristic: "int" },
    )!;
    expect(back.value).toBe(53);
    expect(back.notes).toEqual([]);
    expect(back.contributions.map((c) => c.label)).not.toContain("Compass");
  });

  it("keeps Characteristic gates: only PER Tests take PER Changes, and untrained, type and Skill scopes apply where they match", () => {
    const gated = actorView([
      race,
      active("gates", "ability", {
        name: "Gates",
        changes: [
          change("untrainedSkills", "-3"),
          change("advancedSkills", "-7"),
          change("basicSkills", "2"),
          change("chaSkills", "4"),
          change("skill:deception", "1"),
          change("intTests", "6"),
        ],
      }),
    ]);
    const deception = prepareTestBase(
      gated,
      defaultSelection(gated, { kind: "skill", identifier: "deception" })!,
    )!;
    // CHA 9 − 20 untrained − 3 untrained + 2 basic + 4 CHA Skills + 1 Deception.
    expect(deception.value).toBe(-7);
    const investigation = prepareTestBase(
      gated,
      defaultSelection(gated, { kind: "skill", identifier: "investigation" })!,
    )!;
    // INT 33 + 6 INT Tests + 20 + 2 basic.
    expect(investigation.value).toBe(61);
  });
});

describe("narrow Skill scopes: a Skill type, a type with a Characteristic, a Skill with a Characteristic", () => {
  // Each scope gates on both conditions, applies once, and the sheet's
  // prepared target, the dialog's base and a switched Characteristic agree.
  const SCOPED_SKILLS = {
    ...SKILLS,
    awareness: skill({
      name: "Awareness",
      type: ["fieldcraft"],
      training: "trained",
      characteristic: "per",
      characteristics: ["per"],
    }),
    command: skill({
      name: "Command",
      type: ["social"],
      training: "trained",
      characteristic: "ldr",
      characteristics: ["ldr", "cha"],
    }),
    tactics: skill({
      name: "Tactics",
      type: ["fieldcraft"],
      training: "trained",
      characteristic: "ldr",
      characteristics: ["ldr"],
    }),
  };
  const scoped = (skills: Record<string, ActorSkillSource> = SCOPED_SKILLS) =>
    actorView(
      [
        race,
        active("scopes", "ability", {
          name: "Scopes",
          changes: [
            change("skillCharacteristic:investigation.per", "7"),
            change("ldrSocialSkills", "11"),
            change("socialSkills", "2"),
          ],
          notes: [
            note("skillCharacteristic:investigation.per", "Only when looking."),
            note("ldrSocialSkills", "Only with authority."),
          ],
        }),
      ],
      skills,
    );
  const testOf = (
    actor: TestActorView,
    identifier: string,
    characteristic?: CharacteristicId,
  ) => {
    const selection = defaultSelection(actor, { kind: "skill", identifier })!;
    return prepareTestBase(actor, characteristic ? { ...selection, characteristic } : selection)!;
  };
  const sheetValue = (actor: TestActorView, identifier: string) =>
    actor.derivation.tests.skills[identifier]!.value;

  it("a PER-only Investigation bonus applies to Investigation with PER, not with INT, and not to another PER Skill", () => {
    const actor = scoped();
    // INT: 33 + 20 + 2 Social (Investigation is Social and Fieldcraft).
    expect(testOf(actor, "investigation").value).toBe(55);
    expect(sheetValue(actor, "investigation")).toBe(55);
    const per = testOf(actor, "investigation", "per");
    // PER: 59 + 20 + 2 Social + 7 Investigation with PER.
    expect(per.value).toBe(88);
    expect(per.notes.map((n) => n.text)).toEqual(["Only when looking."]);
    expect(testOf(actor, "investigation").notes).toEqual([]);
    // Awareness is a PER Skill but not Investigation: PER 59, trained.
    expect(testOf(actor, "awareness").value).toBe(59);
    expect(sheetValue(actor, "awareness")).toBe(59);
  });

  it("a Leadership Social bonus applies once to a Social Skill with LDR, not to a non-Social LDR Skill, and leaves when the Skill switches", () => {
    const actor = scoped();
    // Command with LDR: 50 + 11 LDR Social + 2 Social, the 11 once.
    const command = testOf(actor, "command");
    expect(command.value).toBe(63);
    expect(sheetValue(actor, "command")).toBe(63);
    expect(command.contributions.filter((c) => c.value === 11)).toHaveLength(1);
    expect(command.notes.map((n) => n.text)).toEqual(["Only with authority."]);
    // Tactics uses LDR but isn't Social: 50.
    expect(testOf(actor, "tactics").value).toBe(50);
    expect(testOf(actor, "tactics").notes).toEqual([]);
    // Command with CHA (in the dialog): CHA 9 + 2 Social, no LDR Social.
    const withCharisma = testOf(actor, "command", "cha");
    expect(withCharisma.value).toBe(11);
    expect(withCharisma.notes).toEqual([]);
    // The record switched to CHA: the sheet agrees.
    const switched = scoped({
      ...SCOPED_SKILLS,
      command: { ...SCOPED_SKILLS.command, characteristic: "cha" },
    });
    expect(sheetValue(switched, "command")).toBe(11);
    expect(testOf(switched, "command").value).toBe(11);
  });

  it("diagnoses a pairing with a Skill the Actor lacks or a Characteristic the Skill doesn't allow", () => {
    const derivation = preparePc({
      items: [
        race,
        active("bad", "ability", {
          name: "Bad",
          changes: [
            change("skillCharacteristic:missing.per", "1"),
            change("skillCharacteristic:investigation.agi", "1"),
            change("skillCharacteristic:investigation.per", "1"),
          ],
        }),
      ],
      source: blankPcSource({ skills: SKILLS, educations: EDUCATIONS }),
    });
    const unknown = derivation.diagnostics.filter((d) => d.code === "unknownSkillTarget").map((d) => d.target);
    expect(unknown).toEqual(["skillCharacteristic:missing.per", "skillCharacteristic:investigation.agi"]);
  });
});

describe("selections", () => {
  it("offers only the Skill's resolvable Characteristics and associated Educations", () => {
    const selection = defaultSelection(view, {
      kind: "skill",
      identifier: "investigation",
    })!;
    expect(selectableCharacteristics(view, selection)).toEqual([
      "int",
      "per",
      "cha",
    ]);
    expect(educationChoices(view, selection).map((e) => e.identifier)).toEqual([
      "bartering",
    ]);
    const evasion = defaultSelection(view, {
      kind: "skill",
      identifier: "evasion",
    })!;
    expect(educationChoices(view, evasion)).toEqual([
      { identifier: "aeronautics", name: "Aeronautics", bonus: 10 },
    ]);
  });

  it("offers every Education to direct Intellect, associated ones to other Characteristics, and none applicable elsewhere", () => {
    const intellect = defaultSelection(view, {
      kind: "characteristic",
      id: "int",
    })!;
    expect(educationChoices(view, intellect).map((e) => e.identifier)).toEqual([
      "aeronautics",
      "bartering",
      "computerSecurity",
      "survival",
    ]);
    expect(
      educationChoices(
        view,
        defaultSelection(view, { kind: "characteristic", id: "per" })!,
      ).map((e) => e.identifier),
    ).toEqual(["survival"]);
    expect(
      educationChoices(
        view,
        defaultSelection(view, { kind: "characteristic", id: "str" })!,
      ),
    ).toEqual([]);
  });

  it("starts an Education from its own route, else its first owned Skill, else direct Intellect", () => {
    expect(
      defaultSelection(view, { kind: "education", identifier: "bartering" }),
    ).toMatchObject({
      skill: "investigation",
      characteristic: "int",
      education: "bartering",
    });
    // Survival's own route is PER.
    expect(
      defaultSelection(view, { kind: "education", identifier: "survival" }),
    ).toMatchObject({ skill: null, characteristic: "per" });
    // A stale record selection (a Skill the Actor lost) falls to the first owned Skill in sheet order.
    const stale = actorView(undefined, SKILLS, {
      bartering: { ...EDUCATIONS.bartering, selected: "appeal" },
    });
    expect(
      defaultSelection(stale, { kind: "education", identifier: "bartering" }),
    ).toMatchObject({ skill: "deception" });
    // No owned associated Skill: direct Intellect.
    const lonely = actorView(
      undefined,
      {},
      { bartering: EDUCATIONS.bartering },
    );
    expect(
      defaultSelection(lonely, { kind: "education", identifier: "bartering" }),
    ).toMatchObject({ skill: null, characteristic: "int" });
  });

  it("lists an Education's routes: owned Skills in sheet order, then its Characteristics and direct Intellect", () => {
    expect(educationRoutes(view, "bartering")).toEqual([
      { kind: "skill", identifier: "deception", name: "Deception" },
      { kind: "skill", identifier: "investigation", name: "Investigation" },
      { kind: "characteristic", id: "int" },
    ]);
    expect(educationRoutes(view, "survival")).toEqual([
      { kind: "characteristic", id: "per" },
      { kind: "characteristic", id: "int" },
    ]);
  });

  it("switches route with that route's own Characteristics", () => {
    const entry = { kind: "education", identifier: "bartering" } as const;
    const deception = selectionForRoute(view, entry, {
      kind: "skill",
      identifier: "deception",
      name: "Deception",
    })!;
    expect(deception).toMatchObject({
      skill: "deception",
      characteristic: "cha",
    });
    expect(selectableCharacteristics(view, deception)).toEqual(["cha"]);
    expect(prepareTestBase(view, deception)!.value).toBe(9 - 20 + 5);
  });

  it("rejects stale or invalid parts rather than substituting", () => {
    const selection = defaultSelection(view, {
      kind: "skill",
      identifier: "investigation",
    })!;
    expect(selectionValid(view, selection)).toBe(true);
    expect(selectionValid(view, { ...selection, characteristic: "agi" })).toBe(
      false,
    );
    expect(
      selectionValid(view, { ...selection, education: "aeronautics" }),
    ).toBe(false);
    expect(selectionValid(view, { ...selection, education: "gone" })).toBe(
      false,
    );
    expect(
      prepareTestBase(view, { ...selection, characteristic: "agi" }),
    ).toBeNull();
    const without = actorView(undefined, { evasion: SKILLS.evasion });
    expect(selectionValid(without, selection)).toBe(false);
    expect(
      defaultSelection(without, { kind: "skill", identifier: "investigation" }),
    ).toBeNull();
    expect(
      defaultSelection(without, { kind: "education", identifier: "missing" }),
    ).toBeNull();
    // Inherited properties are no records.
    expect(
      defaultSelection(view, { kind: "skill", identifier: "toString" }),
    ).toBeNull();
  });

  it("can't test a Characteristic without a value", () => {
    const blank = actorView([]);
    expect(
      defaultSelection(blank, { kind: "characteristic", id: "int" }),
    ).toBeNull();
    expect(
      defaultSelection(blank, { kind: "skill", identifier: "investigation" }),
    ).toBeNull();
  });

  it("writes nothing to the records it reads", () => {
    const before = structuredClone({ SKILLS, EDUCATIONS });
    for (const entry of [
      { kind: "skill", identifier: "investigation" },
      { kind: "education", identifier: "bartering" },
      { kind: "characteristic", id: "int" },
    ] as TestEntry[]) {
      prepareTestBase(view, defaultSelection(view, entry)!);
    }
    expect({ SKILLS, EDUCATIONS }).toEqual(before);
  });
});

describe("Mythic", () => {
  it("applies the selected Characteristic's own rating, and none to one without Mythic", () => {
    expect(base({ kind: "skill", identifier: "evasion" })!.mythic).toBe(3);
    expect(
      base({ kind: "skill", identifier: "evasion" }, { characteristic: "wfm" })!
        .mythic,
    ).toBeNull();
    const evasion = base({ kind: "skill", identifier: "evasion" })!;
    const resolved = resolveTest(
      evasion,
      choices({ difficulty: "hard", situational: -15 }),
      labels,
    );
    // 84 − 20 − 15 + min(35, 30).
    expect(resolved.sequence.firstTarget).toBe(79);
    expect(resolved.contributions.slice(-3)).toEqual([
      { label: "hard", value: -20 },
      { label: "Situational Modifier", value: -15 },
      { label: "Mythic agi", value: 30 },
    ]);
    expect(
      resolveTest(
        evasion,
        choices({ difficulty: "hard", applyMythic: false }),
        labels,
      ).sequence.firstTarget,
    ).toBe(64);
    // A Characteristic without Mythic contributes nothing, whatever the box says.
    const wfm = base(
      { kind: "skill", identifier: "evasion" },
      { characteristic: "wfm" },
    )!;
    expect(
      resolveTest(
        wfm,
        choices({ difficulty: "hard", applyMythic: true }),
        labels,
      ).mythic,
    ).toBe(0);
  });
});

describe("nine Evasions", () => {
  it("are 84 down to 4, five successes and four failures, with row 4 a critical 7 DoS and row 9 −80 and 4 DoF", () => {
    const evasion = base({ kind: "skill", identifier: "evasion" })!;
    expect(evasion.value).toBe(84);
    expect(evasion.characteristicModifier).toBe(7);
    const snapshot = testSnapshot(
      resolveTest(evasion, choices({ count: 9, stackingPenalty: -10 }), labels),
      [58, 76, 64, 1, 71, 32, 100, 9, 52],
    );
    expect(snapshot.results.map((r) => r.target)).toEqual([
      84, 74, 64, 54, 44, 34, 24, 14, 4,
    ]);
    expect(snapshot.results.map((r) => r.index)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(
      snapshot.results.filter((r) => r.outcome === "success"),
    ).toHaveLength(5);
    expect(snapshot.results[3]).toMatchObject({
      roll: 1,
      critical: true,
      outcome: "success",
      degrees: 7,
    });
    expect(snapshot.results[8]).toMatchObject({
      stacking: -80,
      outcome: "failure",
      degrees: 4,
    });
    expect(snapshot.step).toBe(-10);
  });
});
