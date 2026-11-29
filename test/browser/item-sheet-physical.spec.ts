// The shared physical fields as Item sheets render them: authored unit
// values are inputs; derived and assembled figures are read-only.
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";

function physical(system: Record<string, unknown>, flags: { quantityEditable?: boolean; hasAssembled?: boolean }): string {
  return renderPage("items/physical-fields.hbs", { sheetId: "s", item: { system }, ...flags });
}

const weight = (base: number, quantity = 1) => ({
  actual: { base, each: base, total: base * quantity },
  felt: { base, each: base, total: base * quantity },
});

test("a stack shows its authored unit price and its derived total value", async ({ page }) => {
  await page.setContent(physical({ quantity: 50, weight: weight(0.01, 50), price: { base: 2, each: 2, total: 100 } }, { quantityEditable: true }));
  await expect(page.locator('input[name="system.price.base"]')).toHaveValue("2");
  await expect(page.locator("[data-price-total]")).toHaveText("100");
});

test("a non-stacking assembled Item shows no stack total, only its assembled figures", async ({ page }) => {
  await page.setContent(physical({ weight: { ...weight(3), assembled: 3.5 }, price: { base: 100, each: 100, total: 100, assembled: 116 } }, { hasAssembled: true }));
  await expect(page.locator("[data-price-total]")).toHaveCount(0);
  await expect(page.locator("[data-assembled-summary]")).toContainText("116");
});
