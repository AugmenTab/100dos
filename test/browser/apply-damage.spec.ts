// The Apply Damage form (Phase 19.8), rendered from the production
// template and language with the integrated example: pools before → after,
// the count, — for excluded and 0 for applied, an expanded row's
// calculation and location, and a narrow window without page overflow.
// Opening, revalidating and writing are the live tier's.
import { type Page, expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { attackDamageRows, initialDamageDrafts } from "../../src/module/execution/apply-damage.js";
import { damageView } from "../../src/module/execution/apply-damage-view.js";
import { autoSnapshot, sable } from "../../src/module/execution/response-test-fixtures.js";

const text = { localize: (key: string) => formatLang(key), format: formatLang, number: (value: number) => String(value) };

function view(select: string[], open: string[] = [], busy = false) {
  const defender = sable();
  const rows = attackDamageRows(autoSnapshot(), defender);
  const drafts = initialDamageDrafts(rows).map((d) => ({ ...d, selected: select.includes(d.key) }));
  return { dialogId: "d", busy, view: damageView({ defender, rows, drafts, open: new Set(open), origin: "attack", action: "Fire Weapon", embedded: [] }, text) };
}

async function render(page: Page, context: ReturnType<typeof view>, width = 780): Promise<void> {
  await page.setViewportSize({ width, height: 1200 });
  await page.setContent(renderPage("actors/dialogs/apply-damage.hbs", context, { wrapperClass: "dos100 foundation-dialog" }));
}

test("the integrated example: #1 and #3 applied, pools before → after, — for excluded, 0 for applied, Apply enabled", async ({ page }) => {
  await render(page, view(["1.1", "3.1"], ["3.1"]));
  await expect(page.locator("[data-damage-context]")).toHaveText("Fire Weapon · Attack");
  await expect(page.locator("[data-damage-pool='0']")).toContainText("Shield Integrity");
  await expect(page.locator("[data-damage-pool='0'] span")).toHaveText("10 → 0 / 60");
  await expect(page.locator("[data-damage-pool='1'] span")).toHaveText("68 → 58 / 68");
  await expect(page.locator("[data-damage-pool='1'] small").last()).toHaveText("−10");
  await expect(page.locator("[data-damage-count]")).toHaveText("2 of 7 Selected");
  await expect(page.locator("tr[data-damage-row]")).toHaveCount(7);
  await expect(page.locator("tr[data-damage-row='1.1'] [data-damage-shield]")).toHaveText("10");
  await expect(page.locator("tr[data-damage-row='1.1'] [data-damage-wounds]")).toHaveText("0");
  await expect(page.locator("tr[data-damage-row='2.1'] [data-damage-wounds]")).toHaveText("—");
  await expect(page.locator("tr[data-damage-row='3.1'] [data-damage-wounds]")).toHaveText("10");
  // The expanded row: its location and its calculation, readable without color.
  await expect(page.locator("select[name='damageLocation'] option:checked")).toHaveText("Left Arm");
  await expect(page.locator("[data-damage-detail='3.1'] [data-damage-calc] > div", { hasText: "Effective DR" })).toHaveText("Effective DR11");
  await expect(page.locator("[data-damage-apply]")).toBeEnabled();
});

test("nothing selected or a critical's location unchosen disables Apply; busy disables every control", async ({ page }) => {
  await render(page, view([]));
  await expect(page.locator("[data-damage-apply]")).toBeDisabled();
  await render(page, view(["4.1"]));
  await expect(page.locator("tr[data-damage-row='4.1'] [data-damage-location]")).toHaveText("Choose a location");
  await expect(page.locator("[data-response-notice]")).toHaveText("Choose a hit location for every selected attack.");
  await expect(page.locator("[data-damage-apply]")).toBeDisabled();
  await render(page, view(["1.1"], [], true));
  await expect(page.locator("[data-damage-apply]")).toBeDisabled();
  await expect(page.locator("input[name='damageSelect']:enabled")).toHaveCount(0);
});

test("a narrow window keeps the form usable: the table scrolls inside its wrap, the page doesn't", async ({ page }) => {
  await render(page, view(["1.1", "3.1"], ["1.1"]), 420);
  const overflow = await page.locator("form[data-apply-damage]").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(page.locator("[data-damage-apply]")).toBeVisible();
});
