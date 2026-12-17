// The Ammunition Workbench's rendering, against the same pure context the
// application builds (workbenchContext). Operating it — drag-reorder,
// committing a Refill, Undo — needs Foundry and is covered end to end.
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { ammo, detachable, loaded, magazine, snap, view, weapon } from "../../src/module/inventory/test-fixtures.js";
import { canonicalSnapshot } from "../../src/module/items/ammunition-snapshot.js";
import { workbenchContext } from "../../src/module/sheets/workbench/workbench-context.js";

const fmj = ammo("fmj", "Full Metal Jacket", 20, { abbreviation: "F" });
const tracer = ammo("tr", "Tracer", 1, { abbreviation: "T" });

function render(context: ReturnType<typeof workbenchContext>, lastOperation: { label: string } | null = null): string {
  return renderPage("workbench/ammunition-workbench.hbs", { sheetId: "wb", workbench: context, lastOperation }, { wrapperClass: "ammunition-workbench" });
}

const box = magazine("m", loaded([[fmj, 3]], [[fmj, 1]]), { capacity: 6, name: "Box" });
const draft = [{ key: canonicalSnapshot(snap(fmj)), quantity: 2 }, { key: canonicalSnapshot(snap(tracer)), quantity: 1 }];

test("the pattern editor previews a spare's Refill, its requirements, and where loading stops", async ({ page }) => {
  const v = view({ ammunition: [fmj, tracer], magazines: [box], weapons: [weapon("w", detachable(null))] });
  await page.setContent(render(workbenchContext(v, "m", draft), { label: "Top-Up: Box" }));

  await expect(page.locator("[data-workbench-count]")).toHaveText("3 / 6");
  await expect(page.locator("[data-workbench-sequence]")).toContainText("F ×3");
  await expect(page.locator("tr[data-pattern-row]")).toHaveCount(2);
  await expect(page.locator("[data-workbench-preview] li")).toHaveText(["F ×2", "T ×1", "F ×2"]);
  await expect(page.locator("[data-workbench-stopped]")).toHaveText("Loading stops when Tracer runs out.");
  await expect(page.locator("[data-workbench-required]")).toContainText("Full Metal Jacket");
  await expect(page.locator('[data-action="refill"]')).toBeEnabled();
  await expect(page.locator('[data-action="topUp"]')).toBeEnabled();
  await expect(page.locator('[data-action="undoOperation"]')).toContainText("Undo: Top-Up: Box");
});

test("a draft row whose ammunition is gone says so, selects nothing else, and Refill is refused", async ({ page }) => {
  // The Tracer stock is used up; the draft's second row still names it.
  const v = view({ ammunition: [fmj], magazines: [box], weapons: [weapon("w", detachable(null))] });
  await page.setContent(render(workbenchContext(v, "m", draft)));
  const gone = page.locator('tr[data-pattern-row="1"] select');
  await expect(gone).toHaveAttribute("aria-invalid", "true");
  await expect(gone.locator("option:checked")).toHaveText("No longer available: choose another");
  await expect(gone.locator("option:checked")).toBeDisabled();
  await expect(page.locator('tr[data-pattern-row="0"] select')).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.locator('[data-action="refill"]')).toBeDisabled();
});

test("an installed Magazine's rounds are refused with why; it can be ejected, and others installed", async ({ page }) => {
  const v = view({
    ammunition: [fmj, tracer],
    magazines: [box, magazine("drum", loaded([]), { family: "drum", name: "Drum" })],
    weapons: [weapon("w", detachable("m"))],
  });
  await page.setContent(render(workbenchContext(v, "w", draft)));
  for (const action of ["topUp", "refill", "unload"]) {
    await expect(page.locator(`[data-action="${action}"]`)).toBeDisabled();
    await expect(page.locator(`[data-action="${action}"]`)).toHaveAttribute("data-tooltip", "This Magazine is installed in w. Eject it before changing its rounds.");
  }
  await expect(page.locator('[data-action="ejectMagazine"]')).toBeEnabled();

  // An incompatible Magazine stays listed, with the reason visible.
  const drum = page.locator('[data-magazine-row="drum"]');
  await expect(drum.locator('[data-action="installMagazine"]')).toBeDisabled();
  await expect(drum.locator('[data-action="installMagazine"]')).toHaveText("Swap");
  await expect(page.locator(".dos100-reason-row")).toContainText("Drum isn't an accepted Magazine family for this Weapon.");
});

test("unavailable controls carry their explanation", async ({ page }) => {
  const v = view({ ammunition: [fmj], magazines: [magazine("m", loaded([]))] });
  await page.setContent(render(workbenchContext(v, "m", [])));

  const topUp = page.locator('[data-action="topUp"]');
  await expect(topUp).toBeDisabled();
  await expect(topUp).toHaveAttribute("data-tooltip", "No loading pattern is set. Refill once to set one.");
  await expect(page.locator('[data-action="refill"]')).toHaveAttribute("data-tooltip", "Add at least one row to the loading pattern.");
  await expect(page.locator('[data-action="unload"]')).toHaveAttribute("data-tooltip", "Already empty.");
  await expect(page.locator('[data-action="undoOperation"]')).toHaveCount(0);
});

test("a detachable Weapon with nothing installed says so and offers its compatible Magazines", async ({ page }) => {
  const v = view({ ammunition: [fmj], magazines: [magazine("spare", loaded([[fmj, 5]]), { name: "Spare" })], weapons: [weapon("w", detachable(null))] });
  await page.setContent(render(workbenchContext(v, "w", [])));

  await expect(page.locator("[data-workbench-empty]")).toHaveText("No Magazine is installed. Install one below.");
  await expect(page.locator("[data-pattern-editor]")).toHaveCount(0);
  const install = page.locator('[data-magazine-row="spare"] [data-action="installMagazine"]');
  await expect(install).toBeEnabled();
  await expect(install).toHaveText("Install");
  await expect(page.locator('[data-loose-row="fmj"] [data-loose-quantity]')).toHaveText("20");
});
