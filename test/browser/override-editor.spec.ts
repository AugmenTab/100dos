// Browser-tier layout of the typed Overrides editor, rendered from the
// same context its dialog builds (override-editor-dialog.ts), at the
// dialog's own width. Saving and cancelling need Foundry and are e2e
// (item-sheet-weapon-action.spec.ts).
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { overrideEditorContext } from "../../src/module/sheets/items/override-editor-context.js";

// The dialog's position.width, less its .window-content padding.
const CONTENT_WIDTH = 640 - 2 * 12;

const delivered = [{ id: "d1", name: "Traced", img: "", triggerKey: "DOS100.delivery.trigger.hit", response: "", recipientKey: "DOS100.delivery.recipient.target", duration: "Default", durationDetail: "" }];

function editor(scope: "attack" | "damage", takes?: { damage: boolean; range: boolean }): string {
  const overrides = { pierce: { type: "add" as const, value: "2" }, damageTypes: ["piercing" as const] };
  return renderPage("items/dialogs/override-editor.hbs", { editor: overrideEditorContext(overrides, scope, (key) => key, takes), deliveries: scope === "attack" ? { rows: delivered, emptyKey: "DOS100.overrides.editor.effectsEmpty", hintKey: "DOS100.overrides.editor.effectsHint" } : null }, { wrapperClass: "override-editor-dialog" });
}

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

test("Delivered Effects have a table of their own, not an override's Value cell", async ({ page }) => {
  await page.setContent(editor("attack"));
  await page.addStyleTag({ content: `.override-editor-dialog { width: ${CONTENT_WIDTH}px; }` });
  const zone = page.locator("[data-override-deliveries] [data-drop-zone='delivery']");
  await expect(zone.locator("tr[data-delivery-id]")).toContainText("Traced");
  await expect(zone.locator("thead th")).toHaveText(["Delivered Effects", "Trigger", "Recipient", "Duration", ""]);
  await expect(page.locator("[data-override-target] [data-delivery-id], td [data-drop-zone]")).toHaveCount(0);
  const [box, table] = [await zone.boundingBox(), await page.locator(".dos100-override-editor > table").boundingBox()];
  expect(Math.abs(box!.width - table!.width)).toBeLessThan(2);

  await page.setContent(editor("damage"));
  await expect(page.locator("[data-override-deliveries]")).toHaveCount(0);
});

test("a known Attack is offered only what it takes: no range without an Optimal Range, no damage when it deals none", async ({ page }) => {
  const targets = () => page.locator("[data-override-target]").evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset["overrideTarget"]));
  await page.setContent(editor("attack", { damage: true, range: false }));
  expect(await targets()).toEqual(["dice.count", "baseDamage", "pierce", "specialDamage", "toHit"]);
  await expect(page.locator("[data-override-die]")).toHaveCount(1);
  await page.setContent(editor("attack", { damage: false, range: true }));
  expect(await targets()).toEqual(["toHit", "range.min", "range.max"]);
  await expect(page.locator("[data-override-die], [data-override-damage-type]")).toHaveCount(0);
  await expect(page.locator("[data-action='editOverrideSpecialRules']")).toHaveCount(1);
});
