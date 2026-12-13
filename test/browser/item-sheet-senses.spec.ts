// Browser-tier coverage for Sense authoring: an Item's Senses table (from
// the real senseRows) and the Sense Builder's form. Saving, the Change
// editor round trip and the stale selection's clearing need Foundry and
// are e2e.
import { expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { blankSense } from "../../src/module/sense.js";
import { senseRows } from "../../src/module/sheets/items/sense-context.js";

const localize = (key: string) => formatLang(key);

test("the Item's Senses table lists each Sense with its activation and capabilities, or says there are none", async ({ page }) => {
  const visr = { ...blankSense("s1", "VISR"), activation: "selectable" as const, vision: { mode: "lightAmplification" as const, range: "30" } };
  const rows = senseRows([visr, blankSense("s2", "Keen Smell")], localize);
  await page.setContent(renderPage("items/shell/senses.hbs", { senses: rows }));
  const table = page.locator("[data-item-senses] table");
  await expect(table.locator("caption")).toHaveText("Senses");
  await expect(table.locator('thead [data-action="addSense"]')).toHaveAttribute("aria-label", "Add Sense");
  await expect(table.locator('tbody tr[data-sense-id="s1"] td').nth(1)).toHaveText("Selectable");
  await expect(table.locator('tbody tr[data-sense-id="s1"] td').nth(2)).toHaveText("Light Amplification");
  await expect(table.locator('tbody tr[data-sense-id="s2"] td').nth(2)).toHaveText("Descriptive");
  await expect(table.getByRole("button", { name: "Edit VISR" })).toHaveAttribute("data-action", "editSense");
  await expect(table.getByRole("button", { name: "Delete Keen Smell" })).toHaveAttribute("data-sense-id", "s2");

  await page.setContent(renderPage("items/shell/senses.hbs", { senses: [] }));
  await expect(page.locator(".dense-table-empty-state")).toHaveText("No Senses granted.");
});

test("the Sense Builder has vision, detection rows and the Sense's own Changes", async ({ page }) => {
  const options = (values: string[], selected: string) => values.map((value) => ({ value, label: value, selected: value === selected }));
  await page.setContent(
    renderPage(
      "items/dialogs/sense-builder.hbs",
      {
        sheetId: "builder",
        sense: { name: "VISR", description: "Night vision." },
        activations: options(["passive", "selectable"], "selectable"),
        hasVision: true,
        visionModes: options(["darkvision", "lightAmplification"], "lightAmplification"),
        visionRange: "30",
        detection: [
          { id: "d1", rangeText: "", modes: options(["general", "tremor", "invisibility"], "tremor"), obstructions: options(["respectWalls", "ignoreWalls"], "ignoreWalls"), resolutions: options(["presence", "full"], "presence") },
        ],
        computed: [{ id: "c1", kind: "computed", targetLabel: "Perception", detail: "+ 10" }],
        conditional: [],
      },
      { partials: ["items/dialogs/sense-change-row.hbs"] },
    ),
  );
  await expect(page.getByLabel("Name")).toHaveValue("VISR");
  // The description fills its field, as wide as the Name beside the same label column.
  const name = (await page.getByLabel("Name").boundingBox())!;
  const description = (await page.getByLabel("Description").boundingBox())!;
  expect(Math.abs(description.width - name.width)).toBeLessThan(2);
  await expect(page.getByLabel("Activation")).toHaveValue("selectable");
  await expect(page.getByLabel("Environmental vision")).toBeChecked();
  await expect(page.getByLabel("Vision mode")).toHaveValue("lightAmplification");
  const detection = page.locator('[data-sense-detection] tr[data-detection-id="d1"]');
  await expect(detection.locator('select[name="detection.d1.mode"]')).toHaveValue("tremor");
  await expect(detection.locator('input[name="detection.d1.range"]')).toHaveAttribute("placeholder", "No limit");
  await expect(page.locator('[data-sense-detection] thead [data-action="addDetection"]')).toHaveCount(1);
  // Which behaviours reach the canvas is stated, not implied.
  await expect(page.locator("[data-detection-automation]")).toContainText("only behaviours that reveal Full detail are applied");
  const changes = page.locator("[data-sense-changes] tbody tr");
  await expect(changes).toHaveCount(1);
  await expect(changes.locator("td").nth(0)).toHaveText("Perception");
  await expect(changes.locator('[data-action="editSenseChange"]')).toHaveAttribute("data-kind", "computed");
  await expect(page.locator('[data-sense-changes] thead [data-action="addSenseChange"]')).toHaveCount(2);
});
