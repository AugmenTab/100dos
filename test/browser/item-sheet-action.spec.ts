// Browser-tier Action sheet tests. Only static rendering assertions live
// here — click-to-open, tab switching, and window close behavior require
// Foundry's ApplicationV2 runtime and stay in test/e2e/item-sheet-action.spec.ts.
import { expect, test } from "@playwright/test";
import { buildActionContext } from "./support/action-context.js";
import { renderPage } from "./support/render.js";
import { expectCanonicalPills } from "./support/sheet-shell.js";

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

test("the Action's Special Rules and outcome summaries are the shared pill, a disabled rule its destructive variant with the whole formula in its tooltip", async ({ page }) => {
  const context = {
    ...buildActionContext({}, "action"),
    specialRulePills: [
      { label: "Acid (+1)", variant: "neutral", tooltip: null },
      { label: "Airburst (=@str.mod * 2…)", variant: "neutral", tooltip: "@str.mod * 2 + 10" },
      { label: "− Cryo", variant: "destructive", tooltip: null },
    ],
    outcomes: { ordinary: 75, rows: [{ id: "o1", label: "Ricochet", probability: 25, summary: ["Pierce +4", "Base Damage +2"] }] },
  };
  await page.setContent(renderPage("items/action/action-shell.hbs", context, { partials: ACTION_SHELL_PARTIALS }));
  const rules = page.locator(".dos100-special-rules-section ul");
  await expect(rules.locator("li")).toHaveText(["Acid (+1)", "Airburst (=@str.mod * 2…)", "− Cryo"]);
  await expect(rules.locator("li").nth(1)).toHaveAttribute("data-tooltip", "@str.mod * 2 + 10");
  await expect(rules.locator("li").nth(2)).toHaveAttribute("data-pill", "destructive");
  await expectCanonicalPills(rules);
  // The destructive variant takes the error colour, outline included.
  const colours = await rules.locator("li").evaluateAll((lis) => lis.map((li) => getComputedStyle(li).color));
  expect(colours[2]).not.toBe(colours[0]);
  await expectCanonicalPills(page.locator("[data-outcome] ul"));
});

test("an Action's identity sets are read-only summaries with one Edit control: inherited, its own, or explicitly none", async ({ page }) => {
  const summary = (field: string, label: string, values: string[], own: boolean) =>
    ({ field, label, values, inheritable: true, own, inheritedText: "Inherited: Silver", suggestions: [] });
  const context = {
    ...buildActionContext({}, "action"),
    identitySummaries: [summary("materials", "Materials", [], false), summary("properties", "Attack Properties", ["Magical", "Holy"], true)],
  };
  const partials = [...ACTION_SHELL_PARTIALS, "items/shell/identity-editor.hbs"];
  await page.setContent(renderPage("items/action/action-shell.hbs", context, { partials }));
  const materials = page.locator('[data-identity-editor="materials"]');
  await expect(materials.locator("[data-identity-inherited]")).toHaveText("Inherited: Silver");
  const properties = page.locator('[data-identity-editor="properties"]');
  await expect(properties.locator("li")).toHaveText(["Magical", "Holy"]);
  await expectCanonicalPills(properties.locator("ul"));
  for (const editor of [materials, properties]) {
    await expect(editor.locator("button")).toHaveCount(1);
    await expect(editor.locator('button[data-action="editIdentities"]')).toHaveCount(1);
    await expect(editor.locator("input, datalist, li button")).toHaveCount(0);
  }
  await expect(materials.getByRole("button", { name: "Edit Materials" })).toHaveAttribute("data-identity-field", "materials");

  context.identitySummaries = [summary("materials", "Materials", [], true)];
  await page.setContent(renderPage("items/action/action-shell.hbs", context, { partials }));
  await expect(page.locator('[data-identity-editor="materials"] [data-identity-none]')).toHaveText("None");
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
