import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet, rerenderPcSheet, resizePcSheet } from "./support/pc-sheet.js";
import { type Page } from "@playwright/test";

// carried (45) < felt (38)? No — felt (38) is lower than carried (45),
// representing equipped Armor's Felt Weight discount. Each track's own
// thresholds are chosen relative to this one shared felt to land at
// specific, exactly-checkable band states (see .local/seed-test-pc.js,
// which this mirrors): base fully exceeds every threshold (all 3 bands
// 100%), fly lands partway through its first band only, swim lands at an
// exact 72% through the third of its 4 bands.
const ENCUMBRANCE = {
  thresholds: {
    base: {
      carry: { value: 20, contributions: [] },
      encumbered: { value: 28, contributions: [] },
      heavy: { value: 35, contributions: [] },
      lift: { value: 35, contributions: [{ label: "Base", value: 35 }] },
      push: { value: 60, contributions: [] },
    },
    swim: {
      carry: { value: 10, contributions: [] },
      encumbered: { value: 20, contributions: [] },
      heavy: { value: 45, contributions: [] },
      maximum: { value: 70, contributions: [] },
    },
    fly: {
      carry: { value: 80, contributions: [] },
      encumbered: { value: 120, contributions: [] },
    },
  },
};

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
  // Felt Weight is derived from what the Actor carries: one 45 kg load
  // that feels like 38.
  await page.evaluate(async (actorId) => {
    await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [
      { name: "Load", type: "gear", system: { weight: { actual: { base: 45 }, felt: { base: 38 } } } },
    ]);
  }, actorId);
  await updateActor(page, actorId, { "system.encumbrance.thresholds": ENCUMBRANCE.thresholds, "system.movement.mode": "land" });
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();

  const fills = bandFills(sheet);
  await expect(fills).toHaveCount(3);
  for (const style of await fills.evaluateAll((els) => els.map((el) => el.getAttribute("style")))) {
    expect(style).toContain("width: 100%");
  }
  await expect(sheet.locator(".pc-encumbrance-bar-label").first()).toContainText("Normal (20 kgs)");

  await updateActor(page, actorId, { "system.movement.mode": "swim" });
  await rerenderPcSheet(page, actorId);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  const swimFills = bandFills(sheet);
  await expect(swimFills).toHaveCount(4);
  const swimStyles = await swimFills.evaluateAll((els) => els.map((el) => el.getAttribute("style")));
  expect(swimStyles).toEqual(["width: 100%", "width: 100%", "width: 72%", "width: 0%"]);
  const swimLabels = await sheet.locator(".pc-encumbrance-bar-label").allTextContents();
  expect(swimLabels.map((l) => l.trim())).toEqual([
    "Normal (10 kgs)",
    "Encumbered (20 kgs)",
    "Heavy (45 kgs)",
    "Maximum Load (70 kgs)",
  ]);

  await updateActor(page, actorId, { "system.movement.mode": "fly" });
  await rerenderPcSheet(page, actorId);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  const flyFills = bandFills(sheet);
  await expect(flyFills).toHaveCount(2);
  const flyStyles = await flyFills.evaluateAll((els) => els.map((el) => el.getAttribute("style")));
  expect(flyStyles).toEqual(["width: 47.5%", "width: 0%"]);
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
