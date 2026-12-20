// The Action editor keeps its view through every kind of render: its own
// explicit render (as its edits and dependent refreshes do), another
// client's update, and a dialog's save, focus included. A deliberate tab
// change starts the new tab at its top, and content that got shorter
// clamps the position rather than jumping to the top. The owning Item
// sheet, refreshed by the Action's edits, keeps its own view too.
// Every step's render path existed before the identity dialogs, so this
// also ran against the cached restore it replaced (which failed it), and
// against fields hidden after Foundry's restore (which shifted the view).
import { type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";

const ACTION_STUB = {
  activation: { type: "full", cost: null },
  uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
};

// Two frames: after Foundry's synchronous restore and anything a sheet
// schedules after it.
const settled = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

test("the Action editor keeps its scroll and focus through renders, updates and dialog saves; a tab change starts at the top; shrinking clamps", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const actionId = await page.evaluate(() => foundry.utils.randomID());
  const weaponId = await page.evaluate(async ({ actorId, actionId, stub }) => {
    const [doc] = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [{
      name: "[E2E] Scroll Sabre", type: "weapon",
      system: { actions: { items: { [actionId]: { id: actionId, name: "Slash", type: "meleeAttack", range: { type: "melee", reach: "0" }, ...stub } } } },
    }]);
    return doc!.id;
  }, { actorId, actionId, stub: ACTION_STUB });

  const itemSheet = page.locator(`#${await openItemSheet(page, actorId, weaponId)}`);
  await openTab(itemSheet, "details");
  await itemSheet.locator(`button[data-action="editAction"][data-identifier="${actionId}"]`).click();
  const sheet = page.locator(".action-sheet");
  await expect(sheet).toBeVisible();
  const appId = (await sheet.getAttribute("id"))!;
  await page.evaluate((id) => foundry.applications.instances.get(id)!.setPosition({ height: 220 }), appId);
  // The Damage tab: its outcomes are a section only Attacks show.
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="damage"]').click();
  const panels = sheet.locator(".dos100-action-tab-panels");
  const scroll = () => panels.evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
  const scrollTo = async (top: number) => {
    await panels.evaluate((el, top) => { el.scrollTop = top; }, top);
    await settled(page);
  };
  expect((await scroll()).max).toBeGreaterThan(150);

  // Its own explicit render, at several offsets (a cached position can
  // only be an older one), the deepest below the sections only some
  // Action types show, which must not shift the content under it.
  for (const offset of [120, 60, (await scroll()).max - 10]) {
    await scrollTo(offset);
    await page.evaluate((id) => foundry.applications.instances.get(id)!.render(), appId);
    await settled(page);
    expect((await scroll()).top, `explicit render at ${offset}`).toBe(offset);
  }

  // Another client's update to the Action (its attack's Materials).
  await scrollTo(100);
  await page.evaluate(async ({ actorId, weaponId, actionId }) => {
    await game.actors.get(actorId)!.items.get(weaponId)!.update({ [`system.actions.items.${actionId}.attack.materials`]: ["Bone"] });
  }, { actorId, weaponId, actionId });
  await settled(page);
  expect((await scroll()).top, "another client's update").toBe(100);

  // A dialog's save: the Special Rules editor. Clicking its control
  // scrolls that into view; the view to keep is the one it opened from.
  await sheet.locator('[data-action="editSpecialRules"]').click();
  const rules = page.locator(".application.special-rules-dialog");
  await expect(rules).toBeVisible();
  const opened = (await scroll()).top;
  expect(opened).toBeGreaterThan(0);
  await rules.locator('[data-rule-id-row="acid"] select').selectOption({ label: "Add" });
  await rules.locator('[data-rule-id-row="acid"] input').fill("1");
  await rules.locator('[data-action="saveAndClose"]').click();
  await expect(rules).toHaveCount(0);
  await expect(sheet.locator(".dos100-special-rules-section li")).toHaveCount(1);
  await settled(page);
  expect((await scroll()).top, "a dialog's save").toBe(opened);

  // Focus survives a render, and so does the position.
  const bonus = sheet.locator('[name="damage.base"]');
  await bonus.scrollIntoViewIfNeeded();
  await bonus.focus();
  const focused = (await scroll()).top;
  await page.evaluate((id) => foundry.applications.instances.get(id)!.render(), appId);
  await settled(page);
  await expect(sheet.locator('[name="damage.base"]')).toBeFocused();
  expect((await scroll()).top, "focus render").toBe(focused);

  // The owning Item sheet, refreshed by the Action's edits, keeps its own.
  const itemPanels = itemSheet.locator(".dos100-item-tab-panels");
  await page.evaluate((id) => foundry.applications.instances.get(id)!.setPosition({ height: 300 }), (await itemSheet.getAttribute("id"))!);
  await itemPanels.evaluate((el) => { el.scrollTop = 150; });
  const itemTop = await itemPanels.evaluate((el) => el.scrollTop);
  expect(itemTop).toBeGreaterThan(0);
  await sheet.locator('[name="damage.base"]').fill("5");
  await sheet.locator('[name="damage.base"]').press("Tab");
  await expect.poll(() => page.evaluate(({ actorId, weaponId, actionId }) =>
    (game.actors.get(actorId)!.items.get(weaponId)!.system as { actions: { items: Record<string, { damage?: { base?: string } }> } }).actions.items[actionId]!.damage?.base, { actorId, weaponId, actionId })).toBe("5");
  await settled(page);
  expect(await itemPanels.evaluate((el) => el.scrollTop), "the parent's refresh").toBe(itemTop);

  // A deliberate tab change starts at the top; coming back does too.
  await scrollTo(100);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="usage"]').click();
  await settled(page);
  expect((await scroll()).top, "changed tab").toBe(0);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="damage"]').click();
  await settled(page);
  expect((await scroll()).top, "changed back").toBe(0);

  // Shorter content: the position is clamped to the new end, not reset.
  const end = (await scroll()).max;
  await scrollTo(end);
  await page.evaluate(async ({ actorId, weaponId, actionId }) => {
    // Other with a payload keeps the Damage tab but loses the outcomes.
    await game.actors.get(actorId)!.items.get(weaponId)!.update({ [`system.actions.items.${actionId}.type`]: "other", [`system.actions.items.${actionId}.dealsDamage`]: true });
  }, { actorId, weaponId, actionId });
  await settled(page);
  const shrunk = await scroll();
  expect(shrunk.max, "content got shorter").toBeLessThan(end);
  expect(shrunk.top, "clamped to the new end").toBe(shrunk.max);

  await page.evaluate(async () => {
    for (const app of [...foundry.applications.instances.values()]) if (app.element?.classList.contains("action-sheet")) await app.close();
  });
});
