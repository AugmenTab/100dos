// Browser-tier coverage for the Gear Item sheet: the shared four tabs, the
// physical sidebar for an individual object, a stack and an exhausted stack,
// the identity toggle, and the shared Uses with Single. Converting identity,
// using Actions and persistence need Foundry and are e2e.
import { expect, test, type Page } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { type GearTab, buildGearContext, gearSystem, singleUses } from "./support/gear-context.js";
import { type GearData } from "../../src/module/items/gear.js";

const PARTIALS = [
  "items/item-header.hbs",
  "items/shell/description-tab.hbs",
  "items/shell/details-tab.hbs",
  "items/shell/changes-tab.hbs",
  "items/shell/links-tab.hbs",
  "items/shell/physical-sidebar.hbs",
  "items/gear-details-fields.hbs",
];

async function renderGear(page: Page, system: GearData, tab: GearTab = "details") {
  await page.setContent(renderPage("items/shell/item-shell.hbs", buildGearContext(system, tab), { partials: PARTIALS }));
  return page.locator(`.tab[data-group="primary"][data-tab="${tab}"]`);
}

test("individual Gear uses the shared shell: four tabs, the physical sidebar with Breakpoints and no Quantity", async ({ page }) => {
  await renderGear(page, gearSystem({ breakpoints: { value: 140, max: 200 } }, { weight: 2, price: 800 }));
  await expect(page.locator('nav[data-group="primary"]').getByRole("tab")).toHaveText(["Description", "Details", "Changes", "Links"]);
  await expect(page.locator(".dos100-item-sidebar .pc-section-heading")).toHaveText("Gear");
  for (const name of ["system.carried", "system.equipped", "system.actions.pinned", "system.weight.felt.base", "system.price.base"]) {
    await expect(page.locator(`input[name="${name}"]`), name).toHaveCount(1);
  }
  await expect(page.locator("[data-quantity]")).toHaveCount(0);
  await expect(page.locator("input[data-weight-actual]")).toHaveValue("2");
  // No stack totals to explain for one object.
  await expect(page.locator("[data-weight-breakdown], [data-price-breakdown]")).toHaveCount(0);
  const breakpoints = page.locator("[data-breakpoints]");
  await expect(breakpoints.locator('input[name="system.breakpoints.value"]')).toHaveValue("140");
  await expect(breakpoints.locator("input[data-breakpoints-max]")).toHaveValue("200");
  await expect(breakpoints.locator("[data-condition]")).toHaveText("Cracked");
  await expect(page.locator("input[data-equip-unavailable]")).toHaveCount(0);
  for (const tab of ["description", "details", "changes", "links"]) {
    await expect(page.locator(`section[data-group="primary"][data-tab="${tab}"]`)).toHaveCount(1);
  }
});

test("Details authors the nickname, shows Individual identity, then the shared Actions, Uses and Notes", async ({ page }) => {
  const details = await renderGear(page, gearSystem({ nickname: "Lappy" }));
  await expect(details.locator('input[name="system.nickname"]')).toHaveValue("Lappy");
  await expect(details.locator('input[name="system.nickname"]')).toHaveAttribute("placeholder", "[Browser] Gear");
  const toggle = details.locator("button[data-gear-stacking]");
  await expect(toggle).toHaveClass("mode-toggle");
  await expect(toggle).toHaveAttribute("type", "button");
  await expect(toggle).toHaveAttribute("data-action", "toggleStacking");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toHaveText("Individual");
  await expect(toggle.locator("i")).toHaveClass("fa-solid fa-cube");
  await expect(toggle).toHaveAttribute("data-tooltip", "Make this a stack of one, whose quantity can then change.");
  await expect(details.locator('button[data-action="addAction"]')).toHaveCount(1);
  await expect(details.locator(".dos100-item-notes")).toHaveCount(1);
  // An individual object has no quantity to consume: no Single.
  await expect(details.locator("select[data-shared-uses-per] option")).toHaveText(["Unlimited", "Per Encounter", "Per Day", "Per Minute", "Per Hour", "Charges"]);
});

test("a stack edits its Quantity in the sidebar, shows stack totals, and is presented as Stackable", async ({ page }) => {
  const details = await renderGear(page, gearSystem({ stacking: { type: "stack", quantity: 4 } }, { weight: 0.5, price: 3 }));
  const quantity = page.locator("input[data-quantity]");
  await expect(quantity).toHaveAttribute("name", "system.stacking.quantity");
  await expect(quantity).toHaveValue("4");
  await expect(quantity).toHaveAttribute("min", "0");
  await expect(quantity).toHaveAttribute("step", "1");
  await expect(page.locator("[data-weight-breakdown]")).toHaveAttribute("data-tooltip", "Stack: 2 kgs");
  await expect(page.locator("[data-price-breakdown]")).toHaveAttribute("data-tooltip", "Stack Value: 12");
  const toggle = details.locator("button[data-gear-stacking]");
  await expect(toggle).toHaveText("Stackable");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle.locator("i")).toHaveClass("fa-solid fa-cubes-stacked");
  // Four objects can't silently collapse into one: the tooltip explains.
  await expect(toggle).toHaveAttribute("data-tooltip", /more than one object/);
  await expect(details.locator('select[data-shared-uses-per] option[value="single"]')).toHaveText("Single");
});

test("ordinary shared Uses keep their editable charges on a stack", async ({ page }) => {
  const details = await renderGear(page, gearSystem({
    stacking: { type: "stack", quantity: 1 },
    actions: { pinned: false, items: {}, uses: { per: "charges", value: 3, max: 5, formula: "5" }, notes: { effectNotes: [], footnotes: [] } },
  }));
  await expect(details.locator('input[name="system.actions.uses.value"]')).toHaveValue("3");
  await expect(details.locator(".dos100-uses-max")).toHaveText("5");
  await expect(details.locator('input[name="system.actions.uses.formula"]')).toHaveValue("5");
  await expect(details.locator("select[data-shared-uses-per] option:checked")).toHaveText("Charges");
  await expect(details.locator("[data-single-available], [data-single-hint]")).toHaveCount(0);
});

test("Single shared Uses show the quantity read-only, with no second resource to edit", async ({ page }) => {
  const details = await renderGear(page, gearSystem({
    stacking: { type: "stack", quantity: 10 },
    actions: { pinned: false, items: {}, uses: singleUses(), notes: { effectNotes: [], footnotes: [] } },
  }));
  await expect(details.locator("select[data-shared-uses-per] option:checked")).toHaveText("Single");
  const available = details.locator("input[data-single-available]");
  await expect(available).toHaveValue("10");
  await expect(available).toHaveAttribute("readonly", "");
  await expect(available).not.toHaveAttribute("name");
  await expect(available).toHaveAttribute("aria-label", "Available Uses");
  await expect(details.locator("[data-single-hint]")).toContainText("Available uses are the stack's quantity");
  // No charge fields; the one quantity input is the sidebar's.
  await expect(details.locator('[name^="system.actions.uses."]')).toHaveCount(0);
  await expect(page.locator('input[name="system.stacking.quantity"]')).toHaveCount(1);
  // Leave Single before becoming an individual object.
  await expect(details.locator("button[data-gear-stacking]")).toHaveAttribute("data-tooltip", /Single/);
});

test("an exhausted stack reads as depleted and can't be equipped", async ({ page }) => {
  await renderGear(page, gearSystem({ stacking: { type: "stack", quantity: 0 } }, { weight: 0.25, price: 5 }));
  await expect(page.locator(".depleted")).toHaveCount(1);
  const equipped = page.locator('input[name="system.equipped"]');
  await expect(equipped).toBeDisabled();
  await expect(equipped).not.toBeChecked();
  await expect(equipped).toHaveAttribute("data-equip-unavailable", "");
  await expect(equipped.locator("..")).toHaveAttribute("data-tooltip", /no objects left/);
  await expect(page.locator("input[data-quantity]")).toHaveValue("0");
  await expect(page.locator("[data-weight-breakdown]")).toHaveAttribute("data-tooltip", "Stack: 0 kgs");
  await expect(page.locator("[data-price-breakdown]")).toHaveAttribute("data-tooltip", "Stack Value: 0");
});

test("the Gear sheet never overflows at representative widths", async ({ page }) => {
  for (const width of [480, 640, 820]) {
    await page.setViewportSize({ width, height: 800 });
    await renderGear(page, gearSystem({ stacking: { type: "stack", quantity: 12 }, actions: { pinned: false, items: {}, uses: singleUses(), notes: { effectNotes: [], footnotes: [] } } }));
    const overflow = await page.locator(".dos100-item-shell").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, `shell at ${width}`).toBeLessThanOrEqual(2);
  }
});
