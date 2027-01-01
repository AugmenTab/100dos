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
import { inPcShell, reachable, stackGeometry } from "./support/sheet-shell.js";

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
    // Delete names its own ledger and transaction, whatever the shown order.
    await expect(deleteControl).toHaveAttribute("data-action", "deleteLedgerTransaction");
    await expect(deleteControl).toHaveAttribute("data-ledger", "xp");
    await expect(deleteControl).toHaveAttribute("data-entry-id", /.+/);
  });

  test("an empty ledger still shows the summary, headings, Add control, and an intentional empty state", async ({ page }) => {
    await page.setContent(renderXp());

    await expect(page.locator(".simple-stat-table")).toBeVisible();
    await expect(page.locator('thead [data-action="addLedgerTransaction"]')).toBeVisible();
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
    await expect(deleteControl).toHaveAttribute("data-action", "deleteLedgerTransaction");
    await expect(deleteControl).toHaveAttribute("data-ledger", "finances");
  });

  test("an empty ledger still shows the summary, headings, Add control, and an intentional empty state", async ({ page }) => {
    await page.setContent(renderFinances());

    await expect(page.locator(".simple-stat-table")).toBeVisible();
    await expect(page.locator('thead [data-action="addLedgerTransaction"]')).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator(".dense-table-empty-state")).toHaveText("No finance transactions recorded yet.");
  });

  test("values render as locale-formatted numbers with no currency symbol", async ({ page }) => {
    await page.setContent(renderFinances({ financesLedger: [{ type: "income", description: "Payment", value: 2500000 }] }));
    await expect(page.locator("tbody tr").first().locator("td.dense-table-value")).toHaveText("2,500,000");
  });
});

test("both Add controls open the transaction dialog for their own ledger, and an undeterminable Tier reads as a dash", async ({ page }) => {
  await page.setContent(renderXp({ xp: { earned: 0, spent: 2 ** 60, available: -(2 ** 60), tier: null } }));
  await expect(page.locator('thead [data-action="addLedgerTransaction"]')).toHaveAttribute("data-ledger", "xp");
  await expect(page.locator(".simple-stat-table > div > div").nth(3)).toContainText("—");
  await page.setContent(renderFinances());
  await expect(page.locator('thead [data-action="addLedgerTransaction"]')).toHaveAttribute("data-ledger", "finances");
});

test("each ledger's Game Date header carries a small order triangle on the label's line, explaining the current order", async ({ page }) => {
  for (const [html, ledger] of [
    [(order: "oldest" | "newest") => renderXp({ order }), "xp"],
    [(order: "oldest" | "newest") => renderFinances({ order }), "finances"],
  ] as const) {
    await page.setContent(html("oldest"));
    const gameDate = page.locator("thead th").nth(3);
    const toggle = gameDate.locator('[data-action="toggleLedgerOrder"]');
    await expect(toggle).toHaveAttribute("data-ledger", ledger);
    await expect(toggle).toHaveClass(/icon-button/);
    await expect(gameDate).toHaveAttribute("aria-sort", "ascending");
    await expect(toggle.locator("i")).toHaveClass(/fa-caret-up/);
    await expect(toggle).toHaveAttribute("data-tooltip", "Oldest first (as recorded). Click for newest first.");
    await expect(gameDate).toContainText("Game Date");

    // The triangle sits beside the label in the label's own text: one line,
    // the label on its neighbours' line, the toggle no taller than the text.
    const geometry = await page.locator("thead tr").evaluate((row) => {
      const textBox = (th: Element) => {
        const text = Array.from(th.childNodes).find((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())!;
        const range = document.createRange();
        range.selectNodeContents(text);
        return range.getClientRects();
      };
      const cells = Array.from(row.querySelectorAll("th"));
      const label = textBox(cells[3]!);
      return {
        labelLines: label.length,
        labelTop: label[0]!.top,
        neighbourTop: textBox(cells[0]!)[0]!.top,
        toggleHeight: cells[3]!.querySelector("button")!.getBoundingClientRect().height,
        labelHeight: label[0]!.height,
        cellHeights: cells.map((cell) => cell.getBoundingClientRect().height),
      };
    });
    expect(geometry.labelLines).toBe(1);
    expect(Math.abs(geometry.labelTop - geometry.neighbourTop)).toBeLessThan(0.5);
    expect(geometry.toggleHeight).toBeLessThanOrEqual(geometry.labelHeight + 0.5);
    expect(new Set(geometry.cellHeights).size).toBe(1);

    await page.setContent(html("newest"));
    await expect(gameDate).toHaveAttribute("aria-sort", "descending");
    await expect(toggle.locator("i")).toHaveClass(/fa-caret-down/);
    await expect(toggle).toHaveAttribute("aria-label", "Newest first. Click for oldest first (as recorded).");
  }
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

// In the sheet's own Record shell (support/sheet-shell.ts): a long ledger
// scrolls the Record content, never crushing the summary over it, whose
// values stay whole and spaced from the ledger by the one standard gap.
for (const size of [{ width: 800, height: 700 }, { width: 560, height: 420 }]) {
  test(`at ${size.width}×${size.height}, a short or long XP or Finances ledger keeps its summary whole and its last row reachable`, async ({ page }) => {
    await page.setViewportSize({ width: size.width + 40, height: size.height + 40 });
    const rows = (count: number): LedgerRowFixture[] => Array.from({ length: count }, (_, i) => ({ type: "reward", description: `Entry ${i + 1}`, value: i + 1 }));
    const ledgers = [
      { tab: "[data-tab='xp']", html: (count: number) => renderXp({ xp: { earned: 1234567, spent: 1000, available: 1233567, tier: 4 }, xpLedger: rows(count) }) },
      { tab: "[data-tab='finances']", html: (count: number) => renderFinances({ finances: { received: 2500000, spent: 1000, available: 2499000 }, financesLedger: rows(count).map((row) => ({ ...row, type: "income" })) }) },
    ];
    for (const { tab, html } of ledgers) {
      await page.setContent(inPcShell(html(1), size, "record"));
      const short = await stackGeometry(page, tab);
      await page.setContent(inPcShell(html(60), size, "record"));
      const long = await stackGeometry(page, tab);

      for (const geometry of [long, short]) {
        expect(geometry.blocks.map((block) => block.name)).toEqual(["simple-stat-table", "dense-table-wrap"]);
        expect(geometry.blocks.filter((block) => block.crushed)).toEqual([]);
        // One standard gap, not the stack's plus a margin of its own.
        expect(geometry.gaps[0]).toBeCloseTo(8, 0);
        for (const overflow of geometry.horizontal) expect(overflow).toBeLessThanOrEqual(1);
      }
      // The summary keeps its height however long the ledger.
      expect(long.blocks[0]!.height).toBeCloseTo(short.blocks[0]!.height, 0);
      // Every summary value is whole inside it.
      const summary = (await page.locator(`${tab} .simple-stat-table`).boundingBox())!;
      for (const value of await page.locator(`${tab} .simple-stat-table > div > div > span`).all()) {
        const box = (await value.boundingBox())!;
        expect(box.height).toBeGreaterThan(0);
        expect(box.y + box.height).toBeLessThanOrEqual(summary.y + summary.height + 1);
      }
      // The Record content is the one scroll; nothing nests another.
      expect(short.scrolling).toEqual([]);
      expect(long.scrolling).toEqual(["record-tab-content"]);
      // The navigation stays put, and the last row's control is reachable.
      const nav = (await page.locator("nav.record-tabs").boundingBox())!;
      await page.locator(".record-tab-content").evaluate((el) => el.scrollTo(0, el.scrollHeight));
      expect((await page.locator("nav.record-tabs").boundingBox())!.y).toBeCloseTo(nav.y, 0);
      expect(await reachable(page, `${tab} tbody tr:last-child button`)).toBe(true);
    }
  });
}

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
