// Browser-tier Action Use dialog tests: how one use's own state reads.
// Rolling, editing and placing need Foundry (test/e2e/action-use.spec.ts,
// area-use.spec.ts).
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";

const base = { kind: "meleeAttack", eyebrow: "Knife", title: "Knife Attack", base: { tip: "", label: "", text: "53" }, problems: [], warnings: [], ready: true, rollLabel: "Roll", summary: "1 Test", targetButtons: [], columns: 5 };
const dialog = (view: object) => renderPage("actors/dialogs/action-use.hbs", { dialogId: "d", modeOptions: [], state: { attack: {}, mode: "public" }, view: { ...base, ...view } }, { partials: ["shared/pill.hbs", "shared/test-notes.hbs"] });

test("one use's Attack Overrides are listed, each removable, beside the control that edits them", async ({ page }) => {
  await page.setContent(dialog({ overrides: { rows: [] } }));
  const section = page.locator("[data-use-overrides]");
  await expect(section).toContainText("None");
  await expect(section.locator("[data-action='editUseOverrides']")).toBeVisible();

  await page.setContent(dialog({ overrides: { rows: [{ key: "pierce", text: "Pierce +2", removeLabel: "Remove Pierce +2" }, { key: "rule:nonlethal", text: "+ Nonlethal", removeLabel: "Remove + Nonlethal" }] } }));
  await expect(section.locator(".dos100-pill")).toHaveText(["Pierce +2", "+ Nonlethal"]);
  await expect(section.getByRole("button", { name: "Remove Pierce +2" })).toBeVisible();
  await expect(section).not.toContainText("None");
});

test("a highlighted range explains itself; a measured one has nothing to explain", async ({ page }) => {
  const row = { target: "a", targetOptions: [], tags: [], tn: { tip: "", label: "", text: "53" }, rounds: "", rangeLabel: "Range", group: 0 };
  await page.setContent(dialog({ rows: [{ ...row, index: 0, number: 1, distance: "12", manual: true, rangeTip: "12 m, from the aim." }, { ...row, index: 1, number: 2, distance: "10", manual: false, rangeTip: null }] }));
  const ranges = page.locator("input[name='distance']");
  await expect(ranges.first()).toHaveAttribute("data-tooltip", "12 m, from the aim.");
  await expect(ranges.first()).toHaveAttribute("aria-description", "12 m, from the aim.");
  await expect(ranges.nth(1)).not.toHaveAttribute("data-tooltip");
});

test("the Targets fields are labeled, and Assign Tests names what its buttons do", async ({ page }) => {
  const row = { target: "a", targetOptions: [], tags: [], tn: { tip: "", label: "", text: "53" }, rounds: "", rangeLabel: "Range", group: 0, index: 0, number: 1, distance: "10", manual: false, rangeTip: null };
  await page.setContent(dialog({ rows: [row], globalCalls: [], testNumbers: [{ value: "0", label: "1" }], targetButtons: [{ id: "", label: "Clear" }, { id: "a", label: "Finch" }] }));
  for (const name of ["Called Shot", "From Test", "Through Test"]) await expect(page.getByLabel(name, { exact: true })).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Assign Tests" }).getByRole("button")).toHaveText(["Clear", "Finch"]);
});

test("Quick Use's chooser lists each usable Action with its own control", async ({ page }) => {
  await page.setContent(renderPage("actors/dialogs/action-choice.hbs", { choices: [{ id: "a", name: "Knife Attack", typeKey: "DOS100.action.type.meleeAttack" }, { id: "b", name: "Thrown Attack", typeKey: "DOS100.action.type.thrownAttack" }] }));
  await expect(page.locator("[data-choice]")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Use Thrown Attack" })).toHaveAttribute("data-action-id", "b");
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
});
