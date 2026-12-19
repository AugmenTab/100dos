import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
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
    await addTransaction(page, panel, "purchase", "Training", "300");
    await addTransaction(page, panel, "refund", "Changed mind", "100");
    await expect(summaryCells.nth(0)).toContainText("1,200");
    await expect(summaryCells.nth(1)).toContainText("200");
    await expect(summaryCells.nth(2)).toContainText("1,000");
    await expect(summaryCells.nth(3)).toContainText("2");
    await expect(summaryCells.locator("input")).toHaveCount(0);

    const row = panel.locator("tbody tr").first();
    await expect(row).toContainText("Reward");
    await expect(row).toContainText("Completed Investigation");
    await expect(row.locator("td.dense-table-value")).toHaveText("1,200");
    await expect(row).toContainText("Gamemaster");

    // The Dashboard shows the same derived Tier and Experience.
    await page.locator(`#${sheetId} [role="tab"][data-group="primary"][data-tab="dashboard"]`).click();
    const identity = page.locator(`#${sheetId} .pc-dashboard-name-xp`);
    await expect(identity).toContainText("2");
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
    await expect(summaryCells.nth(1)).toContainText("300");
    await expect(summaryCells.nth(2)).toContainText("900");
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
    await expect(reopened.locator(".simple-stat-table > div > div").nth(2)).toContainText("900");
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
