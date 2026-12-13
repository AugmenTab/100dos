// Browser-tier coverage for Defense and identity authoring: an Item's
// Defenses table (from the real defenseRows), the Defense Builder's form,
// and the identity pill editor in its own and inherited states. Saving,
// reshaping and the inherit/own round trip need Foundry and are e2e.
import { expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { blankDefense } from "../../src/module/defense.js";
import { defenseRows } from "../../src/module/sheets/items/defense-context.js";
import { identityEditor } from "../../src/module/sheets/identity-editor.js";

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

test("the identity editor lists pills with Remove, adds through an unnamed input, and an inheriting Action shows what it inherits", async ({ page }) => {
  const own = identityEditor("materials", "Materials", ["Silver", "Cold Iron"]);
  await page.setContent(renderPage("items/shell/identity-editor.hbs", { sheetId: "s", editor: own }));
  const editor = page.locator('[data-identity-editor="materials"]');
  await expect(editor.locator("li")).toHaveText(["Silver", "Cold Iron"]);
  await expect(editor.getByRole("button", { name: "Remove Cold Iron" })).toHaveAttribute("data-identity-value", "Cold Iron");
  await expect(editor.locator("input")).not.toHaveAttribute("name");
  await expect(editor.getByRole("button", { name: "Add to Materials" })).toHaveAttribute("data-action", "addIdentity");
  await expect(editor.locator('[data-action="inheritIdentities"]')).toHaveCount(0);

  await page.setContent(renderPage("items/shell/identity-editor.hbs", { sheetId: "s", editor: identityEditor("conditions", "Conditions", [], { suggestions: ["Deafened", "Bleeding Out"] }) }));
  await expect(page.locator("li.dos100-hint")).toHaveText("None");
  await expect(page.locator("datalist option")).toHaveCount(2);

  const inherited = identityEditor("materials", "Materials", [], { inheritable: true, own: false, inheritedText: "Inherited: Silver" });
  await page.setContent(renderPage("items/shell/identity-editor.hbs", { sheetId: "s", editor: inherited }));
  await expect(page.locator(".dos100-hint")).toHaveText("Inherited: Silver");
  await expect(page.getByRole("button", { name: "Author this attack's own Materials" })).toHaveAttribute("data-action", "ownIdentities");
  await expect(page.locator("input")).toHaveCount(0);
  await page.setContent(renderPage("items/shell/identity-editor.hbs", { sheetId: "s", editor: { ...inherited, own: true } }));
  await expect(page.getByRole("button", { name: "Inherit Materials again" })).toHaveAttribute("data-action", "inheritIdentities");
});
