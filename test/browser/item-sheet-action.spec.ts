// Browser-tier Action sheet tests. Only static rendering assertions live
// here — click-to-open, tab switching, and window close behavior require
// Foundry's ApplicationV2 runtime and stay in test/e2e/item-sheet-action.spec.ts.
import { expect, test } from "@playwright/test";
import { buildActionContext } from "./support/action-context.js";
import { renderPage } from "./support/render.js";

const ACTION_SHELL_PARTIALS = ["items/item-header.hbs"];

function renderSheet(overrides: Parameters<typeof buildActionContext>[0] = {}) {
  return renderPage(
    "items/action/action-shell.hbs",
    buildActionContext(overrides),
    { partials: ACTION_SHELL_PARTIALS },
  );
}

test("Action sheet renders exactly three tabs: Description, Usage, Action", async ({ page }) => {
  await page.setContent(renderSheet());

  const tabLabels = await page.locator('[role="tab"][data-group="primary"]').allTextContents();
  expect(tabLabels).toEqual(["Description", "Usage", "Action"]);
});

test("an Outcome's Damage Overrides wrap within the Action sheet instead of widening the table", async ({ page }) => {
  // This tier has no Foundry CSS, so the row's inputs render at the
  // browser's default widths. What's checked is that more pills don't
  // widen the table: they wrap onto further lines instead.
  const render = async (summary: string[]) => {
    const context = {
      ...buildActionContext({}, "action"),
      outcomes: { ordinary: 75, rows: [{ id: "o1", label: "Ricochet", probability: 25, summary }] },
    };
    await page.setContent(renderPage("items/action/action-shell.hbs", context, { partials: ACTION_SHELL_PARTIALS }));
    // The sheet's position.width, less its window padding.
    await page.addStyleTag({ content: ".dos100-action-sheet { width: 576px; }" });
    return page.locator("[data-outcomes] .dense-table-wrap").evaluate((el) => el.scrollWidth);
  };

  // The baseline holds the widest pill alone: a wrapping column is never
  // narrower than its widest pill.
  const oneWidth = await render(["Damage Types = BD PD"]);
  const manyWidth = await render(["Dice Count +1", "Base Damage +5", "Pierce +2", "Special Damage ×2", "Damage Types = BD PD", "Acid (+2)", "Blast (=4)"]);
  expect(manyWidth).toBeLessThanOrEqual(oneWidth);
  const pills = page.locator("[data-outcome] .dos100-pill");
  const first = await pills.first().boundingBox();
  const last = await pills.last().boundingBox();
  expect(last!.y).toBeGreaterThan(first!.y);
});

test("Conditional Modifiers and Miscellaneous tabs are not present", async ({ page }) => {
  await page.setContent(renderSheet());

  const tabLabels = await page.locator('[role="tab"][data-group="primary"]').allTextContents();
  expect(tabLabels).not.toContain("Conditional Modifiers");
  expect(tabLabels).not.toContain("Miscellaneous");
});

test("Each tab controls exactly one panel, and only the active tab's panel is active", async ({ page }) => {
  await page.setContent(renderSheet());

  const panels = page.locator('.tab[data-group="primary"][role="tabpanel"]');
  await expect(panels).toHaveCount(3);

  for (const tabId of ["description", "usage", "action"]) {
    const tab = page.locator(`[role="tab"][data-group="primary"][data-tab="${tabId}"]`);
    const panel = page.locator(`.tab[data-group="primary"][data-tab="${tabId}"]`);
    await expect(panel).toHaveCount(1);
    await expect(panel).toHaveAttribute("id", (await tab.getAttribute("aria-controls"))!);
    await expect(panel).toHaveAttribute("aria-labelledby", (await tab.getAttribute("id"))!);
  }

  await expect(page.locator('.tab[data-group="primary"].active')).toHaveAttribute("data-tab", "description");
});
