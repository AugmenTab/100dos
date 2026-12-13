// Lightweight-tier counterparts of 6 of the 10 originally-classified
// portable Ledgers tests (5 unique titles, since XP and Finances share
// identical test names in the real-Foundry file — see
// .local/analysis-foundry-dependency-classification.md's note on that).
// NOT migrated: "summary fields and ledger rows render from schema data;
// an unresolved recorder falls back to a neutral label" (both XP and
// Finances versions) — recordedByName is a precomputed fallback
// resolution (see support/ledgers-context.ts), a private computation this
// harness doesn't reproduce; hand-feeding an already-resolved value would
// make the fallback assertion vacuous. Both stay real-Foundry.
import { expect, test } from "@playwright/test";
import { buildFinancesContext, buildXpContext, type LedgerRowFixture } from "./support/ledgers-context.js";
import { renderPage } from "./support/render.js";

function renderXp(overrides: Parameters<typeof buildXpContext>[0] = {}): string {
  return renderPage("actors/pc/record/xp.hbs", buildXpContext(overrides), { wrapperClass: "pc-sheet-body" });
}

function renderFinances(overrides: Parameters<typeof buildFinancesContext>[0] = {}): string {
  return renderPage("actors/pc/record/finances.hbs", buildFinancesContext(overrides), { wrapperClass: "pc-sheet-body" });
}

test.describe("XP ledger page", () => {
  test("the action column has no textual header and carries labeled Add/Delete icon controls", async ({ page }) => {
    await page.setContent(renderXp({ xpLedger: [{ type: "purchase", description: "Strength Advancement", value: 50 }] }));

    const actionHeader = page.locator("thead th").last();
    await expect(actionHeader).toHaveText("");
    await expect(actionHeader.locator('button.icon-button')).toHaveAttribute("aria-label", "Add XP Transaction");

    const deleteControl = page.locator("tbody tr").first().locator('button.icon-button');
    await expect(deleteControl).toHaveAttribute("aria-label", "Delete transaction: Strength Advancement");
  });

  test("an empty ledger still shows the summary, headings, Add control, and an intentional empty state", async ({ page }) => {
    await page.setContent(renderXp());

    await expect(page.locator(".simple-stat-table")).toBeVisible();
    await expect(page.locator('thead button.icon-button')).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator(".dense-table-empty-state")).toHaveText("No XP transactions recorded yet.");
  });
});

test.describe("Finances ledger page", () => {
  test("the action column has no textual header and carries labeled Add/Delete icon controls", async ({ page }) => {
    await page.setContent(renderFinances({ financesLedger: [{ type: "purchase", description: "Battle Rifle", value: 600 }] }));

    const actionHeader = page.locator("thead th").last();
    await expect(actionHeader).toHaveText("");
    await expect(actionHeader.locator('button.icon-button')).toHaveAttribute("aria-label", "Add Finance Transaction");

    const deleteControl = page.locator("tbody tr").first().locator('button.icon-button');
    await expect(deleteControl).toHaveAttribute("aria-label", "Delete transaction: Battle Rifle");
  });

  test("an empty ledger still shows the summary, headings, Add control, and an intentional empty state", async ({ page }) => {
    await page.setContent(renderFinances());

    await expect(page.locator(".simple-stat-table")).toBeVisible();
    await expect(page.locator('thead button.icon-button')).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator(".dense-table-empty-state")).toHaveText("No finance transactions recorded yet.");
  });

  test("values render as locale-formatted numbers with no currency symbol", async ({ page }) => {
    await page.setContent(renderFinances({ financesLedger: [{ type: "income", description: "Payment", value: 2500000 }] }));
    await expect(page.locator("tbody tr").first().locator("td.dense-table-value")).toHaveText("2,500,000");
  });
});

test("both Add controls open the transaction dialog for their own ledger, and an undeterminable Tier reads as a dash", async ({ page }) => {
  await page.setContent(renderXp({ xp: { earned: 2 ** 60, spent: 0, available: 2 ** 60, tier: null } }));
  await expect(page.locator('thead [data-action="addLedgerTransaction"]')).toHaveAttribute("data-ledger", "xp");
  await expect(page.locator(".simple-stat-table > div > div").nth(3)).toContainText("—");
  await page.setContent(renderFinances());
  await expect(page.locator('thead [data-action="addLedgerTransaction"]')).toHaveAttribute("data-ledger", "finances");
});

test("the transaction dialog offers the ledger's types, a description, and a whole positive amount", async ({ page }) => {
  const context = {
    kind: "finances",
    types: [
      { value: "income", label: "Income" },
      { value: "purchase", label: "Purchase" },
    ],
    selectedType: "income",
  };
  await page.setContent(renderPage("actors/dialogs/ledger-transaction.hbs", context, { wrapperClass: "ability-acquisition-dialog" }));
  await page.addStyleTag({ content: ".ability-acquisition-dialog { width: 400px; }" });
  await expect(page.locator('select[name="type"] option')).toHaveText(["Income", "Purchase"]);
  await expect(page.locator('select[name="type"]')).toHaveValue("income");
  await expect(page.locator('input[name="description"]')).toHaveValue("");
  const amount = page.locator('input[name="value"]');
  await expect(amount).toHaveAttribute("min", "1");
  await expect(amount).toHaveAttribute("step", "1");
  await expect(page.locator("label")).toHaveText(["Type", "Description", "Value"]);
  await expect(page.locator('button[data-action="record"]')).toHaveText("Record");
  await expect(page.locator('button[data-action="cancelDialog"]')).toHaveText("Cancel");

  // Like every modal: side by side at the bottom right, sized to their labels.
  const record = (await page.locator('button[data-action="record"]').boundingBox())!;
  const cancel = (await page.locator('button[data-action="cancelDialog"]').boundingBox())!;
  const row = (await page.locator(".ability-acquisition-buttons").boundingBox())!;
  expect(Math.abs(record.y - cancel.y)).toBeLessThan(2);
  expect(record.x).toBeLessThan(cancel.x);
  expect(row.x + row.width - (cancel.x + cancel.width)).toBeLessThan(2);
  expect(record.width + cancel.width).toBeLessThan(row.width / 2);
});

test("XP and Finances ledgers remain usable, without whole-sheet overflow, at representative sheet widths", async ({ page }) => {
  const xpRow: LedgerRowFixture = { type: "reward", description: "Completed Investigation", value: 100 };
  const financesRow: LedgerRowFixture = { type: "income", description: "Mission Payment", value: 1000 };

  for (const width of [1000, 720, 360]) {
    for (const [html] of [
      [renderXp({ xpLedger: [xpRow] })],
      [renderFinances({ financesLedger: [financesRow] })],
    ]) {
      await page.setContent(html);
      await page.setViewportSize({ width, height: 2000 });
      const wrapBox = await page.locator(".dense-table-wrap").boundingBox();
      expect(wrapBox).not.toBeNull();
      expect(wrapBox!.width).toBeLessThanOrEqual(width + 1);
    }
  }
});
