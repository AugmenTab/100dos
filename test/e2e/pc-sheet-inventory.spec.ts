import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet, rerenderPcSheet, resizePcSheet } from "./support/pc-sheet.js";
import { type Page } from "@playwright/test";

// A Race with STR 40 and TOU 40 gives Carry Weight 40, so the thresholds
// are base 40/80/120, swim 20/30/36/40 and fly 20/30, all derived. One
// 45 kg load feels like 38 kg: 95% through the base track's first band,
// half-way through the swim track's last, and past both flight bands.
const SWIM_OR_FLY = { half: { formula: "" }, full: { formula: "" }, charge: { formula: "" }, run: { formula: "" }, sprint: null };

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

function bandFills(sheet: ReturnType<Page["locator"]>) {
  return sheet.locator(".pc-encumbrance-bar-fill");
}

test("switching movement mode changes the active bar track — 3 base / 4 swim / 2 fly — with exact fill percentages", async ({
  foundryPage: page,
  fixtureLane,
}) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  await page.evaluate(async (actorId) => {
    const ids = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];
    await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: Object.fromEntries(ids.map((id) => [id, 40])), baseSize: "normal", bodyLocations: {} } },
      { name: "Load", type: "gear", system: { weight: { actual: { base: 45 }, felt: { base: 38 } } } },
    ]);
  }, actorId);
  await updateActor(page, actorId, { "system.movement.mode": "land" });
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();

  const fills = bandFills(sheet);
  await expect(fills).toHaveCount(3);
  expect(await fills.evaluateAll((els) => els.map((el) => el.getAttribute("style")))).toEqual(["width: 95%", "width: 0%", "width: 0%"]);
  await expect(sheet.locator(".pc-encumbrance-bar-label").first()).toContainText("Normal (40 kgs)");

  const storedMode = () => page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system["movement"] as { mode: string }).mode, actorId);
  const selector = sheet.getByRole("combobox", { name: "Movement mode" });
  const openTab = (tab: string) => sheet.locator(`[role="tab"][data-group="primary"][data-tab="${tab}"]`).click();

  // The mode is where the Actor is now: one it doesn't have is never
  // stored, however it's written.
  await updateActor(page, actorId, { "system.movement.mode": "swim" });
  expect(await storedMode()).toBe("land");
  await rerenderPcSheet(page, actorId);
  await openTab("inventory");
  await expect(bandFills(sheet)).toHaveCount(3);

  // Gaining the capabilities offers them; choosing swim on the Dashboard
  // stores it, and the Inventory follows.
  await updateActor(page, actorId, { "system.movement.swim": SWIM_OR_FLY, "system.movement.fly": SWIM_OR_FLY });
  await openTab("dashboard");
  await expect(selector).toHaveValue("land");
  await selector.selectOption("swim");
  await expect.poll(storedMode).toBe("swim");
  await openTab("inventory");
  const swimFills = bandFills(sheet);
  await expect(swimFills).toHaveCount(4);
  const swimStyles = await swimFills.evaluateAll((els) => els.map((el) => el.getAttribute("style")));
  expect(swimStyles).toEqual(["width: 100%", "width: 100%", "width: 100%", "width: 50%"]);
  const swimLabels = await sheet.locator(".pc-encumbrance-bar-label").allTextContents();
  expect(swimLabels.map((l) => l.trim())).toEqual([
    "Normal (20 kgs)",
    "Encumbered (30 kgs)",
    "Heavy (36 kgs)",
    "Maximum Load (40 kgs)",
  ]);

  await updateActor(page, actorId, { "system.movement.mode": "fly" });
  await rerenderPcSheet(page, actorId);
  await openTab("inventory");
  const flyFills = bandFills(sheet);
  await expect(flyFills).toHaveCount(2);
  const flyStyles = await flyFills.evaluateAll((els) => els.map((el) => el.getAttribute("style")));
  expect(flyStyles).toEqual(["width: 100%", "width: 100%"]);

  // Losing flight while flying returns the Actor to land, in the same
  // write: the selector, the Movement table and the load track agree.
  await updateActor(page, actorId, { "system.movement.fly": null });
  expect(await storedMode()).toBe("land");
  await expect(bandFills(sheet)).toHaveCount(3);
  await openTab("dashboard");
  await expect(selector).toHaveValue("land");
  await expect(selector.locator("option")).toHaveText(["Land", "Swim"]);
  await expect(sheet.getByRole("region", { name: "Movement" })).toContainText("Jump / Leap");

  // Regaining it doesn't put the Actor back in the air.
  await updateActor(page, actorId, { "system.movement.fly": SWIM_OR_FLY });
  expect(await storedMode()).toBe("land");
  await expect(selector).toHaveValue("land");
  await openTab("inventory");
  await expect(bandFills(sheet)).toHaveCount(3);
});

test("the Armor table's Add control creates a blank Armor, opens its sheet, and its Carried toggle persists", async ({
  foundryPage: page,
  fixtureLane,
}) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();

  const armorSection = sheet.getByRole("region", { name: "Armor", exact: true });
  await armorSection.locator('thead [data-action="createOwnedItem"]').click();
  const armorSheet = page.locator(".application.sheet.item.armor").filter({ hasText: "New Armor" });
  await expect(armorSheet).toBeVisible();
  const armorId = await page.evaluate((actorId) => game.actors.get(actorId)!.items.find((i) => i.type === "armor")!.id, actorId);
  await armorSheet.locator('[data-action="close"]').click();

  const row = armorSection.locator(`[data-item-row="${armorId}"]`);
  await expect(row).toContainText("New Armor");
  const carriedToggle = row.locator('[data-action="toggleItemCarried"]');
  await expect(carriedToggle).toHaveAttribute("aria-pressed", "true");
  await carriedToggle.click();
  await expect(carriedToggle).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(async () =>
      page.evaluate(
        ({ actorId, itemId }) => (game.actors.get(actorId)?.items.get(itemId)?.system as { carried?: boolean } | undefined)?.carried,
        { actorId, itemId: armorId },
      ),
    )
    .toBe(false);
});
