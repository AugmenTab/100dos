import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { reloadGmPage } from "./support/session.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { type Locator, type Page } from "@playwright/test";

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

async function openRecordTab(page: Page, sheetId: string, tabId: string): Promise<Locator> {
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="record"]').click();
  await sheet.locator(`[role="tab"][data-group="record"][data-tab="${tabId}"]`).click();
  return sheet.locator(`.tab[data-group="record"][data-tab="${tabId}"]`);
}

// Records one transaction through the ledger's Add dialog.
async function addTransaction(page: Page, panel: Locator, type: string, description: string, value: string): Promise<void> {
  await panel.locator('[data-action="addLedgerTransaction"]').click();
  const dialog = page.locator(".application.ability-acquisition-dialog").last();
  await dialog.locator('select[name="type"]').selectOption(type);
  await dialog.locator('input[name="description"]').fill(description);
  await dialog.locator('input[name="value"]').fill(value);
  await dialog.locator('[data-action="record"]').click();
  await expect(dialog).toHaveCount(0);
}

test("XP, wealth, Wounds, Fatigue and Luck agree on every page, before and after a reload, and a changed maximum moves no current value", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, 40]));
    const change = (id: string, target: string, formula: string) => ({ id, enabled: true, target, mode: "add", formula, source: { id: "", name: "" } });
    await actor.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: {} } },
      { name: "Hardy", type: "trait", system: { active: false, changes: { conditional: [], computed: [change("c000000000000001", "wounds", "-20"), change("c000000000000002", "fatigue", "3"), change("c000000000000003", "luck", "2")] } } },
      { name: "Rifle", type: "gear", system: { price: { base: 300 } } },
    ]);
    const xp = (type: string, value: number) => ({ type, value, description: type });
    // Earned, Spent and Available are each in another Tier.
    await actor.update({
      "system.xp.ledger": [xp("reward", 1000), xp("reward", 1), xp("purchase", 700), xp("refund", 100)],
      "system.finances.ledger": [{ type: "income", value: 500, description: "Pay" }, { type: "purchase", value: 700, description: "Rifle" }],
      "system.wounds": { value: 48, temp: 5, upgrades: 1 },
      "system.fatigue.value": 2,
      "system.luck": { value: 9, purchased: 2, burnt: 1 },
    });
  }, actorId);

  const agree = async (max: { wounds: string; fatigue: string; luck: string }) => {
    const sheetId = await openPcSheet(page, actorId);
    const sheet = page.locator(`#${sheetId}`);
    const tab = (name: string) => sheet.locator(`[role="tab"][data-group="primary"][data-tab="${name}"]`).click();
    // Cells of a table of figures: a label, then a field or a figure.
    const figures = (scope: string, name: string) =>
      sheet.locator(`[data-tab="${scope}"][data-group="primary"]`).getByRole("group", { name, exact: true }).locator(":scope > div > div").evaluateAll((cells) =>
        cells.map((cell) => cell.querySelector("input")?.value ?? cell.lastElementChild!.textContent!.trim()));
    await tab("dashboard");
    await expect(sheet.locator(".pc-dashboard-name-xp")).toContainText("1,001");
    for (const surface of ["dashboard", "medical"]) {
      await tab(surface);
      await expect.poll(() => figures(surface, "Wounds")).toEqual(["48", max.wounds, "5"]);
      expect(await figures(surface, "Fatigue")).toEqual(["2", max.fatigue, "-10"]);
      if (surface === "dashboard") expect(await figures(surface, "Luck")).toEqual(["9", max.luck]);
    }
    const cells = async (name: "xp" | "finances") => (await openRecordTab(page, sheetId, name)).locator(".simple-stat-table > div > div > :last-child").allTextContents();
    expect((await cells("xp")).map((text) => text.trim())).toEqual(["1,001", "600", "401", "1"]);
    // Wealth is the ledger's; what is carried is worth its own Price.
    expect((await cells("finances")).map((text) => text.trim())).toEqual(["500", "700", "-200"]);
    expect(await page.evaluate((actorId) => (game.actors.get(actorId)!.system.finances as { carried: number }).carried, actorId)).toBe(300);
  };

  // TOU 40: 40 + 8 + one upgrade; 2 × 4; 6 + 2 bought − 1 burnt. Luck above
  // its maximum is a permitted adjustment.
  await agree({ wounds: "58", fatigue: "8", luck: "7" });
  await page.evaluate(async (actorId) => { await game.actors.get(actorId)!.items.getName("Hardy")!.update({ "system.active": true }); }, actorId);
  await agree({ wounds: "38", fatigue: "11", luck: "9" });
  await reloadGmPage(page);
  await agree({ wounds: "38", fatigue: "11", luck: "9" });
});

test.describe("XP ledger page", () => {
  test("summary and Tier derive from ledger rows recorded in the sheet; stale stored summaries are ignored and never persisted", async ({
    foundryPage: page,
    fixtureLane,
  }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    // Summary fields written directly are not part of the schema: they are
    // pruned, and the derived values stand.
    await updateActor(page, actorId, { "system.xp.earned": 9999, "system.xp.tier": 5 });
    expect(await page.evaluate((actorId) => game.actors.get(actorId)?.system.xp, actorId)).toEqual({ ledger: [], earned: 0, spent: 0, available: 0, tier: 0 });

    const sheetId = await openPcSheet(page, actorId);
    const panel = await openRecordTab(page, sheetId, "xp");
    const summaryCells = panel.locator(".simple-stat-table > div > div");

    // An amount that isn't a positive whole number is refused in place.
    await panel.locator('[data-action="addLedgerTransaction"]').click();
    const dialog = page.locator(".application.ability-acquisition-dialog").last();
    await dialog.locator('input[name="value"]').fill("-5");
    await dialog.locator('[data-action="record"]').click();
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-action="cancelDialog"]').click();
    await expect(dialog).toHaveCount(0);

    await addTransaction(page, panel, "reward", "Completed Investigation", "1200");
    await addTransaction(page, panel, "purchase", "Training", "700");
    await addTransaction(page, panel, "refund", "Changed mind", "100");
    await expect(summaryCells.nth(0)).toContainText("1,200");
    await expect(summaryCells.nth(1)).toContainText("600");
    await expect(summaryCells.nth(2)).toContainText("600");
    // Of the 600 spent, not the 1,200 earned.
    await expect(summaryCells.nth(3)).toHaveText(/^\s*Tier\s*1\s*$/);
    await expect(summaryCells.locator("input")).toHaveCount(0);

    const row = panel.locator("tbody tr").first();
    await expect(row).toContainText("Reward");
    await expect(row).toContainText("Completed Investigation");
    await expect(row.locator("td.dense-table-value")).toHaveText("1,200");
    await expect(row).toContainText("Gamemaster");

    // The Dashboard shows the same derived Tier and Experience.
    await page.locator(`#${sheetId} [role="tab"][data-group="primary"][data-tab="dashboard"]`).click();
    const identity = page.locator(`#${sheetId} .pc-dashboard-name-xp`);
    await expect(identity).toContainText(/Tier\s*1\b/);
    await expect(identity).toContainText("1,200");

    // Only the ledger is stored.
    const stored = await page.evaluate((actorId) => game.actors.get(actorId)!.toObject().system["xp"], actorId);
    expect(Object.keys(stored as object)).toEqual(["ledger"]);

    // Newest first, then Delete on the top row: the newest transaction,
    // last in stored order (the first row by index there is another one),
    // and the totals follow.
    await page.locator(`#${sheetId} [role="tab"][data-group="primary"][data-tab="record"]`).click();
    const descriptions = () => panel.locator("tbody tr td.dense-table-flexible").allTextContents();
    expect(await descriptions()).toEqual(["Completed Investigation", "Training", "Changed mind"]);
    await panel.locator('[data-action="toggleLedgerOrder"]').click();
    await expect.poll(descriptions).toEqual(["Changed mind", "Training", "Completed Investigation"]);
    await panel.getByRole("button", { name: "Delete transaction: Changed mind" }).click();
    await expect.poll(descriptions).toEqual(["Training", "Completed Investigation"]);
    await expect(summaryCells.nth(1)).toContainText("700");
    await expect(summaryCells.nth(2)).toContainText("500");
    const remaining = await page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system["xp"] as { ledger: { description: string }[] }).ledger.map((e) => e.description), actorId);
    expect(remaining).toEqual(["Completed Investigation", "Training"]);

    // Persisted: a reopened sheet (the same sheet instance, so still newest
    // first until toggled) shows the stored rows.
    await page.evaluate((sheetId) => foundry.applications.instances.get(sheetId)?.close(), sheetId);
    const reopened = await openRecordTab(page, await openPcSheet(page, actorId), "xp");
    const reopenedRows = () => reopened.locator("tbody tr td.dense-table-flexible").allTextContents();
    await expect.poll(reopenedRows).toEqual(["Training", "Completed Investigation"]);
    await reopened.locator('[data-action="toggleLedgerOrder"]').click();
    await expect.poll(reopenedRows).toEqual(["Completed Investigation", "Training"]);
    await expect(reopened.locator(".simple-stat-table > div > div").nth(2)).toContainText("500");
  });

  test("an unresolved recorder falls back to a neutral label", async ({ foundryPage: page, fixtureLane }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    await updateActor(page, actorId, {
      "system.xp.ledger": [{ type: "reward", description: "Old row", value: 100, recordedBy: null, worldTime: 123, realTime: Date.now() }],
    });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openRecordTab(page, sheetId, "xp");
    const row = panel.locator("tbody tr").first();
    await expect(row).toContainText("123");
    await expect(row).toContainText("Unknown");
  });
});

test.describe("Finances ledger page", () => {
  test("summary derives from ledger rows recorded in the sheet, unclamped; only the ledger is stored", async ({ foundryPage: page, fixtureLane }) => {
    const { actorId } = await resetFixtures(page, fixtureLane);
    expect(await page.evaluate((actorId) => game.actors.get(actorId)?.system.finances, actorId)).toEqual({ ledger: [], received: 0, spent: 0, available: 0, carried: 0 });
    const sheetId = await openPcSheet(page, actorId);
    const panel = await openRecordTab(page, sheetId, "finances");
    await addTransaction(page, panel, "income", "Mission Payment", "1000");
    await addTransaction(page, panel, "purchase", "Rifle", "1250");

    const summaryCells = panel.locator(".simple-stat-table > div > div");
    await expect(summaryCells).toHaveCount(3);
    await expect(summaryCells.nth(0)).toContainText("1,000");
    await expect(summaryCells.nth(1)).toContainText("1,250");
    await expect(summaryCells.nth(2)).toContainText("-250");

    const row = panel.locator("tbody tr").first();
    await expect(row).toContainText("Income");
    await expect(row).toContainText("Mission Payment");
    const stored = await page.evaluate((actorId) => game.actors.get(actorId)!.toObject().system["finances"], actorId);
    expect(Object.keys(stored as object)).toEqual(["ledger"]);
    expect((stored as { ledger: { id: string }[] }).ledger.every((entry) => entry.id.length === 16)).toBe(true);

    // Deleting the purchase restores the balance.
    await panel.getByRole("button", { name: "Delete transaction: Rifle" }).click();
    await expect(panel.locator("tbody tr")).toHaveCount(1);
    await expect(summaryCells.nth(1)).toContainText("0");
    await expect(summaryCells.nth(2)).toContainText("1,000");
  });
});
