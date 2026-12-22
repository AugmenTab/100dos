// The Apply Healing form (Phase 19.9), rendered from the production
// template and language: one shared roll projected on three recipients, one
// per line, an amount that can't apply, and long names in the form's own
// narrow window. Resolving recipients, editing and writing are the live
// tier's.
import { type Page, expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { healingView } from "../../src/module/execution/apply-healing.js";
import type { ResolutionSnapshot, RolledPayload } from "../../src/module/execution/resolution.js";

const text = { localize: (key: string) => formatLang(key), format: formatLang, number: (value: number) => String(value) };
const payload: RolledPayload = { state: "rolled", kind: "healing", formula: "1D10 + 2", original: null, total: 12, dice: [10], die: "d10", base: 2, pierce: 0, types: [], specialDamage: 0 };
const snapshot = { shooter: { tokenUuid: "", actorUuid: "Actor.hayes", name: "Corporal Hayes" }, source: { itemName: "Medkit", actionName: "Treat Wounds" }, payload } as unknown as ResolutionSnapshot;
const recipient = (name: string, value: number, max: number) => ({ ref: { tokenUuid: `Token.${name}`, actorUuid: `Actor.${name}`, name }, wounds: { value, max } });
const party = [recipient("Vale", 43, 58), recipient("Private Okoro", 17, 22), recipient("Corporal Hayes", 24, 24)];

async function render(page: Page, draft: string, recipients = party, width = 420, busy = false): Promise<void> {
  await page.setViewportSize({ width, height: 700 });
  const view = healingView({ snapshot, payload, draft, recipients, omitted: 0 }, text);
  await page.setContent(renderPage("actors/dialogs/apply-healing.hbs", { dialogId: "d", busy, view }, { wrapperClass: "dos100 foundation-dialog" }));
}

test("the rolled 12 on three recipients: each one's Wounds before and after, one per line, ready to apply", async ({ page }) => {
  await render(page, "12");
  await expect(page.locator(".dos100-test-target")).toContainText("Corporal Hayes · Medkit");
  await expect(page.locator("[data-healing-context]")).toHaveText("Treat Wounds · Rolled 12");
  await expect(page.getByLabel("Healing Amount")).toHaveValue("12");
  const rows = page.locator("[data-healing-recipient]");
  await expect(rows.locator("span")).toHaveText(["43 → 55 / 58", "17 → 22 / 22", "24 → 24 / 24"]);
  await expect(rows.locator("small")).toHaveText(["+12", "+5", "+0"]);
  const boxes = await rows.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => [r.left, r.top]));
  expect(new Set(boxes.map(([left]) => left)).size).toBe(1);
  expect(new Set(boxes.map(([, top]) => top)).size).toBe(3);
  await expect(page.locator("[data-healing-reset]")).toBeDisabled();
  await expect(page.locator("[data-healing-hint]")).toBeHidden();
  await expect(page.getByRole("button", { name: "Apply Healing" })).toBeEnabled();
  await render(page, "12", party, 420, true);
  await expect(page.getByRole("button", { name: "Apply Healing" })).toBeDisabled();
});

test("an amount that is invalid or restores nothing says why and can't be applied", async ({ page }) => {
  await render(page, "-3");
  await expect(page.getByLabel("Healing Amount")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("[data-healing-hint]")).toHaveText("Enter a nonnegative whole number.");
  await expect(page.locator("[data-healing-apply]")).toBeDisabled();
  await expect(page.locator("[data-healing-reset]")).toBeEnabled();
  await render(page, "12", [recipient("Corporal Hayes", 24, 24)]);
  await expect(page.locator("[data-healing-hint]")).toHaveText("No Wounds can be restored.");
  await expect(page.locator("[data-healing-apply]")).toBeDisabled();
});

test("long names wrap inside a 340 px window", async ({ page }) => {
  await render(page, "12", [recipient("Petty-Officer-Second-Class-Alexandria-Montgomery-Featherstonehaugh", -5, 40)], 340);
  await expect(page.locator("[data-healing-recipient] span")).toHaveText("-5 → 7 / 40");
  const overflow = await page.locator("form[data-apply-healing]").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
