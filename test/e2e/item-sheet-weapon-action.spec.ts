import { type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";

// The Phase 02 editors that only Foundry can drive: the Override editor
// and its nested Special Rules editor (ApplicationV2 prompts writing
// through an Item sheet), and a Weapon Action's range, Firing Modes and
// Outcomes (the Action sheet's own writes and re-renders). What each
// editor offers is browser-tier; this checks it persists.

// The fields every Action created through the sheet has (as in
// item-sheet-action.spec.ts).
const ACTION_STUB = {
  activation: { type: "full", cost: null },
  uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
};

async function systemOf(page: Page, actorId: string, itemId: string): Promise<Record<string, unknown>> {
  return page.evaluate(({ actorId, itemId }) =>
    JSON.parse(JSON.stringify(game.actors.get(actorId)!.items.get(itemId)!.system)) as Record<string, unknown>, { actorId, itemId });
}

async function closeApps(page: Page, className: string): Promise<void> {
  await page.evaluate(async (className) => {
    for (const app of [...foundry.applications.instances.values()]) {
      if (app.element?.classList.contains(className)) await app.close();
    }
  }, className);
}

test("the Override editor and its nested Special Rules editor save, change, remove and cancel through the Item sheet", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ammoId = await page.evaluate(async (actorId) => {
    const [doc] = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [{ name: "[E2E] AP Rounds", type: "ammunition", system: { caliber: "9mm" } }]);
    return doc!.id;
  }, actorId);
  const overrides = async () => (await systemOf(page, actorId, ammoId))["attackOverrides"] as Record<string, unknown>;
  const sheet = page.locator(`#${await openItemSheet(page, actorId, ammoId)}`);
  await openTab(sheet, "details");
  const editor = page.locator(".override-editor-dialog");
  const open = async () => {
    // A closed prompt animates out first; never act on the closing one.
    await expect(editor).toHaveCount(0);
    await sheet.locator('[data-action="editAttackOverrides"]').click();
    await expect(editor).toBeVisible();
  };
  const pierce = editor.locator('[data-override-target="pierce"]');

  // Add a numeric Override, with Special Rules authored in the nested editor.
  await open();
  // Under Foundry's own styles, not just the system's: Save then Cancel
  // share a row, as in every other dialog.
  const saveBox = await editor.locator('[data-action="saveOverrides"]').boundingBox();
  const cancelBox = await editor.locator('[data-action="cancelDialog"]').boundingBox();
  expect(Math.abs(cancelBox!.y - saveBox!.y)).toBeLessThan(2);
  expect(saveBox!.x).toBeLessThan(cancelBox!.x);
  await pierce.locator("select").selectOption({ label: "Add" });
  await pierce.locator("input").fill("2");
  await editor.locator('[data-action="editOverrideSpecialRules"]').click();
  const rules = page.locator(".special-rules-dialog");
  const rule = (id: string) => rules.locator(`[data-rule-id-row="${id}"]`);
  await rule("acid").locator("select").selectOption({ label: "Add" });
  await rule("acid").locator("input").fill("1");
  await rule("blast").locator("select").selectOption({ label: "Scale" });
  await rule("blast").locator("input").fill("2");
  await rule("airburst").locator("select").selectOption({ label: "Override" });
  await rule("airburst").locator("input").fill("3");
  await rule("cryo").locator("select").selectOption({ label: "Disabled" });
  // An unvalued rule can't be added to or scaled, and has no value input.
  await expect(rule("cauterize").locator("option", { hasText: /^(Add|Scale)$/ })).toHaveCount(0);
  await expect(rule("cauterize").locator("input")).toBeHidden();
  await rule("cauterize").locator("select").selectOption({ label: "Disabled" });
  await rules.locator('[data-action="saveAndClose"]').click();
  await expect(rules).toHaveCount(0);
  // The pending numeric edit survived the nested editor's round trip.
  await expect(pierce.locator("input")).toHaveValue("2");
  await editor.locator('[data-action="saveOverrides"]').click();
  await expect.poll(overrides).toEqual({
    pierce: { type: "add", value: "2" },
    specialRules: {
      acid: { mode: "add", formula: "1" },
      blast: { mode: "scale", formula: "2" },
      airburst: { mode: "override", formula: "3" },
      cryo: { mode: "disabled" },
      cauterize: { mode: "disabled" },
    },
  });

  // Change its operation.
  await open();
  await expect(pierce.locator("select option:checked")).toHaveText("Add");
  await pierce.locator("select").selectOption({ label: "Set" });
  await pierce.locator("input").fill("4");
  await editor.locator('[data-action="saveOverrides"]').click();
  await expect.poll(async () => (await overrides())["pierce"]).toEqual({ type: "set", value: "4" });

  // Cancel leaves the document alone.
  await open();
  await pierce.locator("select").selectOption({ label: "Inherit" });
  await editor.locator('[data-action="cancelDialog"]').click();
  await expect(editor).toHaveCount(0);
  expect((await overrides())["pierce"]).toEqual({ type: "set", value: "4" });

  // Remove it, then confirm persistence across closing and reopening.
  await open();
  await pierce.locator("select").selectOption({ label: "Inherit" });
  await editor.locator('[data-action="saveOverrides"]').click();
  await expect.poll(async () => (await overrides())["pierce"]).toBeUndefined();
  await closeApps(page, "ammunition");
  await expect(editor).toHaveCount(0);
  const reopened = page.locator(`#${await openItemSheet(page, actorId, ammoId)}`);
  await openTab(reopened, "details");
  await reopened.locator('[data-action="editAttackOverrides"]').click();
  await expect(editor.locator('[data-override-target="pierce"] select option:checked')).toHaveText("Inherit");
  await editor.locator('[data-action="editOverrideSpecialRules"]').click();
  await expect(rule("blast").locator("select option:checked")).toHaveText("Scale");
  await expect(rule("blast").locator("input")).toHaveValue("2");
  await rules.locator('[data-action="cancelDialog"]').click();
  await editor.locator('[data-action="cancelDialog"]').click();
  await closeApps(page, "ammunition");
});

test("a Weapon Action's range, Firing Modes and Outcomes persist, and an incompatible type change normalizes Weapon range inheritance", async ({ foundryPage: page, fixtureLane }) => {
  await closeApps(page, "action-sheet");
  const { actorId } = await resetFixtures(page, fixtureLane);
  const actionId = await page.evaluate(() => foundry.utils.randomID());
  const weaponId = await page.evaluate(async ({ actorId, actionId, stub }) => {
    const [doc] = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [{
      name: "[E2E] Carbine",
      type: "weapon",
      system: {
        range: { optimal: { min: "5", max: "200" }, reach: "2" },
        actions: { items: { [actionId]: { id: actionId, name: "Fire", type: "rangedAttack", range: { type: "weapon" }, ...stub } } },
      },
    }]);
    return doc!.id;
  }, { actorId, actionId, stub: ACTION_STUB });
  const action = async () => ((await systemOf(page, actorId, weaponId))["actions"] as { items: Record<string, Record<string, unknown>> }).items[actionId]!;
  const openAction = async () => {
    const sheet = page.locator(`#${await openItemSheet(page, actorId, weaponId)}`);
    await openTab(sheet, "details");
    await sheet.locator(`button[data-action="editAction"][data-identifier="${actionId}"]`).click();
    const editor = page.locator(".action-sheet");
    await expect(editor).toBeVisible();
    return editor;
  };
  let editor = await openAction();
  const tab = (id: string) => editor.locator(`[role="tab"][data-group="primary"][data-tab="${id}"]`).click();

  // Range: inherit the Weapon's Optimal Range, switch to an explicit
  // range (only its field shown), and back.
  await tab("targeting");
  const rangeType = editor.locator('select[name="range.type"]');
  await expect(rangeType.locator("option:checked")).toHaveText("Weapon");
  await expect(editor.locator("[data-inherited-range]")).toHaveText("Optimal Range 5–200");
  await rangeType.selectOption({ label: "Meters" });
  await expect(editor.locator('input[name="range.value"]')).toBeVisible();
  await expect(editor.locator('[data-range-field="optimal"]')).toBeHidden();
  await editor.locator('input[name="range.value"]').fill("30");
  await editor.locator('input[name="range.value"]').press("Tab");
  await expect.poll(async () => (await action())["range"]).toEqual({ type: "meters", value: "30" });
  await rangeType.selectOption({ label: "Weapon" });
  await expect.poll(async () => (await action())["range"]).toEqual({ type: "weapon" });

  // Firing Modes: a rated mode shows its rate; Flintlock has no parameter
  // and keeps no rate; Drawback uses a duration; Charge is independent.
  await tab("action");
  await editor.locator('[data-action="addFiringMode"]').click();
  const mode = editor.locator("tr[data-firing-mode]").first();
  await expect(mode.locator("input[data-firing-parameter]")).toHaveValue("1");
  await mode.locator("select[data-firing-type]").selectOption({ label: "Flintlock" });
  await expect(mode.locator("input[data-firing-parameter]")).toHaveCount(0);
  const firing = async () => ((await action())["attack"] as { firingModes: { firing: unknown; charge: unknown }[] }).firingModes;
  await expect.poll(async () => (await firing())[0]?.firing).toEqual({ type: "flintlock" });
  await mode.locator("select[data-firing-type]").selectOption({ label: "Drawback" });
  await mode.locator("input[data-firing-parameter]").fill("2");
  await mode.locator("input[data-firing-parameter]").press("Tab");
  await expect.poll(async () => (await firing())[0]?.firing).toEqual({ type: "drawback", duration: "2" });
  await mode.locator("input[data-firing-charged]").check();
  await mode.locator("input[data-firing-charge]").fill("3");
  await mode.locator("input[data-firing-charge]").press("Tab");
  await expect.poll(async () => (await firing())[0]?.charge).toBe("3");
  await editor.locator('[data-action="addFiringMode"]').click();
  const second = editor.locator("tr[data-firing-mode]").nth(1);
  await second.locator("select[data-firing-type]").selectOption({ label: "Burst" });
  await second.locator("input[data-firing-parameter]").fill("3");
  await second.locator("input[data-firing-parameter]").press("Tab");
  await expect.poll(async () => (await firing())[1]).toMatchObject({ firing: { type: "burst", rate: "3" }, charge: null });

  // Outcomes: the ordinary outcome keeps what remains; over 100% is refused.
  await tab("damage");
  const ordinary = editor.locator("[data-ordinary-probability]");
  await editor.locator('[data-action="addOutcome"]').click();
  await expect(ordinary).toHaveText("75%");
  const outcome = (n: number) => editor.locator("tr[data-outcome]").nth(n);
  await outcome(0).locator("input[data-outcome-probability]").fill("60");
  await outcome(0).locator("input[data-outcome-probability]").press("Tab");
  await expect(ordinary).toHaveText("40%");
  await editor.locator('[data-action="addOutcome"]').click();
  await expect(ordinary).toHaveText("15%");
  await outcome(1).locator("input[data-outcome-probability]").fill("50");
  await outcome(1).locator("input[data-outcome-probability]").press("Tab");
  await expect(page.locator("#notifications")).toContainText("Outcome chances can't total more than 100%.");
  await expect(ordinary).toHaveText("15%");
  const outcomes = async () => (await action())["outcomes"] as { probability: number; overrides: Record<string, unknown> }[];
  expect((await outcomes()).map((o) => o.probability)).toEqual([60, 25]);
  // Its Overrides use the same editor, in damage scope.
  await outcome(0).locator('[data-action="editOutcome"]').click();
  const overrides = page.locator(".override-editor-dialog");
  await overrides.locator('[data-override-target="baseDamage"] select').selectOption({ label: "Add" });
  await overrides.locator('[data-override-target="baseDamage"] input').fill("5");
  await overrides.locator('[data-action="saveOverrides"]').click();
  await expect.poll(async () => (await outcomes())[0]?.overrides).toEqual({ baseDamage: { type: "add", value: "5" } });
  await outcome(1).locator('[data-action="deleteOutcome"]').click();
  await expect(ordinary).toHaveText("40%");
  // A single chance over 100%, or not above 0%, is refused with a warning
  // too, without losing the scroll position. Earlier warnings are cleared
  // so each check sees its own.
  const notifications = page.locator("#notifications");
  const panels = editor.locator(".dos100-action-tab-panels");
  const scrollTop = () => panels.evaluate((el) => el.scrollTop);
  await outcome(0).locator("input[data-outcome-probability]").scrollIntoViewIfNeeded();
  const scrolled = await scrollTop();
  expect(scrolled).toBeGreaterThan(0);
  for (const [entered, warning] of [["101", "Outcome chances can't total more than 100%."], ["0", "An outcome's chance must be more than 0%."]] as const) {
    await page.evaluate(() => ui.notifications?.clear());
    await outcome(0).locator("input[data-outcome-probability]").fill(entered);
    await outcome(0).locator("input[data-outcome-probability]").press("Tab");
    await expect(notifications).toContainText(warning);
    await expect(ordinary).toHaveText("40%");
    await expect(outcome(0).locator("input[data-outcome-probability]")).toHaveValue("60");
    await expect.poll(scrollTop).toBe(scrolled);
  }

  // Everything persists across closing and reopening.
  await closeApps(page, "action-sheet");
  editor = await openAction();
  await tab("action");
  await expect(editor.locator("tr[data-firing-mode]")).toHaveCount(2);
  await tab("damage");
  await expect(editor.locator("[data-ordinary-probability]")).toHaveText("40%");
  await expect(editor.locator("tr[data-outcome]").first()).toContainText(/5/);

  // A melee Action inherits the Weapon's Reach instead, keeping the
  // inherited representation. Switching type also moves its untouched
  // default Test to that type's usual Characteristic: Warfare Ranged
  // becomes Warfare Melee.
  await tab("action");
  await expect(editor.locator("[data-initiating-tests] tr[data-test-id]")).toContainText(["Warfare Ranged"]);
  await editor.locator('select[name="type"]').selectOption({ label: "Melee Attack" });
  await expect.poll(async () => (await action())["type"]).toBe("meleeAttack");
  // Nothing is written for it: the type's default is read.
  await expect(editor.locator("[data-initiating-tests] tr[data-test-id]")).toContainText(["Warfare Melee"]);
  expect((await action())["tests"]).toBeUndefined();
  await tab("targeting");
  await expect(editor.locator("[data-inherited-range]")).toHaveText("Reach 2");
  expect((await action())["range"]).toEqual({ type: "weapon" });
  // Only a strength-driven Attack offers Strength, on its damage and on
  // its Pierce separately.
  await tab("damage");
  for (const [part, scale, stored] of [["base", "half", { base: "half", pierce: "none" }], ["pierce", "full", { base: "half", pierce: "full" }]] as const) {
    await editor.locator(`select[name="damage.strength.${part}"]`).selectOption(scale);
    await expect.poll(async () => (await action())["damage"]).toMatchObject({ strength: stored });
  }

  // A type that can't inherit the Weapon's range normalizes it to None,
  // and the Weapon option is no longer offered.
  await tab("action");
  await editor.locator('select[name="type"]').selectOption({ label: "Healing" });
  await expect.poll(async () => (await action())["range"]).toEqual({ type: "none" });
  // Its untouched Attack default Test leaves with the Attack.
  await expect(editor.locator("[data-initiating-tests] .dense-table-empty-state")).toHaveText("No initiating Test required.");
  await closeApps(page, "action-sheet");
  editor = await openAction();
  await tab("targeting");
  await expect(editor.locator('select[name="range.type"] option:checked')).toHaveText("None");
  await expect(editor.locator('select[name="range.type"] option', { hasText: "Weapon" })).toHaveCount(0);
  await closeApps(page, "action-sheet");
});
