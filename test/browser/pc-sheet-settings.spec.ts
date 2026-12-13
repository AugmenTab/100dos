// Browser-tier coverage for the Settings tab and its two dialogs, rendered
// from the real context builders over hand-built prepared data. Opening
// the dialogs, the Prototype Token sheet and the writes need Foundry and
// are e2e (settings.spec.ts).
import { expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import type { ActorMovement, MovementSpeed } from "../../src/module/movement.js";
import { blankStatisticFormulas } from "../../src/module/statistic-formulas.js";
import type { Diagnostics } from "../../src/module/derivation/diagnostics.js";
import { settingsContext } from "../../src/module/sheets/actors/settings-context.js";
import { type MovementGroup, movementGroupContext } from "../../src/module/sheets/actors/movement-config-context.js";
import { validationGroups } from "../../src/module/sheets/actors/validation-context.js";

const speed = (formula = "", value: number | null = 2): MovementSpeed => ({ formula, value, contributions: [{ label: "Formula", value: value ?? 0 }] });
const mode = () => ({ half: speed(), full: speed(), charge: speed(), run: speed(), sprint: null });

function movement(): ActorMovement {
  return {
    mode: "fly",
    effectiveMode: "fly",
    base: { ...mode(), half: speed("@agi.mod * 2", 8), jump: speed(), leap: speed(), climb: speed(), swim: { half: speed(), full: speed() } },
    climb: null,
    swim: null,
    fly: mode(),
    burrow: null,
  };
}

function renderSettings(options: { diagnostics?: Diagnostics; worldEnabled?: boolean } = {}): string {
  const formulas = { ...blankStatisticFormulas(), wounds: "40 + 2 * @int.mod", luck: "@nothing" };
  const settings = settingsContext({ formulas, movement: movement(), automation: { tokenVision: false } }, options.diagnostics ?? [{ code: "statisticFormulaInvalid", target: "luck", detail: "@nothing" }], {
    worldVisionAutomation: options.worldEnabled ?? true,
    problem: (detail) => formatLang("DOS100.pc.settings.formulas.problem", { detail }),
  });
  return renderPage("actors/pc/settings.hbs", { sheetId: "settings-sheet", tabs: { primary: { settings: { active: true } } }, settings }, { wrapperClass: "pc-sheet-body" });
}

test("Settings has the four sections in order, with the utilities as buttons", async ({ page }) => {
  await page.setContent(renderSettings());
  await expect(page.locator(".pc-section-heading")).toHaveText(["Utility Functions", "Statistic Formulas", "Movement Configuration", "Automation"]);
  const utilities = page.locator("[data-settings-utilities]");
  await expect(utilities.getByRole("button")).toHaveText(["Prototype Token", "Validate Actor"]);
  await expect(utilities.getByRole("button", { name: "Prototype Token" })).toHaveAttribute("data-action", "configurePrototypeToken");
  await expect(utilities.getByRole("button", { name: "Validate Actor" })).toHaveAttribute("data-action", "validateActor");
});

test("the formula table edits baseline overrides, blank showing the System Default, with explanations and problems", async ({ page }) => {
  await page.setContent(renderSettings());
  const table = page.locator("[data-settings-formulas] table");
  await expect(table.locator("thead th").nth(1)).toHaveText("Baseline Formula Override");
  await expect(table.locator("tbody th")).toHaveText(["Wounds", "Fatigue", "Luck", "Initiative", "Perceptive Range", "Carry Capacity", "Education Limit", "Language Limit"]);
  const wounds = page.getByRole("textbox", { name: "Baseline formula override for Wounds" });
  await expect(wounds).toHaveAttribute("name", "system.formulas.wounds");
  await expect(wounds).toHaveValue("40 + 2 * @int.mod");
  const fatigue = page.getByRole("textbox", { name: "Baseline formula override for Fatigue" });
  await expect(fatigue).toHaveValue("");
  await expect(fatigue).toHaveAttribute("placeholder", "System Default");
  await expect(table.locator('[data-formula-row="wounds"] th span')).toHaveAttribute("data-tooltip", /Default baseline: 40 \+ 2 × \(TOU mod \+ Mythic TOU\)\. Still applied after any baseline: purchased Wound upgrades, Changes\./);
  await expect(table.locator('[data-formula-row="initiative"] th span')).toHaveAttribute("data-tooltip", /the Fatigue penalty/);
  // Only the formula that can't be calculated is flagged.
  await expect(table.locator("[data-formula-problem]")).toHaveCount(1);
  await expect(table.locator('[data-formula-row="luck"] [data-formula-problem]')).toHaveAttribute("data-tooltip", /\(@nothing\)/);
});

test("Movement lists Land and every alternate mode, its status, and an Edit control", async ({ page }) => {
  await page.setContent(renderSettings());
  const rows = page.locator("[data-settings-movement] tbody tr");
  await expect(rows.locator("th")).toHaveText(["Land", "Climb", "Swim", "Fly", "Burrow"]);
  await expect(rows.locator("td:nth-of-type(1)")).toHaveText(["Available", "Not available", "Not available", "Current mode", "Not available"]);
  const edit = page.getByRole("button", { name: "Edit Fly movement" });
  await expect(edit).toHaveAttribute("data-action", "configureMovement");
  await expect(edit).toHaveAttribute("data-movement-group", "fly");
});

test("Automation is the Actor's token vision checkbox, explained by the world setting", async ({ page }) => {
  await page.setContent(renderSettings());
  const automation = page.locator("[data-settings-automation]");
  const checkbox = automation.getByRole("checkbox", { name: "System-managed token vision" });
  await expect(checkbox).toHaveAttribute("name", "system.automation.tokenVision");
  await expect(checkbox).not.toBeChecked();
  await expect(automation.locator(".dos100-hint")).toContainText("A token's own configuration can override this");
  await page.setContent(renderSettings({ worldEnabled: false }));
  await expect(page.locator("[data-settings-automation] .dos100-hint")).toContainText("turned off for the whole world");
});

test("Settings fits without page overflow at the default and narrower widths", async ({ page }) => {
  await page.setContent(renderSettings());
  for (const width of [560, 760]) {
    await page.setViewportSize({ width, height: 1200 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

function renderValidation(diagnostics: Diagnostics): string {
  const groups = validationGroups({
    diagnostics,
    itemName: (id) => (id === "armor" ? "Powered Armor" : undefined),
    composition: [{ kind: "race", id: "human", name: "Human" }],
    format: (key, data) => formatLang(key, data),
    targetLabel: (target) => (target === "carryWeight" ? "Carry Weight" : target),
  });
  const count = groups.reduce((total, group) => total + group.entries.length, 0);
  return renderPage("actors/dialogs/actor-validation.hbs", { groups, count, summary: formatLang("DOS100.validation.summary", { count }) }, { wrapperClass: "foundation-dialog" });
}

test("validation with no diagnostics is a clear success", async ({ page }) => {
  await page.setContent(renderValidation([]));
  await expect(page.locator("[data-validation-success]")).toHaveText("Validation passed: everything could be calculated.");
  await expect(page.locator("[data-validation-category]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close" })).toHaveAttribute("data-action", "cancelDialog");
});

test("validation groups diagnostics with their source, target, detail and an Open Item control", async ({ page }) => {
  await page.setContent(
    renderValidation([
      { code: "formulaUnavailableReference", itemId: "armor", changeId: "c", target: "carryWeight", detail: "@str.mod" },
      { code: "missingAnatomy" },
      { code: "unavailableInput", target: "flightHalf", detail: "@nothing" },
    ]),
  );
  await expect(page.locator("[data-validation-summary]")).toContainText("Calculation problems: 3");
  await expect(page.locator(".pc-section-heading")).toHaveText(["Composition", "Changes and Formulas", "Movement"]);
  const composition = page.locator('[data-validation-category="composition"]');
  await expect(composition.locator("p")).toHaveText("No active Race or Soldier Type supplies Body Locations.");
  await expect(composition.locator("[data-validation-item]")).toHaveText("Selected Race: Human");
  await expect(composition.getByRole("button", { name: "Open Human" })).toHaveAttribute("data-item-id", "human");
  const changes = page.locator('[data-validation-category="changes"]');
  await expect(changes.locator("p")).toContainText("Powered Armor's Change to Carry Weight refers to @str.mod");
  await expect(changes.locator("li")).toHaveText(["Target: Carry Weight", "Detail: @str.mod", "Source: Powered Armor"]);
  await expect(changes.getByRole("button", { name: "Open Powered Armor" })).toHaveAttribute("data-action", "openValidationItem");
  // No Item to open for a problem that has none.
  await expect(page.locator('[data-validation-category="movement"] button')).toHaveCount(0);
});

function renderMovement(group: MovementGroup): string {
  const context = movementGroupContext(movement(), group);
  const sections = context.sections.map((section) => ({
    label: formatLang(section.labelKey),
    rows: section.rows.map((row) => ({
      ...row,
      label: formatLang(row.labelKey),
      rule: row.ruleKey ? formatLang(row.ruleKey) : null,
      placeholder: formatLang(row.ruleKey ? "DOS100.pc.settings.movement.standard" : "DOS100.pc.settings.movement.noStandard"),
      current: context.available ? row.value : null,
    })),
  }));
  return renderPage("actors/dialogs/movement-config.hbs", { sheetId: "movement", ...context, sections }, { wrapperClass: "foundation-dialog" });
}

test("the Land dialog edits Land's speeds and its traversal, showing standards and current values", async ({ page }) => {
  await page.setContent(renderMovement("land"));
  await expect(page.locator('[name="available"]')).toHaveCount(0);
  await expect(page.locator("caption")).toHaveText(["Land", "Land Traversal"]);
  await expect(page.locator("tbody th")).toHaveText(["Half", "Full", "Charge", "Run", "Jump", "Leap", "Climb", "Swim (Half)", "Swim (Full)"]);
  const half = page.getByRole("textbox", { name: "Formula for Half" });
  await expect(half).toHaveAttribute("name", "base.half");
  await expect(half).toHaveValue("@agi.mod * 2");
  await expect(page.locator('[data-speed="base.half"] td').first()).toHaveText("AGI mod + Mythic AGI (at least 0.5)");
  await expect(page.locator('[data-speed="base.half"] td').last()).toHaveText("8");
  await expect(page.getByRole("textbox", { name: "Formula for Full" })).toHaveAttribute("placeholder", "Standard");
});

test("an alternate mode's dialog has its availability, and a Swim mode no standard calculation", async ({ page }) => {
  await page.setContent(renderMovement("fly"));
  await expect(page.getByRole("checkbox", { name: "Available" })).toBeChecked();
  await expect(page.locator('[data-speed="fly.half"] td').first()).toHaveText("2 × Land Half");
  await page.setContent(renderMovement("swim"));
  await expect(page.getByRole("checkbox", { name: "Available" })).not.toBeChecked();
  await expect(page.locator('[data-speed="swim.half"] td').first()).toHaveText("None");
  await expect(page.getByRole("textbox", { name: "Formula for Half" })).toHaveAttribute("placeholder", "Required");
  // An unavailable mode has no current speeds.
  await expect(page.locator('[data-speed="swim.half"] td').last()).toHaveText("—");
});
