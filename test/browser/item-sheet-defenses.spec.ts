// Browser-tier coverage for Defense and identity authoring: an Item's
// Defenses table (from the real defenseRows), the Defense Builder's form,
// and the identity sets: their read-only summaries and their dialog's draft
// list. Saving, reshaping and the inherit/own round trip need Foundry and
// are e2e.
import { expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { blankDefense } from "../../src/module/defense.js";
import { defenseRows } from "../../src/module/sheets/items/defense-context.js";
import { identitySummary } from "../../src/module/sheets/identity-editor.js";
import { expectCanonicalPills } from "./support/sheet-shell.js";

const localize = (key: string) => formatLang(key);

test("the Item's Defenses table names each Defense with its classification, target and operation", async ({ page }) => {
  const ward = { ...blankDefense("d1", "Non-Silver"), match: { all: [], any: [], exclude: [{ type: "material" as const, value: "Silver" }] } };
  const headshot = { ...blankDefense("d2", "Gestalt Anatomy"), classification: "immunity" as const, target: "specialRule" as const, rule: "headshot" as const, operation: { kind: "suppress" as const } };
  await page.setContent(renderPage("items/shell/defenses.hbs", { defenses: defenseRows([ward, headshot], localize) }));
  const table = page.locator("[data-item-defenses] table");
  await expect(table.locator("caption")).toHaveText("Defenses");
  await expect(table.locator('tr[data-defense-id="d1"] td')).toHaveText(["Non-Silver", "Resistance", "Damage", "×0.5 (before DR)", ""]);
  await expect(table.locator('tr[data-defense-id="d2"] td').nth(2)).toHaveText("Special Rule: Headshot");
  await expect(table.locator('tr[data-defense-id="d2"] td').nth(3)).toHaveText("Suppressed");
  await expect(table.getByRole("button", { name: "Edit Non-Silver" })).toHaveAttribute("data-action", "editDefense");
  await page.setContent(renderPage("items/shell/defenses.hbs", { defenses: [] }));
  await expect(page.locator(".dense-table-empty-state")).toHaveText("No Defenses granted.");
});

test("the Defense Builder shows the target's own fields: operation, operand and stage, and criteria with closed or open values", async ({ page }) => {
  const options = (values: string[], selected: string) => values.map((value) => ({ value, label: value, selected: value === selected }));
  await page.setContent(
    renderPage("items/dialogs/defense-builder.hbs", {
      sheetId: "builder",
      defense: { name: "Silver", description: "" },
      classifications: options(["resistance", "immunity", "vulnerability"], "vulnerability"),
      targets: options(["damage", "pierce"], "damage"),
      targetHint: "Ordinary damage from matching attacks.",
      rules: null,
      hasExposure: false,
      operationKinds: options(["numeric", "prevent"], "numeric"),
      numeric: { types: options(["add", "scale", "set"], "add"), value: "1D10", stages: options(["beforeDr", "afterDr"], "afterDr") },
      canMatch: true,
      criteria: [
        { key: "c0", lists: options(["all", "any", "exclude"], "all"), types: options(["material", "damageType"], "material"), value: "Silver", choices: null },
        { key: "c3", lists: options(["all", "any", "exclude"], "exclude"), types: options(["material", "damageType"], "damageType"), value: "piercing", choices: options(["universal", "piercing"], "piercing") },
      ],
      stacking: "",
    }),
  );
  await expect(page.getByLabel("Classification")).toHaveValue("vulnerability");
  await expect(page.getByLabel("Acts on")).toHaveAttribute("data-reshape", "");
  await expect(page.getByLabel("Operation")).toHaveValue("numeric");
  await expect(page.getByLabel("Amount")).toHaveValue("1D10");
  await expect(page.getByLabel("Applies", { exact: true })).toHaveValue("afterDr");
  const rows = page.locator("[data-defense-criteria] tbody tr");
  await expect(rows).toHaveCount(2);
  // Each row's fields and Remove are named by its stable key, not its position.
  await expect(rows.nth(0).locator('input[name="criteria.c0.value"]')).toHaveValue("Silver");
  await expect(rows.nth(1).locator('select[name="criteria.c3.value"]')).toHaveValue("piercing");
  await expect(rows.nth(1).locator('select[name="criteria.c3.list"]')).toHaveValue("exclude");
  await expect(rows.nth(1).locator('[data-action="removeCriterion"]')).toHaveAttribute("data-criterion-key", "c3");
  await expect(page.getByLabel("Stacking identity")).toHaveValue("");
});

test("a descriptive Defense has no operation, and a target without criteria has no criteria table", async ({ page }) => {
  await page.setContent(
    renderPage("items/dialogs/defense-builder.hbs", {
      sheetId: "builder",
      defense: { name: "Relic", description: "" },
      classifications: [],
      targets: [],
      targetHint: "",
      rules: null,
      hasExposure: false,
      operationKinds: null,
      numeric: null,
      canMatch: false,
      criteria: [],
      stacking: "",
    }),
  );
  await expect(page.locator('[name="operationKind"], [name="operand"], [data-defense-criteria]')).toHaveCount(0);
});

test("an identity set is a read-only summary in the shared pills with one Edit control, and no inline editing", async ({ page }) => {
  await page.setContent(renderPage("items/shell/identity-editor.hbs", { sheetId: "s", editor: identitySummary("materials", "Materials", ["Silver", "Cold Iron of a Rather Long Name Indeed"]) }));
  const editor = page.locator('[data-identity-editor="materials"]');
  await expect(editor.locator("li")).toHaveText(["Silver", "Cold Iron of a Rather Long Name Indeed"]);
  await expect(editor.getByRole("list", { name: "Materials" })).toHaveCount(1);
  await expectCanonicalPills(editor.locator("ul"));
  await expect(editor.locator("button")).toHaveCount(1);
  await expect(editor.getByRole("button", { name: "Edit Materials" })).toHaveAttribute("data-action", "editIdentities");
  await expect(editor.locator("input, datalist, li button")).toHaveCount(0);

  // A narrow sheet: the long one wraps inside its pill, still the shared shape.
  await page.setViewportSize({ width: 260, height: 600 });
  await expectCanonicalPills(editor.locator("ul"));
  expect(await editor.locator("li").nth(1).evaluate((li) => li.getBoundingClientRect().height)).toBeGreaterThan(await editor.locator("li").nth(0).evaluate((li) => li.getBoundingClientRect().height));

  await page.setContent(renderPage("items/shell/identity-editor.hbs", { sheetId: "s", editor: identitySummary("conditions", "Conditions", [], { suggestions: ["Deafened"] }) }));
  await expect(page.locator("[data-identity-none]")).toHaveText("None");
  await expect(page.locator("datalist, input")).toHaveCount(0);
});

test("the identity set's dialog edits a draft list without grips, offers suggestions, and for an Action an Inherit choice", async ({ page }) => {
  const dialog = (extra: Record<string, unknown>) => renderPage("shared/list-editor.hbs", {
    rows: ["Silver"], orderable: false, rowLabel: "Materials", deleteLabel: "Remove Materials", addLabel: "Add to Materials", emptyText: "None",
    suggestions: [], suggestionsId: "d-suggestions", inheritLabel: null, inheriting: false, inactiveText: null, ...extra,
  });
  await page.setContent(dialog({ suggestions: ["Deafened", "Bleeding Out"] }));
  await expect(page.locator("li[data-index] input")).toHaveValue("Silver");
  await expect(page.locator("li[data-index] input")).toHaveAttribute("list", "d-suggestions");
  await expect(page.locator("#d-suggestions option")).toHaveCount(2);
  await expect(page.locator("[draggable], .fa-grip-lines")).toHaveCount(0);
  await expect(page.locator("[data-list-inherit]")).toHaveCount(0);
  await expect(page.locator('[data-action="addRow"]')).toHaveText("+ Add to Materials");
  await expect(page.locator('[data-action="saveAndClose"]')).toHaveText("Save");
  await expect(page.locator('[data-action="cancelDialog"]')).toHaveText("Cancel");

  // An Action's set, inherited: the rows give way to what it inherits.
  await page.setContent(dialog({ inheritLabel: "Inherit Materials", inheriting: true, inactiveText: "Inherited: Silver" }));
  await expect(page.getByLabel("Inherit Materials")).toBeChecked();
  await expect(page.locator("[data-list-inactive]")).toHaveText("Inherited: Silver");
  await expect(page.locator('li[data-index], [data-action="addRow"]')).toHaveCount(0);
  await page.setContent(dialog({ inheritLabel: "Inherit Materials", rows: [] }));
  await expect(page.getByLabel("Inherit Materials")).not.toBeChecked();
  await expect(page.locator("li.empty-state")).toHaveText("None");

  // Tags keep their order: the same editor, with grips.
  await page.setContent(dialog({ orderable: true, rows: ["a", "b"] }));
  await expect(page.locator("li[draggable] .fa-grip-lines")).toHaveCount(2);
});
