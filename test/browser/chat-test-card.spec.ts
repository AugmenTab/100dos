// The Test card's own rendering (templates/chat/test-card.hbs, built by
// chat/test-card-view.ts, styled by components/chat-card.less): the single
// and multiple layouts, roll formatting, tooltips' content, escaping, the
// disclosure and narrow chat widths. Rolling, posting, visibility and
// recipients are the live tier's (test/e2e/test-rolls.spec.ts).
import { type Page, expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { initiativeCardView, testCardView } from "../../src/module/chat/test-card-view.js";
import type { TestResult, TestSnapshot } from "../../src/module/test-resolution/resolve.js";
import { classifyRoll } from "../../src/module/test-resolution/rules.js";

const text = { localize: (key: string) => formatLang(key), format: formatLang, number: (value: number) => String(value) };

function results(targets: number[], rolls: number[], modifier: number): TestResult[] {
  return targets.map((target, i) => ({ index: i + 1, roll: rolls[i]!, target, stacking: target - targets[0]!, ...classifyRoll(target, rolls[i]!, modifier) }));
}

const INVESTIGATION: TestSnapshot = {
  version: 1,
  entry: { kind: "skill", identifier: "investigation" },
  kind: "skill",
  characteristic: "int",
  skill: "investigation",
  skillName: "Investigation",
  education: null,
  educationName: null,
  characteristicModifier: 3,
  difficulty: "challenging",
  situational: 0,
  mythic: 0,
  step: 0,
  contributions: [
    { label: "Intellect", value: 33 },
    { label: "+20", value: 20 },
  ],
  notes: [],
  results: results([53], [32], 3),
};

const NINE_TARGETS = [84, 74, 64, 54, 44, 34, 24, 14, 4];
const NINE_EVASIONS: TestSnapshot = {
  ...INVESTIGATION,
  entry: { kind: "skill", identifier: "evasion" },
  characteristic: "agi",
  skill: "evasion",
  skillName: "Evasion",
  characteristicModifier: 7,
  step: -10,
  contributions: [
    { label: "Agility", value: 74 },
    { label: "+10", value: 10 },
  ],
  notes: [{ key: "eagle:a", itemId: "eagle", source: "Eagle Eye", text: "Visual", modifier: 10, selected: true }],
  results: results(NINE_TARGETS, [58, 76, 64, 1, 71, 32, 100, 9, 52], 7),
};

async function renderCard(page: Page, snapshot: TestSnapshot, width = 340): Promise<void> {
  await page.setViewportSize({ width: width + 32, height: 1400 });
  await page.setContent(renderPage("chat/test-card.hbs", testCardView(snapshot, text)));
}

// The tooltip markup a control carries, parsed back from its attribute.
async function tooltipRows(page: Page, selector: string): Promise<string[][]> {
  return page.locator(selector).evaluate((el) => {
    const holder = document.createElement("div");
    holder.innerHTML = el.getAttribute("data-tooltip-html") ?? "";
    return Array.from(holder.querySelectorAll(".dos100-tooltip-header, .dos100-tooltip-row")).map((row) => Array.from(row.children).map((cell) => cell.textContent ?? ""));
  });
}

test("one Test: header, then Roll, Target and a worded outcome side by side", async ({ page }) => {
  await renderCard(page, INVESTIGATION);
  const card = page.locator("details.dos100-test-card");
  await expect(card).toHaveAttribute("open", "");
  await expect(card.locator("> summary .eyebrow-label")).toHaveText("Skill · INT");
  await expect(card.locator("> summary strong")).toHaveText("Investigation Test");
  const score = card.locator(".dos100-test-card-score");
  await expect(score).toHaveAttribute("data-outcome", "success");
  await expect(score.getByRole("button", { name: "Roll 32" })).toHaveText("32");
  await expect(score.getByRole("button", { name: "Target 53" })).toHaveText("53");
  await expect(score.locator("[data-test-outcome]")).toHaveText(/Success\s*2 DoS/);
  // The outcome's label and degrees are accented at full opacity; Roll,
  // Target and the dividers stay neutral.
  const single = await score.evaluate((el) => {
    const style = (selector: string) => getComputedStyle(el.querySelector(selector)!);
    return {
      text: getComputedStyle(el.closest("details")!).color,
      label: style("[data-test-outcome] .eyebrow-label"),
      degrees: style("[data-test-outcome] strong").color,
      roll: style("[aria-label='Roll 32']").color,
      dividers: [style("[data-test-outcome]").borderLeftColor, style(".dos100-test-card-score > div:nth-child(2)").borderLeftColor],
    };
  });
  expect(single.label.color).toBe(single.degrees);
  expect(single.label.opacity).toBe("1");
  expect(single.degrees).not.toBe(single.text);
  expect(single.roll).toBe(single.text);
  expect(single.dividers[0]).toBe(single.dividers[1]);
  // Side by side.
  const tops = await score.locator("> div").evaluateAll((cells) => cells.map((c) => Math.round(c.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  // The margin lives in the roll's tooltip only.
  expect(await tooltipRows(page, "[aria-label='Roll 32']")).toEqual([
    ["1d100", "32"],
    ["Margin", "+21"],
  ]);
  await expect(card).not.toContainText("+21");
  expect(await tooltipRows(page, "[aria-label='Target 53']")).toEqual([
    ["Target", "53"],
    ["Intellect", "33"],
    ["+20", "+20"],
  ]);
  await expect(card.locator("table, .dos100-test-card-notes")).toHaveCount(0);
});

test("nine Evasions: totals, a step, and nine rows in rolling order with critical and stacking detail", async ({ page }) => {
  await renderCard(page, NINE_EVASIONS);
  const card = page.locator("details.dos100-test-card");
  await expect(card.locator("> summary strong")).toHaveText("Evasion Test × 9");
  await expect(card.locator(".dos100-test-card-totals")).toHaveText(/5 Successes\s*-10 \/ Step\s*4 Failures/);
  const rows = card.locator("tbody tr");
  await expect(rows).toHaveCount(9);
  expect(await rows.evaluateAll((trs) => trs.map((tr) => Array.from(tr.children).map((td) => td.textContent?.trim())))).toEqual([
    ["1", "58", "84", "Success", "2 DoS"],
    ["2", "76", "74", "Failure", "0 DoF"],
    ["3", "64", "64", "Success", "0 DoS"],
    ["4", "01", "54", "Critical Success", "7 DoS"],
    ["5", "71", "44", "Failure", "2 DoF"],
    ["6", "32", "34", "Success", "0 DoS"],
    ["7", "100", "24", "Critical Failure", "7 DoF"],
    ["8", "09", "14", "Success", "0 DoS"],
    ["9", "52", "4", "Failure", "4 DoF"],
  ]);
  await expect(card.locator("thead th")).toHaveText(["#", "Roll", "Target", "Result", "Degrees"]);
  expect(await tooltipRows(page, "[data-test-row='4'] [aria-label='Roll 01']")).toEqual([
    ["1d100", "1"],
    ["Margin", "+53"],
    ["01 always succeeds critically", ""],
    ["Minimum DoS: Agility modifier", "7"],
  ]);
  expect(await tooltipRows(page, "[data-test-row='7'] [aria-label='Roll 100']")).toEqual([
    ["1d100", "100"],
    ["Margin", "-76"],
    ["100 always fails critically", ""],
  ]);
  expect(await tooltipRows(page, "[data-test-row='9'] [aria-label='Target 4']")).toEqual([
    ["Target", "4"],
    ["Agility", "74"],
    ["+10", "+10"],
    ["Stacking Penalty (cumulative)", "-80"],
  ]);
  // Notes once, beneath the results.
  await expect(card.locator(".dos100-test-card-notes li")).toHaveText(["Eagle Eye · Visual +10"]);
  // Only a result and its degrees carry the accent: a success and its DoS
  // share one, a failure and its DoF another; the number, roll, target,
  // totals and header stay the card's own text color.
  const colours = await card.evaluate((el) => {
    const color = (selector: string) => getComputedStyle(el.querySelector(selector)!).color;
    const cell = (row: number, column: number) => color(`[data-test-row='${row}'] td:nth-child(${column})`);
    return {
      text: getComputedStyle(el).color,
      success: [cell(1, 4), cell(1, 5), cell(4, 4), cell(4, 5)],
      failure: [cell(2, 4), cell(2, 5), cell(7, 4), cell(7, 5)],
      neutral: [cell(1, 1), color("[data-test-row='1'] button"), color("[data-test-row='2'] td:nth-child(3) button"), color(".dos100-test-card-totals > span"), color("th")],
    };
  });
  expect(new Set(colours.success).size).toBe(1);
  expect(new Set(colours.failure).size).toBe(1);
  expect(colours.success[0]).not.toBe(colours.failure[0]);
  expect(colours.success[0]).not.toBe(colours.text);
  for (const neutral of colours.neutral) expect(neutral).toBe(colours.text);
});

test("authored names and notes are escaped, and the header collapses the whole body", async ({ page }) => {
  await renderCard(page, {
    ...INVESTIGATION,
    skillName: "<img src=x onerror=alert(1)>Sneak",
    educationName: "Bart & <b>ering</b>",
    contributions: [{ label: '<script>alert("x")</script>', value: 33 }],
    notes: [{ key: "eye:a", itemId: "eye", source: "<i>Eye</i>", text: "+10 <b>Visual</b>.", modifier: null, selected: false }],
  });
  const card = page.locator("details.dos100-test-card");
  await expect(card.locator("img, script, b, i:not(.fa-solid)")).toHaveCount(0);
  await expect(card.locator("> summary strong")).toHaveText("<img src=x onerror=alert(1)>Sneak Test");
  await expect(card.locator("> summary .eyebrow-label")).toHaveText("Skill · INT · Bart & <b>ering</b>");
  await expect(card.locator(".dos100-test-card-notes li")).toHaveText("<i>Eye</i> · +10 <b>Visual</b>.");
  // The tooltip's markup parses back into text, not elements.
  expect((await tooltipRows(page, "[aria-label='Target 53']"))[1]).toEqual(['<script>alert("x")</script>', "33"]);

  await card.locator("> summary").click();
  await expect(card).not.toHaveAttribute("open", "");
  await expect(card.locator(".dos100-test-card-score")).toBeHidden();
  await card.locator("> summary").focus();
  await page.keyboard.press("Enter");
  await expect(card).toHaveAttribute("open", "");
});

for (const width of [280, 340, 420]) {
  test(`fits a ${width}px chat log with long names, translated text and negative targets`, async ({ page }) => {
    await renderCard(
      page,
      {
        ...NINE_EVASIONS,
        skillName: "Technology (Forerunner Slipspace Navigation)",
        educationName: "Computer Security and Cryptanalysis",
        notes: [{ key: "broken:a", itemId: "broken", modifier: -30, selected: true, source: "Emotionally Broken", text: "−30 to Shock Tests caused by the death of a squadmate, unless Fearless." }],
        results: results([-5, -15, -25], [1, 50, 100], 7),
      },
      width,
    );
    const card = page.locator("details.dos100-test-card");
    const box = (await card.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(width + 0.5);
    // Nothing spills past the card.
    const overflow = await card.evaluate((el) => Array.from(el.querySelectorAll("*")).some((child) => child.getBoundingClientRect().right > el.getBoundingClientRect().right + 0.5));
    expect(overflow).toBe(false);
    await expect(card.locator("tbody tr")).toHaveCount(3);
    await expect(card.locator("[data-test-row='1'] td").nth(2)).toHaveText("-5");
    // Focus is visible on a Roll.
    const roll = card.locator("[data-test-row='2'] button").first();
    await roll.focus();
    expect(await roll.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  });
}

test("Initiative uses the same card: the die, the signed modifier with its sources, and their total, neither a success nor a failure", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 600 });
  const initiative = { value: -3, contributions: [{ label: "Agility modifier", value: 2 }, { label: "Fatigue <b>", value: -5 }] };
  await page.setContent(renderPage("chat/test-card.hbs", initiativeCardView(4, initiative, text)));
  const card = page.locator("[data-test-card]");
  await expect(card.locator("summary strong")).toHaveText("Initiative Roll");
  await expect(card.locator("summary .eyebrow-label")).toHaveText("Initiative · AGI");
  await expect(card.locator(".dos100-test-card-score > div")).toHaveText([/Roll\s*4/, /Modifier\s*-3/, /Total\s*1/]);
  const tip = await card.getByRole("button", { name: "Modifier -3" }).getAttribute("data-tooltip-html");
  for (const part of ["Agility modifier", "+2", "Fatigue &lt;b&gt;", "-5"]) expect(tip).toContain(part);
  await expect(card.locator("[data-outcome='success'], [data-outcome='failure']")).toHaveCount(0);
  expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
