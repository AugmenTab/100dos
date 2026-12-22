// The response dialog and response card (Phase 19.7), rendered from the
// production templates and language with the integrated studies' Auto (9)
// example: rows in firing order, TNs, Taken, projections, the picker for
// mixed methods, and the card at the chat widths. Opening, rolling and
// posting are the live tier's.
import { type Page, expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { responseCardView, responseSource } from "../../src/module/chat/response-card-view.js";
import { SABLE, autoSnapshot, method, sable, scriptedDice } from "../../src/module/execution/response-test-fixtures.js";
import { type DisplayMethod, responseView } from "../../src/module/execution/response-use-view.js";
import type { NoteRow } from "../../src/module/test-resolution/conditionals.js";
import { initialDrafts, rollResponses, rowFacts } from "../../src/module/execution/responses.js";

const text = { localize: (key: string) => formatLang(key), format: formatLang, number: (value: number) => String(value) };
const evade: DisplayMethod = { ...method("evade", 74), label: "Evade", short: "AGI" };
const parry: DisplayMethod = { ...method("parry", 65), label: "Parry", short: "WFM" };

function dialogView(methods: DisplayMethod[], open: number | null = null, notes: NoteRow[] = []) {
  const snapshot = autoSnapshot();
  const defender = sable();
  const drafts = initialDrafts(snapshot, defender, "evade").map((d) => (d.test === 3 ? { ...d, method: methods.length > 1 ? "parry" : "evade" } : d));
  return responseView(
    {
      snapshot,
      defenders: snapshot.recipients.map((ref) => ({ ref, label: ref.name })),
      defender,
      methods,
      drafts,
      notes,
      situational: 0,
      open,
      mode: "public",
      modeOptions: [{ value: "public", label: "Public Roll" }, { value: "gm", label: "Private GM Roll" }],
      testUsing: methods.length === 1 ? [{ value: "evasion-agi", label: "Evasion (AGI)", selected: true }] : null,
      educations: null,
    },
    text,
  );
}

async function renderDialog(page: Page, view: ReturnType<typeof dialogView>, width = 840): Promise<void> {
  await page.setViewportSize({ width, height: 1400 });
  await page.setContent(renderPage("actors/dialogs/response.hbs", { dialogId: "r", view }, { wrapperClass: "dos100 foundation-dialog" }));
}

test("Evade dialog: every Test in firing order, Sable's hits checked, TNs with penalties, Taken and projections", async ({ page }) => {
  await renderDialog(page, dialogView([evade], 7));
  const rows = page.locator("[data-response-row]");
  await expect(rows).toHaveCount(9);
  await expect(page.locator("[data-row-select]:checked")).toHaveCount(5);
  await expect(page.locator("[data-response-tn]")).toHaveText(["74", "64", "54", "44", "34"]);
  await expect(page.locator("[data-response-row='4'] [data-result]").first()).toHaveText("Critical Hit");
  await expect(page.locator("[data-response-row='2'] em")).toHaveText("Left Arm");
  await expect(page.locator("[data-response-row='2'] [data-taken]")).toHaveAttribute("data-possible", "");
  // #3 lands after #1's earlier Evasion succeeded: the shield takes 10 more, then Wounds.
  await expect(page.locator("[data-response-row='1'] [data-taken]")).toContainText("10");
  await expect(page.locator("[data-scenario]")).toHaveCount(3);
  await expect(page.locator("[data-scenario='0']")).toContainText("Before this attack");
  await expect(page.locator("[data-scenario='1'] strong")).toHaveText("All Evasions Fail");
  await expect(page.locator("[data-response-roll]")).toHaveText("Roll 5 Evasions");
  await expect(page.locator("[data-response-roll]")).toBeEnabled();
  // The open row's corrections.
  await expect(page.locator("select[name='rowTarget'] option:checked")).toHaveText("Marine");
  await expect(page.locator("[data-response-line] span").first()).toHaveText("Original Target · Marine");
  const tip = await page.locator("[data-response-row='1'] [data-taken]").getAttribute("data-tooltip-html");
  expect(tip).toContain("Effective DR");
});

test("mixed melee methods: a picker per row, the bulk select reads Mixed, a Parry after a Parry shows its range", async ({ page }) => {
  const methods = [evade, parry];
  const view = dialogView(methods);
  await renderDialog(page, view);
  await expect(page.locator("[data-response-row='3'] button[aria-pressed='true']")).toHaveText("Parry");
  await expect(page.locator("select[name='bulk'] option:checked")).toHaveText("Mixed Responses");
  await expect(page.locator("[data-response-rule]")).toContainText("Parry TN ranges");
  await expect(page.locator("[data-response-notes]")).toHaveCount(0);
  // A Conditional chosen for AGI Tests: each Evade TN has it, the Parry's
  // doesn't, and the notes fit the form.
  const quick = [{ key: "quick:a", source: "Quick", text: "While unencumbered and aware of the attacker before the first shot is fired", value: "+10", selected: true }, { key: "quick:b", source: "Quick", text: "Never while prone.", value: null, selected: false }];
  await renderDialog(page, dialogView([{ ...evade, conditionals: [{ label: "Quick", value: 10, key: "quick:a", itemId: "quick" }] }, parry], null, quick));
  await expect(page.locator("[data-response-base]").first()).toHaveAttribute("aria-label", "Evade · AGI 84");
  await expect(page.locator("[data-response-tn]")).toHaveText(["84", "55", "64", "54", "44"]);
  expect(await page.locator("[data-response-tn]").first().getAttribute("data-tooltip-html")).toMatch(/Quick.*\+10/);
  expect(await page.locator("[data-response-tn]").nth(1).getAttribute("data-tooltip-html")).not.toContain("Quick");
  await expect(page.locator("[data-response-notes]").getByRole("checkbox")).toBeChecked();
  await expect(page.locator("[data-response-notes] li")).toHaveCount(2);
  expect(await page.locator("form").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  // Nothing selected: Roll is disabled.
  await renderDialog(page, { ...view, canRoll: false, rollLabel: "Roll 0 Responses" });
  await expect(page.locator("[data-response-roll]")).toBeDisabled();
});

test("response card at 280, 340 and 420 px: attempts, Unopposed, Missed and what remains, no overflow", async ({ page }) => {
  const snapshot = autoSnapshot();
  const defender = sable();
  const drafts = initialDrafts(snapshot, defender, "evade").map((d) => (d.test === 3 ? { ...d, selected: false } : d.test === 4 ? { ...d, location: "head" } : d));
  const rows = await rollResponses(snapshot, drafts.map((d) => rowFacts(snapshot, d, defender)), drafts, new Map([["evade", evade]]), 0, scriptedDice([10, 50, 40, 99]));
  const flag = { version: 1 as const, id: "r1", source: responseSource("m1", snapshot), defender: defender.ref, mode: "public", situational: 0, names: { [SABLE]: "Sable-127" }, rows };
  const view = { ...responseCardView(flag, 5, "Public Roll", text), deliveries: [] };
  for (const width of [280, 340, 420]) {
    await page.setViewportSize({ width: width + 32, height: 1400 });
    await page.setContent(renderPage("chat/response-card.hbs", view));
    const card = page.locator("details[data-response-card]");
    await expect(card.locator("summary strong").first()).toHaveText("Evade × 4");
    await expect(card.locator("[data-response-row]")).toHaveCount(4);
    await expect(card.locator("[data-response-unopposed]")).toContainText("#3 · 21 Dmg");
    await expect(card.locator("[data-response-missed]")).toHaveText("Missed · #2, #8");
    await expect(card.locator("[data-response-remain]")).toHaveText("4 Hits Remain · #3, #4, #6, #9");
    const overflow = await card.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, `overflow at ${width}`).toBeLessThanOrEqual(1);
  }
  // A row expands, by keyboard, for its arithmetic and why.
  await page.locator("[data-response-row='4'] > summary").press("Enter");
  await expect(page.locator("[data-response-row='4']")).toHaveAttribute("open", "");
  await expect(page.locator("[data-response-row='4'] em")).toHaveText("Only a Critical Success opposes a critical hit.");
});
