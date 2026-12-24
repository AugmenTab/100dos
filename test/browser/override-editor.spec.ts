// Browser-tier layout of the typed Overrides editor, rendered from the
// same context its dialog builds (override-editor-dialog.ts), at the
// dialog's own width. Saving and cancelling need Foundry and are e2e
// (item-sheet-weapon-action.spec.ts).
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { editorText } from "./support/action-context.js";
import { deliveryRows } from "../../src/module/sheets/items/action-editor-context.js";
import { overrideEditorContext } from "../../src/module/sheets/items/override-editor-context.js";

// The dialog's position.width, less its .window-content padding.
const CONTENT_WIDTH = 640 - 2 * 12;

function editor(scope: "attack" | "damage"): string {
  const overrides = { pierce: { type: "add" as const, value: "2" }, damageTypes: ["piercing" as const] };
  const delivery = { id: "d1", effect: { uuid: "Item.traced", name: "Traced", img: "icons/svg/daze.svg" }, recipient: "target" as const, trigger: "hit" as const, responseId: null, duration: { choice: "round" as const, amount: "1", expiration: "startOfTurn" as const, anchor: "user" as const } };
  const deliveries = scope === "attack" ? { rows: deliveryRows([delivery], [], editorText), hint: "Each round delivers." } : null;
  return renderPage("items/dialogs/override-editor.hbs", { editor: overrideEditorContext(overrides, scope, (key) => key), deliveries }, { wrapperClass: "override-editor-dialog" });
}

test("delivered Effects are their own drop table beneath the overrides, every setting readable, and only for an Attack", async ({ page }) => {
  await page.setContent(editor("attack"));
  await page.addStyleTag({ content: `.override-editor-dialog { width: ${CONTENT_WIDTH}px; }` });
  const zone = page.locator("[data-drop-zone='delivery']");
  await expect(page.locator("[data-override-target] [data-delivery-id], td [data-drop-zone]")).toHaveCount(0);
  await expect(zone.locator("tr[data-delivery-id]")).toContainText("Traced");
  await expect(zone.locator("tr[data-delivery-id]")).toContainText("On Hit");
  await expect(zone.locator("tr[data-delivery-id]")).toContainText("1 Round Start of Turn · User");
  await expect(zone).toContainText("Drop an Effect here to deliver it. Each round delivers.");
  await expect(zone.locator("select, [data-action='addDelivery']")).toHaveCount(0);
  await expect(zone.getByRole("button", { name: "Edit Traced" })).toBeVisible();
  expect(await zone.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

  await page.setContent(editor("damage"));
  await expect(zone).toHaveCount(0);
});

test("the Override editor fits its dialog, with Save and Cancel side by side", async ({ page }) => {
  await page.setContent(editor("attack"));
  await page.addStyleTag({ content: `.override-editor-dialog { width: ${CONTENT_WIDTH}px; }` });

  const root = page.locator(".dos100-override-editor");
  const overflow = await root.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  const cancel = await page.locator('[data-action="cancelDialog"]').boundingBox();
  const save = await page.locator('[data-action="saveOverrides"]').boundingBox();
  expect(Math.abs(cancel!.y - save!.y)).toBeLessThan(2);
  expect(save!.x).toBeLessThan(cancel!.x);

  // Each numeric row's operation and value are side by side and usable.
  const pierce = page.locator('[data-override-target="pierce"]');
  const select = await pierce.locator("select").boundingBox();
  const input = await pierce.locator("input").boundingBox();
  expect(Math.abs(select!.y - input!.y)).toBeLessThan(4);
  expect(select!.width).toBeGreaterThanOrEqual(90);
  expect(input!.width).toBeGreaterThanOrEqual(150);
});
