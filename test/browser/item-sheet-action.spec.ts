// Browser-tier Action sheet tests. Only static rendering assertions live
// here — click-to-open, tab switching, and window close behavior require
// Foundry's ApplicationV2 runtime and stay in test/e2e/item-sheet-action.spec.ts.
import { expect, test } from "@playwright/test";
import { characteristicTest } from "../../src/module/items/action-authoring.js";
import { buildActionContext } from "./support/action-context.js";
import { renderPage } from "./support/render.js";
import { expectCanonicalPills } from "./support/sheet-shell.js";

const ACTION_SHELL_PARTIALS = ["items/item-header.hbs"];

function renderSheet(...args: Parameters<typeof buildActionContext>) {
  return renderPage("items/action/action-shell.hbs", buildActionContext(...args), { partials: ACTION_SHELL_PARTIALS });
}

const tabLabels = (page: import("@playwright/test").Page) => page.locator('[role="tab"][data-group="primary"]').allTextContents();

test("the Action editor's tabs follow its type and payload: Damage only with a payload, Healing for Healing", async ({ page }) => {
  await page.setContent(renderSheet({ type: "rangedAttack" }));
  expect(await tabLabels(page)).toEqual(["Description", "Usage", "Action", "Damage", "Targeting", "Effects"]);

  await page.setContent(renderSheet({ type: "other" }));
  expect(await tabLabels(page)).toEqual(["Description", "Usage", "Action", "Targeting", "Effects"]);
  await expect(page.locator('.tab[data-tab="damage"]')).toHaveCount(0);

  await page.setContent(renderSheet({ type: "other", dealsDamage: true }));
  expect(await tabLabels(page)).toContain("Damage");

  await page.setContent(renderSheet({ type: "healing" }, "damage"));
  expect(await tabLabels(page)).toEqual(["Description", "Usage", "Action", "Healing", "Targeting", "Effects"]);
  const healing = page.locator('.tab[data-tab="damage"]');
  await expect(healing.locator('[for$="-damage-dice-count"]')).toHaveText("Healing Dice");
  // Healing has no Pierce, Damage Types or Special Rules, and no toggle.
  await expect(healing.locator('[name="damage.pierce"], [data-action="editDamageTypes"], .dos100-special-rules-section')).toHaveCount(0);
  await expect(page.locator('[name="dealsDamage"]')).toHaveCount(0);
});

test("the Description tab holds the identifier and the text, Effect Notes and Footnotes as views", async ({ page }) => {
  await page.setContent(renderSheet());
  const description = page.locator('.tab[data-group="primary"][data-tab="description"]');
  await expect(description.locator('[name="identifier"]')).toHaveCount(1);
  await expect(description.locator('[role="tab"][data-group="views"]')).toHaveText(["Description", "Effect Notes", "Footnotes"]);
  await expect(description.locator('.tab[data-group="views"].active')).toHaveAttribute("data-tab", "text");
});

test("initiating Tests: the first is the default, alternatives explained, and an Attack's default follows its type", async ({ page }) => {
  await page.setContent(renderSheet({ type: "meleeAttack" }, "action"));
  const tests = page.locator("[data-initiating-tests] tbody tr[data-test-id]");
  await expect(tests).toHaveCount(1);
  await expect(tests.first()).toContainText("Warfare Melee");
  await expect(tests.first()).toContainText("Default");
  await expect(tests.first().locator('[data-action="moveTestUp"]')).toHaveCount(0);
  await expect(page.locator("[data-tests-alternatives]")).toHaveCount(0);

  const skill = { id: "s", basis: { type: "skill" as const, name: "Medication", identifier: "medication", characteristics: ["int" as const] }, bonus: "+10", critical: { success: 5, failure: 96 } };
  await page.setContent(renderSheet({ type: "healing", tests: [skill, { ...characteristicTest("int", "c") }] }, "action"));
  await expect(tests).toHaveCount(2);
  await expect(tests.first()).toContainText("Medication");
  await expect(tests.first()).toContainText("Skill");
  await expect(tests.first()).toContainText("+10");
  await expect(tests.first()).toContainText("≤ 05 · ≥ 96");
  await expect(tests.nth(1).getByRole("button", { name: "Move Intellect up" })).toHaveCount(1);
  await expect(page.locator("[data-tests-alternatives]")).toHaveText("Choose one Test when using this Action. The first is the default.");

  await page.setContent(renderSheet({ type: "other" }, "action"));
  await expect(page.locator("[data-initiating-tests] .dense-table-empty-state")).toHaveText("No initiating Test required.");
});

test("On Failure appears only with a Test; its roll choice only with a payload", async ({ page }) => {
  await page.setContent(renderSheet({ type: "other" }, "usage"));
  await expect(page.locator("[data-on-failure]")).toHaveCount(0);

  await page.setContent(renderSheet({ type: "rangedAttack" }, "usage"));
  await expect(page.locator('[name="onFailure.consume"]')).toBeChecked();
  await expect(page.locator('[name="onFailure.roll"]')).toBeChecked();
  await expect(page.locator("[data-on-failure]")).toContainText("Roll Damage on Failure");

  await page.setContent(renderSheet({ type: "other", tests: [characteristicTest("per", "p")] }, "usage"));
  await expect(page.locator('[name="onFailure.consume"]')).toHaveCount(1);
  await expect(page.locator('[name="onFailure.roll"]')).toHaveCount(0);
});

test("Targeting: Automatic shows paired radii or explains their absence; explicit shapes show only their fields; Scatter only for Attacks", async ({ page }) => {
  const targeting = page.locator('.tab[data-tab="targeting"]');
  await page.setContent(renderSheet({ type: "thrownAttack", specialRules: { blast: { mode: "override", formula: "4" }, kill: { mode: "override", formula: "2" } } }, "targeting"));
  await expect(targeting.locator('[name="template.shape"]')).toHaveValue("automatic");
  await expect(targeting.locator("[data-template-radii] li")).toHaveText(["Blast · 4 m", "Kill · 2 m"]);
  await expect(targeting.locator('[name="template.size"]')).toHaveCount(0);
  // An optional sector angle constrains both rings to one directional cone.
  await expect(targeting.locator('[name="template.angle"]')).toHaveValue("");
  await expect(targeting.locator('[name="template.scatter"]')).toHaveValue("automatic");

  await page.setContent(renderSheet({ type: "rangedAttack" }, "targeting"));
  await expect(targeting.locator("[data-template-radii]")).toContainText("No Blast or Kill on this Action. Loaded rounds can supply their own radii.");

  const cone = { shape: "cone" as const, size: "10", angle: "60", width: "", origin: "user" as const, count: "1", scatter: "never" as const };
  await page.setContent(renderSheet({ type: "other", template: cone }, "targeting"));
  await expect(targeting.locator('[name="template.size"]')).toHaveValue("10");
  await expect(targeting.locator('[name="template.angle"]')).toHaveValue("60");
  await expect(targeting.locator('[name="template.width"]')).toHaveCount(0);
  await expect(targeting.locator('[name="template.origin"]')).toHaveValue("user");
  await expect(targeting.locator('[name="template.scatter"]')).toHaveCount(0);

  await page.setContent(renderSheet({ type: "other" }, "targeting"));
  await expect(targeting.locator('[name="template.shape"]')).toHaveValue("none");
  await expect(targeting.locator('[name="template.count"]')).toHaveCount(0);
});

test("Effects: an Attack's inherited Evasion row by state, named responses, and delivered Effects with their trigger and duration", async ({ page }) => {
  const evasion = page.locator("[data-responses] tr[data-evasion]");
  await page.setContent(renderSheet({ type: "meleeAttack" }, "effects"));
  await expect(evasion).toContainText("Default");
  await expect(evasion).toContainText("AGI / WFM");
  await expect(evasion.locator('[data-action="restoreEvasion"]')).toHaveCount(0);
  await expect(evasion.locator('[data-action="disableEvasion"]')).toHaveCount(1);

  // A Ranged override can't show WFM: the type allows AGI only.
  await page.setContent(renderSheet({ type: "rangedAttack", evasion: { rangedAttack: { disabled: false, characteristics: ["agi", "wfm"], bonus: "-10" } } }, "effects"));
  await expect(evasion).toContainText("Override");
  await expect(evasion).toContainText("AGI (-10)");
  await expect(evasion).not.toContainText("WFM");
  await expect(evasion.locator('[data-action="restoreEvasion"]')).toHaveCount(1);

  await page.setContent(renderSheet({ type: "rangedAttack", evasion: { rangedAttack: { disabled: true } } }, "effects"));
  await expect(evasion).toContainText("Disabled");
  await expect(evasion.locator('[data-action="editEvasion"]')).toHaveCount(0);

  const effect = { uuid: "Item.stun", name: "Stunned", img: "icons/svg/daze.svg" };
  await page.setContent(renderSheet({
    type: "other",
    responses: [{ id: "r1", name: "Resist Toxin", resolution: "resistance", options: [characteristicTest("tou", "t")] }],
    deliveries: [
      { id: "d1", effect, recipient: "target", trigger: "responseFailure", responseId: "r1", duration: { choice: "round", amount: "2", expiration: "endOfTurn", anchor: "user" } },
      { id: "d2", effect: { ...effect, name: "Inspired" }, recipient: "user", trigger: "use", responseId: null, duration: { choice: "default", amount: "", expiration: null, anchor: null } },
    ],
  }, "effects"));
  await expect(evasion).toHaveCount(0);
  await expect(page.locator("[data-responses] tr[data-response-id]")).toContainText(["Resist Toxin"]);
  await expect(page.locator("[data-responses] tr[data-response-id]")).toContainText(["Toughness"]);
  const rows = page.locator("[data-deliveries] tr[data-delivery-id]");
  await expect(rows.nth(0)).toContainText("On Response Failure Resist Toxin");
  await expect(rows.nth(0)).toContainText("Target");
  await expect(rows.nth(0)).toContainText("2 Round End of Turn · User");
  await expect(rows.nth(1)).toContainText("On Use");
  await expect(rows.nth(1)).toContainText("Default");
  await expect(page.locator("[data-drop-zone='delivery']")).toContainText("Drop an Effect here to deliver it.");
});

test("an Outcome's Damage Overrides wrap within the Action sheet instead of widening the table", async ({ page }) => {
  // This tier has no Foundry CSS, so the row's inputs render at the
  // browser's default widths. What's checked is that more pills don't
  // widen the table: they wrap onto further lines instead.
  const render = async (summary: string[]) => {
    const context = {
      ...buildActionContext({ type: "rangedAttack" }, "damage"),
      outcomes: { ordinary: 75, rows: [{ id: "o1", label: "Ricochet", probability: 25, summary }] },
    };
    await page.setContent(renderPage("items/action/action-shell.hbs", context, { partials: ACTION_SHELL_PARTIALS }));
    // The sheet's position.width, less its window padding.
    await page.addStyleTag({ content: ".dos100-action-sheet { width: 616px; }" });
    return page.locator("[data-outcomes] .dense-table-wrap").evaluate((el) => el.scrollWidth);
  };

  // The baseline holds the widest pill alone: a wrapping column is never
  // narrower than its widest pill.
  const oneWidth = await render(["Damage Types = BD PD"]);
  const manyWidth = await render(["Dice Count +1", "Base Damage +5", "Pierce +2", "Special Damage ×2", "Damage Types = BD PD", "Acid (+2)", "Blast (=4)"]);
  expect(manyWidth).toBeLessThanOrEqual(oneWidth);
  const pills = page.locator("[data-outcome] .dos100-pill");
  const first = await pills.first().boundingBox();
  const last = await pills.last().boundingBox();
  expect(last!.y).toBeGreaterThan(first!.y);
  // The ordinary outcome keeps the remainder.
  await expect(page.locator(".dos100-outcome-ordinary")).toContainText("75%");
  await expect(page.locator(".dos100-outcome-ordinary")).toContainText("Remaining probability");
});

test("the Action's Special Rules and outcome summaries are the shared pill, a disabled rule its destructive variant with the whole formula in its tooltip", async ({ page }) => {
  const context = {
    ...buildActionContext({ type: "rangedAttack" }, "damage"),
    specialRulePills: [
      { label: "Acid (+1)", variant: "neutral", tooltip: null },
      { label: "Airburst (=@str.mod * 2…)", variant: "neutral", tooltip: "@str.mod * 2 + 10" },
      { label: "− Cryo", variant: "destructive", tooltip: null },
    ],
    outcomes: { ordinary: 75, rows: [{ id: "o1", label: "Ricochet", probability: 25, summary: ["Pierce +4", "Base Damage +2"] }] },
  };
  await page.setContent(renderPage("items/action/action-shell.hbs", context, { partials: ACTION_SHELL_PARTIALS }));
  const rules = page.locator(".dos100-special-rules-section ul");
  await expect(rules.locator("li")).toHaveText(["Acid (+1)", "Airburst (=@str.mod * 2…)", "− Cryo"]);
  await expect(rules.locator("li").nth(1)).toHaveAttribute("data-tooltip", "@str.mod * 2 + 10");
  await expect(rules.locator("li").nth(2)).toHaveAttribute("data-pill", "destructive");
  await expectCanonicalPills(rules);
  // The destructive variant takes the error colour, outline included.
  const colours = await rules.locator("li").evaluateAll((lis) => lis.map((li) => getComputedStyle(li).color));
  expect(colours[2]).not.toBe(colours[0]);
  await expectCanonicalPills(page.locator("[data-outcome] ul"));
});

test("an Action's identity sets are read-only summaries with one Edit control: inherited, its own, or explicitly none", async ({ page }) => {
  const summary = (field: string, label: string, values: string[], own: boolean) =>
    ({ field, label, values, inheritable: true, own, inheritedText: "Inherited: Silver", suggestions: [] });
  const context = {
    ...buildActionContext({ type: "meleeAttack" }, "action"),
    identitySummaries: [summary("materials", "Materials", [], false), summary("properties", "Attack Properties", ["Magical", "Holy"], true)],
  };
  const partials = [...ACTION_SHELL_PARTIALS, "items/shell/identity-editor.hbs"];
  await page.setContent(renderPage("items/action/action-shell.hbs", context, { partials }));
  const materials = page.locator('[data-identity-editor="materials"]');
  await expect(materials.locator("[data-identity-inherited]")).toHaveText("Inherited: Silver");
  const properties = page.locator('[data-identity-editor="properties"]');
  await expect(properties.locator("li")).toHaveText(["Magical", "Holy"]);
  await expectCanonicalPills(properties.locator("ul"));
  for (const editor of [materials, properties]) {
    await expect(editor.locator("button")).toHaveCount(1);
    await expect(editor.locator('button[data-action="editIdentities"]')).toHaveCount(1);
    await expect(editor.locator("input, datalist, li button")).toHaveCount(0);
  }
  await expect(materials.getByRole("button", { name: "Edit Materials" })).toHaveAttribute("data-identity-field", "materials");

  context.identitySummaries = [summary("materials", "Materials", [], true)];
  await page.setContent(renderPage("items/action/action-shell.hbs", context, { partials }));
  await expect(page.locator('[data-identity-editor="materials"] [data-identity-none]')).toHaveText("None");
});

test("Conditional Modifiers and Miscellaneous tabs are not present", async ({ page }) => {
  await page.setContent(renderSheet({ type: "rangedAttack" }));
  const labels = await tabLabels(page);
  expect(labels).not.toContain("Conditional Modifiers");
  expect(labels).not.toContain("Miscellaneous");
});

test("Each tab controls exactly one panel, and only the active tab's panel is active", async ({ page }) => {
  await page.setContent(renderSheet({ type: "rangedAttack" }));

  const panels = page.locator('.tab[data-group="primary"][role="tabpanel"]');
  await expect(panels).toHaveCount(6);

  for (const tabId of ["description", "usage", "action", "damage", "targeting", "effects"]) {
    const tab = page.locator(`[role="tab"][data-group="primary"][data-tab="${tabId}"]`);
    const panel = page.locator(`.tab[data-group="primary"][data-tab="${tabId}"]`);
    await expect(panel).toHaveCount(1);
    await expect(panel).toHaveAttribute("id", (await tab.getAttribute("aria-controls"))!);
    await expect(panel).toHaveAttribute("aria-labelledby", (await tab.getAttribute("id"))!);
  }

  await expect(page.locator('.tab[data-group="primary"].active')).toHaveAttribute("data-tab", "description");
});

test("Strength scales Base Damage and Pierce by their own selects, and a formula that also names it is noted", async ({ page }) => {
  const options = (selected: string) => [["none", "DOS100.action.damage.strength.none"], ["half", "DOS100.action.damage.strength.half"], ["full", "DOS100.action.damage.strength.full"]].map(([value, label]) => ({ value, label, selected: value === selected }));
  const render = (strength: object | null) =>
    page.setContent(renderPage("items/action/action-shell.hbs", { ...(buildActionContext({ type: "meleeAttack" }, "damage") as object), strength }, { partials: ACTION_SHELL_PARTIALS }));
  await render({ base: options("full"), pierce: options("half"), twice: false });
  await expect(page.getByRole("combobox", { name: "Strength added to Base Damage" })).toHaveValue("full");
  await expect(page.getByRole("combobox", { name: "Strength added to Pierce" })).toHaveValue("half");
  await expect(page.locator("[data-strength-twice]")).toHaveCount(0);
  await render({ base: options("full"), pierce: options("none"), twice: true });
  await expect(page.locator("[data-strength-twice]")).toBeVisible();
  // A ranged Attack has none.
  await render(null);
  await expect(page.locator("[name^='damage.strength']")).toHaveCount(0);
});
