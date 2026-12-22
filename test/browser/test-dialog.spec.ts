// The Test dialog's own rendering (templates/actors/dialogs/test.hbs) from
// a real model (test-resolution/dialog-model.ts): the compact order, each
// entry's controls, and what's hidden until it applies. Live editing,
// submission and the sheet's Click / Shift + Click are the live tier's
// (test/e2e/test-rolls.spec.ts).
import { type Page, expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { CHARACTERISTIC_IDS, type CharacteristicId } from "../../src/module/characteristic.js";
import { emptyAdvances } from "../../src/module/advances.js";
import type { ActorEducationSource } from "../../src/module/education.js";
import type { ActorSkillSource } from "../../src/module/skill.js";
import { derivationLabels } from "../../src/module/derivation/labels.js";
import { preparePc } from "../../src/module/derivation/prepare-pc.js";
import { active, blankPcSource, note } from "../../src/module/derivation/test-items.js";
import { type TestDialogState, initialDialogState, testDialogModel } from "../../src/module/test-resolution/dialog-model.js";
import type { TestActorView, TestEntry } from "../../src/module/test-resolution/selection.js";

const text = { localize: (key: string) => formatLang(key), format: formatLang, number: (value: number) => String(value) };

const VALUES: Partial<Record<CharacteristicId, number>> = { int: 33, per: 59, agi: 74, cha: 9 };
const race = active("race", "race", {
  system: {
    advances: emptyAdvances(),
    baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, VALUES[id] ?? 50])),
    baseMythicCharacteristics: { str: null, tou: null, agi: 3 },
    baseSize: "normal",
    bodyLocations: { head: {} },
  },
});
const eagleEye = active("eagle", "ability", {
  name: "Eagle Eye",
  notes: [
    note("perTests", "Check line of sight.", { id: "a" }),
    note("perTests", "When looking for a concealed object in clear daylight, provided the observer has an unobstructed view of the entire search area.", { id: "b", modifier: 10 }),
    note("perTests", "In dim light", { id: "c", modifier: -10 }),
  ],
});
const skill = (o: Partial<ActorSkillSource>): ActorSkillSource => ({ name: "", difficulty: "basic", type: [], training: "none", characteristic: "int", characteristics: ["int"], pinned: false, description: "", cost: { trained: 0, plus10: 0, plus20: 0 }, ...o });
const education = (o: Partial<ActorEducationSource>): ActorEducationSource => ({ name: "", difficulty: "basic", training: "plus5", selected: "", characteristics: [], skills: [], pinned: false, description: "", cost: { plus5: 0, plus10: 0 }, ...o });
const skills = {
  investigation: skill({ name: "Investigation", training: "plus20", characteristics: ["int", "per", "cha"] }),
  evasion: skill({ name: "Evasion", training: "plus10", characteristic: "agi", characteristics: ["agi", "wfm"] }),
};
const educations = { bartering: education({ name: "Bartering", selected: "investigation", skills: [{ identifier: "investigation", name: "Investigation" }] }) };
const view: TestActorView = { skills, educations, derivation: preparePc({ items: [race, eagleEye], source: blankPcSource({ skills, educations }), text }), labels: derivationLabels(text) };

async function renderDialog(page: Page, entry: TestEntry, patch: Partial<TestDialogState> = {}): Promise<void> {
  const state = { ...initialDialogState(view, entry)!, ...patch };
  const model = testDialogModel(view, entry, state, text);
  const modeOptions = ["public", "gm", "blind", "self"].map((mode) => ({ value: mode, label: formatLang(`DOS100.test.mode.${mode}`) }));
  await page.setViewportSize({ width: 452, height: 900 });
  await page.setContent(renderPage("actors/dialogs/test.hbs", { dialogId: "test", model, state, mode: "public", modeOptions }, { wrapperClass: "foundation-dialog" }));
}

const labels = (page: Page) => page.locator("form .dos100-form-group:visible > label").allTextContents();

test("a Skill opens on its Target, then Characteristic, Education, Difficulty, modifier, Tests and Visibility", async ({ page }) => {
  await renderDialog(page, { kind: "skill", identifier: "investigation" });
  const form = page.locator("form[data-test-dialog]");
  await expect(form.locator("[data-test-caption]")).toHaveText("Target");
  await expect(form.locator("[data-test-basis]")).toHaveText("INT + Investigation");
  await expect(form.locator("output[data-test-target]")).toHaveText("53");
  await expect(form.locator("output[data-test-target]")).toHaveAttribute("tabindex", "0");
  // Its breakdown: the total once, then each contribution.
  const rows = await form.locator("output[data-test-target]").evaluate((el) => {
    const holder = document.createElement("div");
    holder.innerHTML = el.getAttribute("data-tooltip-html") ?? "";
    return Array.from(holder.querySelectorAll(".dos100-tooltip-header, .dos100-tooltip-row")).map((row) => Array.from(row.children).map((cell) => cell.textContent));
  });
  expect(rows).toEqual([
    ["Target", "53"],
    ["Intellect", "+33"],
    ["+20", "+20"],
  ]);
  expect(await labels(page)).toEqual(["Characteristic", "Education", "Difficulty", "Situational Modifier", "Tests", "Visibility"]);
  await expect(form.getByLabel("Characteristic")).toBeEnabled();
  await expect(form.getByLabel("Characteristic").locator("option")).toHaveText(["Intellect", "Perception", "Charisma"]);
  await expect(form.getByLabel("Education").locator("option")).toHaveText(["None", "Bartering (+5)"]);
  await expect(form.getByLabel("Difficulty").locator("option")).toHaveText([
    "Trivial (+60)",
    "Elementary (+50)",
    "Simple (+40)",
    "Easy (+30)",
    "Routine (+20)",
    "Ordinary (+10)",
    "Challenging (0)",
    "Difficult (-10)",
    "Hard (-20)",
    "Very Hard (-30)",
    "Grueling (-40)",
    "Punishing (-50)",
    "Hellish (-60)",
  ]);
  await expect(form.getByLabel("Difficulty")).toHaveValue("challenging");
  await expect(form.getByLabel("Situational Modifier")).toHaveValue("");
  await expect(form.getByLabel("Tests")).toHaveValue("1");
  // Mythic and the repeat controls stay out of the way until they apply.
  await expect(form.locator("[data-test-mythic]")).toBeHidden();
  await expect(form.locator("[data-test-many]")).toBeHidden();
  await expect(form.locator("[data-test-notes]")).toBeHidden();
  await expect(form.getByLabel("Visibility").locator("option")).toHaveText(["Public", "GM", "Blind", "Self"]);
  await expect(form.locator("footer button")).toHaveText(["Cancel", "Roll Test"]);
  await expect(form.locator("footer button[type='submit']")).toBeEnabled();
});

test("an Education shows Test Using and keeps itself fixed; Perception shows its Conditionals, a chosen one applied", async ({ page }) => {
  await renderDialog(page, { kind: "education", identifier: "bartering" }, { characteristic: "per", conditionals: ["eagle:b"] });
  const form = page.locator("form[data-test-dialog]");
  expect(await labels(page)).toEqual(["Test Using", "Characteristic", "Education", "Difficulty", "Situational Modifier", "Tests", "Visibility"]);
  await expect(form.getByLabel("Test Using").locator("option")).toHaveText(["Investigation", "Intellect"]);
  await expect(form.getByLabel("Education")).toHaveValue("Bartering");
  await expect(form.getByLabel("Education")).toHaveAttribute("readonly", "");
  await expect(form.locator("output[data-test-target]")).toHaveText(String(59 + 20 + 5 + 10));
  await expect(form.locator("[data-test-basis]")).toHaveText("PER + Investigation + Bartering");
  const notes = form.locator("[data-test-notes] li");
  await expect(notes).toHaveCount(3);
  // A reminder is text alone; the others are whole-row checkboxes with the
  // number once, at the row's end.
  await expect(notes.nth(0)).toHaveText("Eagle Eye · Check line of sight.");
  await expect(notes.nth(0).locator("input")).toHaveCount(0);
  await expect(notes.nth(1).getByRole("checkbox")).toBeChecked();
  await expect(notes.nth(2).getByRole("checkbox", { name: "Eagle Eye · In dim light −10" })).not.toBeChecked();
  await expect(notes.locator("[data-note-value]")).toHaveText(["+10", "−10"]);
  const edges = await notes.locator("[data-note-value]").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().right)));
  expect(edges[0]).toBe(edges[1]);
  // One line, however long the note beside it.
  const heights = await notes.locator("[data-note-value]").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(heights[0]).toBe(heights[1]);
  const overflow = await form.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a Characteristic with Mythic offers it; several Tests show the step and every target, labelled First Target", async ({ page }) => {
  await renderDialog(page, { kind: "skill", identifier: "evasion" }, { count: "9", stackingPenalty: "-10" });
  const form = page.locator("form[data-test-dialog]");
  await expect(form.locator("[data-test-mythic]")).toBeVisible();
  await expect(form.getByLabel("Apply Mythic AGI (3)")).toBeChecked();
  await expect(form.locator("[data-test-caption]")).toHaveText("First Target");
  await expect(form.locator("[data-test-many]")).toBeVisible();
  await expect(form.getByLabel("Stacking Penalty")).toHaveValue("-10");
  await expect(form.locator("[data-test-sequence]")).toHaveText("84 · 74 · 64 · 54 · 44 · 34 · 24 · 14 · 4");
  await expect(form.locator("footer button[type='submit']")).toHaveText("Roll 9 Tests");
});

test("a direct Characteristic is fixed, and one with no applicable Education says so", async ({ page }) => {
  await renderDialog(page, { kind: "characteristic", id: "str" });
  const form = page.locator("form[data-test-dialog]");
  await expect(form.getByLabel("Characteristic")).toBeDisabled();
  await expect(form.getByLabel("Characteristic")).toHaveValue("str");
  await expect(form.getByLabel("Education")).toBeDisabled();
  await expect(form.getByLabel("Education").locator("option")).toHaveText(["None Applicable"]);
});

test("an invalid count leaves no target and no Roll", async ({ page }) => {
  await renderDialog(page, { kind: "skill", identifier: "investigation" }, { count: "0" });
  const form = page.locator("form[data-test-dialog]");
  await expect(form.locator("output[data-test-target]")).toHaveText("—");
  await expect(form.locator("footer button[type='submit']")).toBeDisabled();
});
