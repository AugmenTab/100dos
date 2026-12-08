import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet, resizePcSheet } from "./support/pc-sheet.js";
import { type Locator, type Page } from "@playwright/test";

// Representative populated Skill — advanced/fieldcraft, Trained +10, a
// two-Characteristic allow-list with the second entry selected (so tests
// can't pass merely by coincidentally picking the first option).
const PILOT_GROUND = {
  name: "Pilot (Ground)",
  difficulty: "advanced",
  type: ["fieldcraft"],
  training: "plus10",
  characteristic: "int",
  characteristics: ["agi", "int"],
  pinned: true,
  description: "<p>Operating wheeled and tracked ground vehicles.</p>",
};

// A Race with AGI 45 and INT 30, so the selected Characteristic shows in
// the Test target.
async function addRace(page: Page, actorId: string): Promise<void> {
  await page.evaluate(async (actorId) => {
    const ids = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];
    await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: Object.fromEntries(ids.map((id) => [id, id === "agi" ? 45 : 30])), baseSize: "normal", bodyLocations: {} } },
    ]);
  }, actorId);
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

async function getSkill(page: Page, actorId: string, identifier: string): Promise<Record<string, unknown> | undefined> {
  return page.evaluate(
    ({ actorId, identifier }) =>
      (game.actors.get(actorId) as unknown as { system: { skills: Record<string, Record<string, unknown>> } })
        ?.system.skills[identifier],
    { actorId, identifier },
  );
}

async function openSkillsTab(page: Page, sheetId: string): Promise<Locator> {
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="skills"]').click();
  return sheet.locator('.tab[data-group="primary"][data-tab="skills"]');
}

// The Skills page panel also contains the Educations table — scope to the
// Skills table specifically (the first <table> in the panel) so its
// header/row/empty-state counts aren't conflated with the Educations
// section below it.
function skillsTable(panel: Locator): Locator {
  return panel.locator("table").first();
}

test.describe("Skills page", () => {
  test("a new PC has an empty ActorSkills record", async ({ foundryPage: page, fixtureLane }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    const skills = await page.evaluate((actorId) => game.actors.get(actorId)?.system.skills, actorId);
    expect(skills).toEqual({});
  });

  test("the Characteristic selector offers only that Skill's own allowed Characteristics, in order, with the stored value selected", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await addRace(page, actorId);
    await updateActor(page, actorId, { "system.skills.pilotGround": PILOT_GROUND });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);
    const row = skillsTable(panel).locator("tbody tr").filter({ hasText: "Pilot (Ground)" });
    const target = row.locator("button.simple-button");
    // INT 30 + 10.
    await expect(target).toHaveText("40");

    const characteristicSelect = row.locator('select[name="system.skills.pilotGround.characteristic"]');
    const optionLabels = await characteristicSelect.locator("option").allTextContents();
    expect(optionLabels).toEqual(["AGI", "INT"]);
    await expect(characteristicSelect).toHaveValue("int");

    await characteristicSelect.selectOption("agi");
    await expect
      .poll(async () => (await getSkill(page, actorId, "pilotGround"))?.characteristic)
      .toBe("agi");
    // AGI 45 + 10; the target is prepared, never stored.
    await expect(target).toHaveText("55");
    const stored = await page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system as { skills: Record<string, object> }).skills["pilotGround"], actorId);
    expect(stored).not.toHaveProperty("value");
    expect(stored).not.toHaveProperty("contributions");
  });

  test("the Training selector offers the four fixed options with the stored value selected, and updates only training once the XP prompt is skipped", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await updateActor(page, actorId, { "system.skills.pilotGround": PILOT_GROUND });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);
    const row = skillsTable(panel).locator("tbody tr").filter({ hasText: "Pilot (Ground)" });

    const trainingSelect = row.locator('select[name="system.skills.pilotGround.training"]');
    const optionLabels = await trainingSelect.locator("option").allTextContents();
    expect(optionLabels).toEqual(["None", "Trained", "+10", "+20"]);
    await expect(trainingSelect).toHaveValue("plus10");

    // A training change asks whether to record its XP (see
    // _onSkillTrainingChange); skipping applies the training alone.
    await trainingSelect.selectOption("plus20");
    const prompt = page.locator(".ability-acquisition-dialog");
    await prompt.locator('button[data-action="skip"]').click();
    await expect(prompt).toHaveCount(0);
    await expect
      .poll(async () => (await getSkill(page, actorId, "pilotGround"))?.training)
      .toBe("plus20");

    const skill = await getSkill(page, actorId, "pilotGround");
    expect(skill?.characteristic).toBe("int");
    const ledger = await page.evaluate(
      (actorId) => (game.actors.get(actorId)?.system as { xp: { ledger: unknown[] } } | undefined)?.xp.ledger,
      actorId,
    );
    expect(ledger).toEqual([]);
  });

  test("the pin control reflects and toggles the persisted pinned state", async ({ foundryPage: page, fixtureLane }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await updateActor(page, actorId, {
      "system.skills.pilotGround": PILOT_GROUND,
      "system.skills.persuasion": { ...PILOT_GROUND, name: "Persuasion", pinned: false },
    });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);

    const pinnedControl = skillsTable(panel).locator('.dense-table-pin[data-identifier="pilotGround"]');
    await expect(pinnedControl).toHaveAttribute("aria-pressed", "true");
    await expect(pinnedControl).toHaveAttribute("aria-label", "Unpin Pilot (Ground)");
    await expect(pinnedControl.locator("i.fa-thumbtack")).toHaveCount(1);

    const unpinnedControl = skillsTable(panel).locator('.dense-table-pin[data-identifier="persuasion"]');
    await expect(unpinnedControl).toHaveAttribute("aria-pressed", "false");
    await expect(unpinnedControl).toHaveAttribute("aria-label", "Pin Persuasion");
    await expect(unpinnedControl.locator("i.fa-thumbtack-slash")).toHaveCount(1);

    await unpinnedControl.click();
    await expect
      .poll(async () => (await getSkill(page, actorId, "persuasion"))?.pinned)
      .toBe(true);
  });

  test("Edit and description controls carry the Skill's stable identifier and an accessible name; the value control shows the derived Test target, explained, following Traits and Fatigue", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await addRace(page, actorId);
    await page.evaluate(async (actorId) => {
      await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [
        {
          name: "Pilot Specialty",
          type: "trait",
          system: { active: true, changes: { computed: [{ id: "pilot", enabled: true, target: "skill:pilotGround", mode: "add", formula: "5", source: { id: "", name: "" } }], conditional: [] } },
        },
      ]);
    }, actorId);
    await updateActor(page, actorId, { "system.skills.pilotGround": PILOT_GROUND, "system.fatigue.value": 1 });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);
    const row = skillsTable(panel).locator("tbody tr").filter({ hasText: "Pilot (Ground)" });

    const editControl = row.locator("button").filter({ has: page.locator("i.fa-pen-to-square") });
    await expect(editControl).toHaveAttribute("data-identifier", "pilotGround");
    await expect(editControl).toHaveAttribute("aria-label", "Edit Skill: Pilot (Ground)");

    const descriptionControl = row.locator("button").filter({ has: page.locator("i.fa-book-open") });
    await expect(descriptionControl).toHaveAttribute("data-identifier", "pilotGround");
    await expect(descriptionControl).toHaveAttribute("aria-label", "View Skill Description: Pilot (Ground)");

    // INT 30 − 5 Fatigue + 10 training + 5 from the Trait.
    const rollButton = row.locator("button.simple-button");
    await expect(rollButton).toHaveText("40");
    await expect(rollButton).toHaveAttribute("aria-label", "Roll Pilot (Ground)");

    const tooltip = page.locator("#tooltip");
    await expect(tooltip).not.toHaveClass(/active/);
    await rollButton.hover();
    await expect(tooltip).toHaveClass(/active/, { timeout: 3000 });
    const labels = await tooltip.locator(".dos100-tooltip-row-label").allTextContents();
    const values = await tooltip.locator(".dos100-tooltip-row-value").allTextContents();
    expect(labels).toEqual(["Intellect", "Fatigue", "+10", "Pilot Specialty"]);
    expect(values.map(Number)).toEqual([30, -5, 10, 5]);

    // Deactivating the Trait, then resting, update the target on the open
    // sheet each time.
    await page.evaluate(async (actorId) => {
      await game.actors.get(actorId)!.items.getName("Pilot Specialty")!.update({ "system.active": false });
    }, actorId);
    await expect(rollButton).toHaveText("35");
    await updateActor(page, actorId, { "system.fatigue.value": 0 });
    await expect(rollButton).toHaveText("40");
  });

  test("the record key is a Skill's stable identity and is never duplicated inside the persisted Skill object", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await updateActor(page, actorId, { "system.skills.pilotGround": PILOT_GROUND });

    const skill = await getSkill(page, actorId, "pilotGround");
    expect(skill?.identifier).toBeUndefined();

    const sheetId = await openPcSheet(page, actorId);
    const panel = await openSkillsTab(page, sheetId);
    await expect(skillsTable(panel).locator('.dense-table-pin[data-identifier="pilotGround"]')).toHaveCount(1);
  });

});
