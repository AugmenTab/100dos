// Browser-tier coverage for the Energy Shield markup: the Item sheet's
// grant section, the grant editor, the replacement/choice dialog and the
// source-management dialog. Contexts mirror the sheets' and dialogs'
// _prepareContext (energy-shield-context.ts builds them; its own unit tests
// prove the figures). Writes, prompts and reconciliation need Foundry and
// are e2e.
import { expect, test } from "@playwright/test";
import { buildAbilityContext } from "./support/ability-context.js";
import { renderPage } from "./support/render.js";

const ITEM_SHELL_PARTIALS = [
  "items/item-header.hbs",
  "items/shell/description-tab.hbs",
  "items/shell/details-tab.hbs",
  "items/shell/energy-shield.hbs",
  "items/ability-details-fields.hbs",
  "items/shell/changes-tab.hbs",
  "items/shell/links-tab.hbs",
];

const renderDetails = (energyShield: unknown) =>
  renderPage("items/shell/item-shell.hbs", { ...buildAbilityContext({}, "details"), energyShield }, { partials: ITEM_SHELL_PARTIALS });

const stat = (value: number) => ({ value, contributions: [{ label: "Grant (Base)", value }] });
const grant = { stacking: "stackable", integrity: 25, rechargeDelay: 2, rechargeRate: -5, stackingLabelKey: "DOS100.energyShield.stacking.stackable" };

test("the Item sheet's Energy Shield section: empty with an add control, then the grant, and on a PC its role with Use as primary", async ({ page }) => {
  await page.setContent(renderDetails({ grant: null, status: null }));
  const section = page.locator("[data-energy-shield-grant]");
  await expect(section.locator("caption")).toHaveText("Energy Shields");
  await expect(section.locator("tbody")).toContainText("This Item grants no Energy Shield.");
  await expect(section.getByRole("button", { name: "Add Energy Shield" })).toHaveAttribute("data-action", "editEnergyShield");
  // Before Advanced, after the Actions.
  const order = await page.locator(".tab[data-tab='details'] > *").evaluateAll((els) => els.map((el) => (el.matches("[data-energy-shield-grant]") ? "shield" : el.matches(".dos100-item-advanced") ? "advanced" : "")).filter(Boolean));
  expect(order).toEqual(["shield", "advanced"]);

  await page.setContent(renderDetails({ grant, status: null }));
  const row = section.locator("tbody tr");
  await expect(row.locator("td")).toHaveText(["Stackable", "25", "2", "-5", /.*/]);
  await expect(section.getByRole("button", { name: "Add Energy Shield" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Edit Energy Shield" })).toHaveAttribute("data-action", "editEnergyShield");
  await expect(row.getByRole("button", { name: "Remove Energy Shield" })).toHaveAttribute("data-action", "deleteEnergyShield");
  await expect(row.getByRole("button", { name: "Use as primary shield" })).toHaveCount(0);

  await page.setContent(renderDetails({ grant, status: { role: "overshield", roleLabelKey: "DOS100.energyShield.role.overshield", integrity: 20, maximum: 25, canSelect: true } }));
  await expect(section.locator("[data-shield-role]")).toHaveText("Overshield (20 / 25)");
  await expect(section.getByRole("button", { name: "Use as primary shield" })).toHaveAttribute("data-action", "selectPrimaryEnergyShield");

  await page.setContent(renderDetails({ grant, status: { role: "unavailable", roleLabelKey: "DOS100.energyShield.role.unavailable", integrity: null, maximum: null, canSelect: false } }));
  await expect(section.locator("[data-shield-role]")).toHaveText("Not active");
});

test("the grant editor offers the three stacking policies and requires whole-number figures", async ({ page }) => {
  const stackingOptions = ["exclusive", "stackable", "overshieldOnly"].map((value) => ({ value, labelKey: `DOS100.energyShield.stacking.${value}`, selected: value === "exclusive" }));
  await page.setContent(renderPage("items/dialogs/energy-shield-grant.hbs", { sheetId: "d", grant: { stacking: "exclusive", integrity: 0, rechargeDelay: 0, rechargeRate: 0 }, stackingOptions }));
  await expect(page.getByLabel("Stacking")).toHaveValue("exclusive");
  await expect(page.locator("select[name='stacking'] option")).toHaveText(["Exclusive", "Stackable", "Overshield Only"]);
  for (const name of ["integrity", "rechargeDelay"]) await expect(page.locator(`input[name='${name}']`)).toHaveAttribute("min", "0");
  // Recharge Rate is signed: a negative Rate drains.
  await expect(page.locator("input[name='rechargeRate']")).not.toHaveAttribute("min");
  await expect(page.locator('button[data-action="saveAndClose"]')).toBeVisible();
  await expect(page.locator('button[data-action="cancelDialog"]')).toBeVisible();
});

test("the replacement dialog compares the current primary with the candidate; a choice among several uses radio buttons", async ({ page }) => {
  const row = (itemId: string, name: string, current: boolean, integrity: number, max: number) => ({
    itemId, name, img: "", current, integrity, maximum: stat(max), rechargeDelay: stat(2), rechargeRate: stat(10),
  });
  await page.setContent(renderPage("actors/dialogs/energy-shield-decision.hbs", {
    kind: "replace", choosing: false, initial: "spare", actorName: "Ada",
    rows: [row("armor", "Mjolnir Shield", true, 45, 100), row("spare", "Spare Shield", false, 80, 80)],
  }));
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await expect(page.locator("tr[data-current]")).toContainText("Mjolnir Shield");
  await expect(page.locator("tr[data-current]")).toContainText("Current");
  await expect(page.locator("tr[data-current]")).toContainText("45 / 100");
  await expect(page.locator("tr[data-shield-source='spare']")).toContainText("80 / 80");
  await expect(page.locator("input[type='radio']")).toHaveCount(0);
  // The shared dense-table image size applies outside the sheets too.
  expect((await page.locator(".dense-table-item-img").first().boundingBox())!.height).toBeLessThanOrEqual(24);
  await expect(page.locator('button[data-action="confirm"]')).toHaveText("Switch");
  await expect(page.locator('button[data-action="cancelDialog"]')).toHaveText("Cancel");
  const tooltip = await page.locator("tr[data-current] td[data-tooltip-html]").first().getAttribute("data-tooltip-html");
  expect(tooltip).toContain("Grant (Base)");
  await expect(page.locator("[data-decision-changed]")).toHaveCount(0);

  // Asked again because the situation changed before an earlier answer
  // could apply: it says so.
  await page.setContent(renderPage("actors/dialogs/energy-shield-decision.hbs", {
    kind: "choose", choosing: true, initial: "armor", actorName: "Ada", changed: true,
    rows: [row("armor", "Mjolnir Shield", false, 100, 100), row("spare", "Spare Shield", false, 80, 80)],
  }));
  // Fits the dialog's 520px without scrolling sideways (plus the page's padding).
  await page.setViewportSize({ width: 520 + 32, height: 400 });
  expect(await page.locator(".dense-table-wrap").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const radios = page.locator("input[type='radio'][name='primary']");
  await expect(radios).toHaveCount(2);
  await expect(page.getByRole("radio", { name: "Use Mjolnir Shield as the primary shield" })).toBeChecked();
  await expect(page.locator('button[data-action="confirm"]')).toHaveText("Select");
  await expect(page.locator("[data-decision-changed]")).toHaveText("The shields changed while you were deciding. These are the current figures.");
});

test("the source-management dialog edits each contributing source's state and picks among the sources that can be primary", async ({ page }) => {
  const row = (itemId: string, role: string, canBePrimary: boolean, integrity: number | null, remainingDelay: number | null) => ({
    itemId, name: itemId, img: "", role, roleLabelKey: `DOS100.energyShield.role.${role}`, canBePrimary, integrity, remainingDelay,
    maximum: stat(50), rechargeDelay: stat(3), rechargeRate: stat(5),
  });
  await page.setContent(renderPage("actors/dialogs/energy-shield-sources.hbs", {
    primarySourceId: "armor",
    rows: [row("armor", "primary", true, 40, 1), row("ring", "overshield", false, 10, 0), row("spare", "unselected", true, null, null)],
  }));
  await expect(page.getByRole("radio", { name: "Use armor as the primary shield" })).toBeChecked();
  await expect(page.locator("tr[data-shield-source='ring'] input[type='radio']")).toHaveCount(0);
  await expect(page.locator("tr[data-shield-source='spare'] input[type='radio']")).toHaveCount(1);
  await expect(page.getByRole("spinbutton", { name: "armor Integrity" })).toHaveValue("40");
  await expect(page.getByRole("spinbutton", { name: "armor remaining delay" })).toHaveValue("1");
  await expect(page.getByRole("spinbutton", { name: "ring Integrity" })).toHaveValue("10");
  // An unselected source keeps no state, so there's nothing to edit.
  await expect(page.locator("tr[data-shield-source='spare'] input[type='number']")).toHaveCount(0);
  await expect(page.locator("tr[data-shield-source='spare']")).toContainText("Unselected");
  expect(await page.locator("form").evaluate((form) => (form as HTMLFormElement).checkValidity())).toBe(true);
  // Each field sits beside its maximum, never over it, within the
  // dialog's 640px.
  await page.setViewportSize({ width: 640 + 32, height: 400 });
  expect(await page.locator(".dense-table-wrap").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const field = (await page.getByRole("spinbutton", { name: "armor Integrity" }).boundingBox())!;
  const max = (await page.locator("tr[data-shield-source='armor'] td").nth(3).getByText("/ 50").boundingBox())!;
  expect(field.x + field.width).toBeLessThanOrEqual(max.x);
  await page.getByRole("spinbutton", { name: "armor Integrity" }).fill("-1");
  expect(await page.locator("form").evaluate((form) => (form as HTMLFormElement).checkValidity())).toBe(false);
});
