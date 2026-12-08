import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet, resizePcSheet } from "./support/pc-sheet.js";
import { type Locator, type Page } from "@playwright/test";

// Representative populated Education. Its target options are its own
// stored definition: Characteristic IDs plus Skills snapshotted as
// {identifier, name} when it was created (see education.ts), so a Skill's
// label never depends on the Actor having that Skill.
const ENGINEERING = {
  name: "Engineering",
  difficulty: "advanced",
  training: "plus10",
  selected: "int",
  characteristics: ["int", "per"],
  skills: [{ identifier: "pilotGround", name: "Pilot (Ground)" }],
  cost: { plus5: 50, plus10: 75 },
  pinned: true,
  description: "<p>Designing and building mechanical and structural systems.</p>",
};

const PILOT_GROUND_SKILL = {
  name: "Pilot (Ground)",
  difficulty: "advanced",
  type: ["fieldcraft"],
  training: "plus10",
  characteristic: "agi",
  characteristics: ["agi", "int"],
  pinned: false,
  description: "<p></p>",
};

// A Race whose Intellect is `int`, every other Characteristic 30.
async function addRace(page: Page, actorId: string, int: number): Promise<void> {
  await page.evaluate(
    async ({ actorId, int }) => {
      const ids = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];
      await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [
        { name: "Human", type: "race", system: { active: true, baseCharacteristics: Object.fromEntries(ids.map((id) => [id, id === "int" ? int : 30])), baseSize: "normal", bodyLocations: {} } },
      ]);
    },
    { actorId, int },
  );
}

async function updateActor(page: Page, actorId: string, data: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    async ({ actorId, data }) => {
      const actor = game.actors.get(actorId);
      if (!actor) throw new Error(`Fixture actor ${actorId} not found.`);
      await actor.update(data);
    },
    { actorId, data },
  );
}

async function getEducation(page: Page, actorId: string, identifier: string): Promise<Record<string, unknown> | undefined> {
  return page.evaluate(
    ({ actorId, identifier }) =>
      (game.actors.get(actorId) as unknown as { system: { educations: Record<string, Record<string, unknown>> } })
        ?.system.educations[identifier],
    { actorId, identifier },
  );
}

async function openSkillsTab(page: Page, sheetId: string): Promise<Locator> {
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="skills"]').click();
  return sheet.locator('.tab[data-group="primary"][data-tab="skills"]');
}

// The Skills table (see pc-sheet-skills.spec.ts) precedes the Educations
// section in the same panel — scope to the Educations <table> specifically
// (the second <table> in the panel) so counts aren't conflated with Skills.
function educationsTable(panel: Locator): Locator {
  return panel.locator("table").nth(1);
}

test.describe("Educations section", () => {
  test("a new PC holds no Educations, and without Intellect its limit is unavailable", async ({ foundryPage: page, fixtureLane }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    const system = await page.evaluate(
      (actorId) => {
        const actor = game.actors.get(actorId);
        return { education: actor?.system.education, educations: actor?.system.educations };
      },
      actorId,
    );
    expect(system.education).toEqual({ value: 0, max: null, contributions: [] });
    expect(system.educations).toEqual({});
  });

  test("the Educations heading shows Educations held against a limit of 2 × Intellect modifier plus Education Limit Changes, explained on hover", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await page.evaluate(async (actorId) => {
      const actor = game.actors.get(actorId)!;
      const ids = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];
      await actor.createEmbeddedDocuments("Item", [
        { name: "Human", type: "race", system: { active: true, baseCharacteristics: Object.fromEntries(ids.map((id) => [id, id === "int" ? 47 : 30])), baseSize: "normal", bodyLocations: {} } },
        {
          name: "Acumen",
          type: "ability",
          system: { active: true, changes: { computed: [{ id: "acumen", enabled: true, target: "educationLimit", mode: "add", formula: "1", source: { id: "", name: "" } }], conditional: [] } },
        },
      ]);
    }, actorId);
    // Educations held are counted from the purchased records.
    await updateActor(page, actorId, { "system.educations": { a: ENGINEERING, b: ENGINEERING, c: ENGINEERING } });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);

    const heading = panel.locator(".pc-section-heading-value");
    await expect(heading).toContainText("3");
    const maxValue = heading.locator('[aria-label="Max Educations"]');
    await expect(maxValue).toHaveText("9");

    const tooltip = page.locator("#tooltip");
    await expect(tooltip).not.toHaveClass(/active/);
    await maxValue.hover();
    await expect(tooltip).toHaveClass(/active/, { timeout: 3000 });
    expect(await tooltip.locator(".dos100-tooltip-row-label").allTextContents()).toEqual(["2 × Intellect modifier", "Acumen"]);
    expect((await tooltip.locator(".dos100-tooltip-row-value").allTextContents()).map(Number)).toEqual([8, 1]);
  });

  test("the Characteristic/Skill selector offers only that Education's own options, labelling a Characteristic by its abbreviation and a Skill by its stored name, with the stored value selected", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await updateActor(page, actorId, {
      "system.skills.pilotGround": PILOT_GROUND_SKILL,
      "system.educations.engineering": ENGINEERING,
    });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);
    const row = educationsTable(panel).locator("tbody tr").filter({ hasText: "Engineering" });

    const targetSelect = row.locator('select[name="system.educations.engineering.selected"]');
    const optionLabels = await targetSelect.locator("option").allTextContents();
    expect(optionLabels).toEqual(["INT", "PER", "Pilot (Ground)"]);
    await expect(targetSelect).toHaveValue("int");

    await targetSelect.selectOption("pilotGround");
    await expect
      .poll(async () => (await getEducation(page, actorId, "engineering"))?.selected)
      .toBe("pilotGround");

    // The selection is authored; the Test target is not stored.
    const stored = await page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system as { educations: Record<string, object> }).educations["engineering"], actorId);
    expect(stored).not.toHaveProperty("value");
    expect(stored).not.toHaveProperty("contributions");
  });

  test("a Skill option the Actor doesn't have still shows the Education's stored Skill name, not its raw identifier, and is neither hidden nor mutated", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await updateActor(page, actorId, {
      "system.educations.militaryHistory": {
        ...ENGINEERING,
        name: "Military History",
        selected: "survival",
        characteristics: ["int"],
        skills: [{ identifier: "survival", name: "Survival" }],
      },
    });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);
    const row = educationsTable(panel).locator("tbody tr").filter({ hasText: "Military History" });

    const targetSelect = row.locator('select[name="system.educations.militaryHistory.selected"]');
    const optionLabels = await targetSelect.locator("option").allTextContents();
    expect(optionLabels).toEqual(["INT", "Survival"]);
    await expect(targetSelect).toHaveValue("survival");

    const education = await getEducation(page, actorId, "militaryHistory");
    expect(education?.characteristics).toEqual(["int"]);
    expect(education?.skills).toEqual([{ identifier: "survival", name: "Survival" }]);
  });

  test("the value control shows the derived Test target via a simple button with the Contributions tooltip, and follows the selection", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await addRace(page, actorId, 25);
    await updateActor(page, actorId, { "system.educations.engineering": ENGINEERING });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);
    const row = educationsTable(panel).locator("tbody tr").filter({ hasText: "Engineering" });

    // Intellect 25, +10 training.
    const rollButton = row.locator("button.simple-button");
    await expect(rollButton).toHaveText("35");
    await expect(rollButton).toHaveAttribute("aria-label", "Roll Engineering");

    const tooltip = page.locator("#tooltip");
    await expect(tooltip).not.toHaveClass(/active/);
    await rollButton.hover();
    await expect(tooltip).toHaveClass(/active/, { timeout: 3000 });
    const labels = await tooltip.locator(".dos100-tooltip-row-label").allTextContents();
    const values = await tooltip.locator(".dos100-tooltip-row-value").allTextContents();
    expect(labels).toEqual(["Intellect", "+10"]);
    expect(values.map(Number)).toEqual([25, 10]);

    // Selecting a Skill the Actor lacks leaves the target unresolved.
    await row.locator('select[name="system.educations.engineering.selected"]').selectOption("pilotGround");
    await expect(rollButton).toHaveText("—");
  });

  test("the record key is an Education's stable identity and is never duplicated inside the persisted Education object", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await updateActor(page, actorId, { "system.educations.engineering": ENGINEERING });

    const education = await getEducation(page, actorId, "engineering");
    expect(education?.identifier).toBeUndefined();

    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);
    await expect(educationsTable(panel).locator('[data-identifier="engineering"]').first()).toBeVisible();
  });

});
