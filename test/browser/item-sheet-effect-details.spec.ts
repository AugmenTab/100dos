// Browser-tier Effect type-specific Details fields. The shared Details tab
// infrastructure is already covered in item-sheet-details.spec.ts; these tests
// cover only the Effect-specific section.
import { expect, test } from "@playwright/test";
import { buildEffectContext } from "./support/effect-context.js";
import { renderPage } from "./support/render.js";

const ITEM_SHELL_PARTIALS = [
  "items/item-header.hbs",
  "items/shell/description-tab.hbs",
  "items/shell/details-tab.hbs",
  "items/effect-details-fields.hbs",
  "items/shell/changes-tab.hbs",
  "items/shell/links-tab.hbs",
];

function renderDetails(overrides: Parameters<typeof buildEffectContext>[0] = {}) {
  return renderPage(
    "items/shell/item-shell.hbs",
    buildEffectContext(overrides, "details"),
    { partials: ITEM_SHELL_PARTIALS },
  );
}

test("Effect Details uses the shared abstract implementation", async ({ page }) => {
  await page.setContent(renderDetails());

  const detailsPanel = page.locator('.tab[data-group="primary"][data-tab="details"].active');
  await expect(detailsPanel.locator("table.dense-table")).toHaveCount(3);
  await expect(detailsPanel.locator('select[data-shared-uses-per]')).toBeVisible();
});

test("one Duration field shows the authored formula beside its unit", async ({
  page,
}) => {
  await page.setContent(
    renderDetails({ system: { duration: { formula: "@tou.mod + 2", unit: "minute", expiration: null } } }),
  );

  await expect(page.getByLabel("Duration", { exact: true })).toHaveValue("@tou.mod + 2");
  await expect(page.locator('input[name="system.duration.formula"], input[name="system.duration.value"]')).toHaveCount(0);
  const [field, unit] = [await page.getByLabel("Duration", { exact: true }).boundingBox(), await page.locator('select[name="system.duration.unit"]').boundingBox()];
  expect(Math.abs(field!.y + field!.height / 2 - unit!.y - unit!.height / 2)).toBeLessThan(2);
  await expect(page.locator('select[name="system.duration.unit"]')).toHaveValue("minute");
});

test("End Timing select exposes Start of Turn and End of Turn options", async ({ page }) => {
  await page.setContent(renderDetails());

  const select = page.locator('select[name="system.duration.expiration"]');
  await expect(select).toBeVisible();
  await expect(select.locator('option[value="startOfTurn"]')).toBeAttached();
  await expect(select.locator('option[value="endOfTurn"]')).toBeAttached();
});

test("End Timing selects the blank option when expiration is null", async ({ page }) => {
  await page.setContent(renderDetails({ system: { duration: { formula: "", unit: "round", expiration: null } } }));

  await expect(page.locator('select[name="system.duration.expiration"]')).toHaveValue("");
});

test("End Timing binds to system.duration.expiration", async ({ page }) => {
  await page.setContent(
    renderDetails({ system: { duration: { formula: "", unit: "round", expiration: "startOfTurn" } } }),
  );

  await expect(page.locator('select[name="system.duration.expiration"]')).toHaveValue("startOfTurn");
});

test("the duration editor shows only the chosen kind's fields: a count keeps blank and 0 apart, an event has no count", async ({ page }) => {
  await page.setContent(renderDetails({ system: { duration: { kind: "counted", value: 0, unit: "day" } } }));
  const kind = page.locator('select[name="system.duration.kind"]');
  await expect(kind).toHaveValue("counted");
  await expect(kind.locator("option")).toHaveText(["After a Duration", "Indefinite", "Until Treated", "At an Event"]);
  await expect(page.getByLabel("Duration", { exact: true })).toHaveValue("0");
  await expect(page.locator('select[name="system.duration.unit"] option')).toHaveText(["Half Action", "Turn", "Round", "Minute", "Hour", "Day"]);
  await expect(page.locator('select[name="system.duration.unit"]')).toHaveValue("day");
  await expect(page.getByLabel("Duration", { exact: true })).toHaveAccessibleDescription(/^How many of the chosen unit it lasts: a number, or a formula such as 1D5 \+ 2, shown as written/);
  // Remaining time belongs to an owned occurrence only.
  await expect(page.locator('input[name="system.duration.remaining"]')).toHaveCount(0);
  await expect(page.locator('select[name="system.duration.event"]')).toHaveCount(0);

  await page.setContent(renderDetails({ owned: true, system: { duration: { kind: "counted", value: null, remaining: 2 } } }));
  await expect(page.getByLabel("Duration", { exact: true })).toHaveValue("");
  await expect(page.locator('input[name="system.duration.remaining"]')).toHaveValue("2");

  await page.setContent(renderDetails({ system: { duration: { kind: "event", event: "endOfCombat", value: 3 } } }));
  await expect(page.locator('select[name="system.duration.event"]')).toHaveValue("endOfCombat");
  await expect(page.locator('select[name="system.duration.event"] option')).toHaveText(["—", "Start of Turn", "End of Turn", "End of Combat"]);
  await expect(page.locator('[data-duration-authored], select[name="system.duration.expiration"]')).toHaveCount(0);

  for (const indefinite of ["indefinite", "treatment"] as const) {
    await page.setContent(renderDetails({ system: { duration: { kind: indefinite } } }));
    await expect(page.locator('[data-duration-authored], [name^="system.duration."]:not([name="system.duration.kind"])')).toHaveCount(0);
  }
});

test("granted Statuses read as pills with one Edit control, None when empty", async ({ page }) => {
  await page.setContent(renderDetails({ system: { statuses: ["blinded", "deafened"] } }));
  const grants = page.locator("[data-granted-statuses]");
  await expect(grants.locator(".dos100-pill")).toHaveText(["Blinded", "Deafened"]);
  await expect(grants.getByRole("button", { name: "Edit granted Statuses" })).toHaveAttribute("data-action", "editGrantedStatuses");

  await page.setContent(renderDetails());
  await expect(page.locator("[data-granted-statuses]")).toContainText("None");
});

test("an Effect's Details author no medical fields, whatever is stored", async ({ page }) => {
  await page.setContent(renderDetails({ owned: true, system: { medical: { enabled: true, urgent: true, treatment: "Surgery" } } }));
  await expect(page.locator('[name^="system.medical"], [data-medical-location]')).toHaveCount(0);
  await expect(page.locator('.tab[data-tab="details"]')).not.toContainText(/Medical|Immediate Concern|Treatment or End Condition/);
});

test("Stacking renders a select bound to system.stackingRule", async ({ page }) => {
  await page.setContent(renderDetails({ system: { stackingRule: "extend" } }));

  await expect(page.locator('select[name="system.stackingRule"]')).toHaveValue("extend");
});

test("Effect continues to use the shared Advanced section", async ({ page }) => {
  await page.setContent(renderDetails({ system: { tags: ["rage"], identifier: "rage-effect" } }));

  const advanced = page.locator(".dos100-item-advanced");
  await expect(advanced).toBeVisible();
  await expect(advanced.locator('input[name="system.identifier"]')).toHaveValue("rage-effect");
});

test("a duration's explanations sit under their fields, squeezing none of them", async ({ page }) => {
  await page.setContent(renderDetails({ owned: true, system: { duration: { kind: "counted", formula: "max(1, 1D5 - @tou.mod)", unit: "halfAction", expiration: "endOfTurn" } } }));
  // The Details column at the Effect sheet's own width.
  await page.addStyleTag({ content: ".dos100-item-tab-panels { width: 380px; }" });
  for (const name of ["Duration", "Remaining"]) {
    const field = page.getByLabel(name, { exact: true });
    const hint = page.locator(`#${await field.getAttribute("aria-describedby")}`);
    const [box, below, panel] = [await field.boundingBox(), await hint.boundingBox(), await page.locator(".dos100-item-tab-panels").boundingBox()];
    expect(box!.width, name).toBeGreaterThanOrEqual(90);
    expect(below!.y, name).toBeGreaterThanOrEqual(box!.y + box!.height);
    expect(below!.width, name).toBeGreaterThanOrEqual(panel!.width - 24);
  }
});

test("a formula shows as written, and an older one beside a number is named", async ({ page }) => {
  const field = page.getByLabel("Duration", { exact: true });
  await page.setContent(renderDetails({ system: { duration: { kind: "counted", formula: "10", value: 0 } } }));
  await expect(field).toHaveValue("0");
  await expect(field).toHaveAccessibleDescription("This number is what applies. An older formula, 10, is also stored and not used. Changing or clearing the Duration removes that formula; to use it, enter it here.");
  await page.setContent(renderDetails({ system: { duration: { kind: "counted", formula: "max(1, 1D5 - @tou.mod)" } } }));
  await expect(field).toHaveValue("max(1, 1D5 - @tou.mod)");
  await expect(field).toHaveAccessibleDescription(/shown as written for the table to roll/);
});
