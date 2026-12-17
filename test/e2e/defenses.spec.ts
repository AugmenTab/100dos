// Materials, Attack Properties, condition identities and Defenses in a
// live world: authored through each set's dialog on a Weapon, its Action
// and an Effect (save, cancel, close, clear, a concurrent change; an
// Action's inheritance both ways; the Action deleted while a draft is
// open), keeping the sheet's tab and scroll at every offset, and the Defense Builder
// (reshaping as the target changes); the Defense shown on Basics, and
// withdrawn when its Item stops contributing, leaving the Actor's own data
// alone. Rendering is browser-tier (item-sheet-defenses.spec.ts,
// pc-sheet-basics.spec.ts).
import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";
import { openPcSheet } from "./support/pc-sheet.js";

const ACTION_STUB = {
  activation: { type: "full", cost: null },
  uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
};

async function systemOf(page: Page, actorId: string, itemId: string): Promise<Record<string, unknown>> {
  return page.evaluate(({ actorId, itemId }) => JSON.parse(JSON.stringify(game.actors.get(actorId)!.items.get(itemId)!.system)) as Record<string, unknown>, { actorId, itemId });
}

test("identities and Defenses are authored on Items, shown on Basics, and withdrawn with their Item", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const actionId = await page.evaluate(() => foundry.utils.randomID());
  const ids = await page.evaluate(async ({ actorId, actionId, stub }) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [
      { name: "[E2E] Sabre", type: "weapon", system: { actions: { items: { [actionId]: { id: actionId, name: "Slash", type: "meleeAttack", range: { type: "melee", reach: "0" }, ...stub } } } } },
      { name: "[E2E] Venom", type: "effect" },
      { name: "[E2E] Lycanthropy", type: "trait", system: { active: true } },
    ]);
    return { weapon: actor.items.getName("[E2E] Sabre")!.id, effect: actor.items.getName("[E2E] Venom")!.id, trait: actor.items.getName("[E2E] Lycanthropy")!.id };
  }, { actorId, actionId, stub: ACTION_STUB });

  // Each identity set is a summary with one Edit control; its dialog
  // edits a draft that Save writes once, normalized, and Cancel or the
  // window's close writes nothing. Every step runs with the sheet
  // scrolled away from the top, and the sheet keeps that view.
  const dialog = page.locator(".application.dos100-list-editor-dialog");
  const rows = dialog.locator("li[data-index] input");
  const panelsOf = (sheet: Locator, selector: string) => sheet.locator(selector);
  const at = async (panels: Locator, offset: number): Promise<number> => {
    await panels.evaluate((el, offset) => { el.scrollTop = Math.min(offset, el.scrollHeight - el.clientHeight); }, offset);
    return panels.evaluate((el) => el.scrollTop);
  };
  const top = (panels: Locator) => panels.evaluate((el) => el.scrollTop);
  // Opens a set's dialog without scrolling the sheet: the click is the
  // control's own, wherever the view is.
  const edit = async (editor: Locator) => {
    await expect(dialog).toHaveCount(0);
    await editor.locator('[data-action="editIdentities"]').evaluate((button: HTMLElement) => button.click());
    await expect(dialog).toBeVisible();
  };
  const save = async () => {
    await dialog.locator('[data-action="saveAndClose"]').click();
    await expect(dialog).toHaveCount(0);
  };

  // A Weapon's Materials: typed with a repeat and a blank, saved as one
  // normalized set; a Cancel and a window close change nothing.
  const weaponSheet = page.locator(`#${await openItemSheet(page, actorId, ids.weapon)}`);
  await page.evaluate((id) => foundry.applications.instances.get(id)!.setPosition({ height: 360 }), (await weaponSheet.getAttribute("id"))!);
  await openTab(weaponSheet, "details");
  const weaponPanels = panelsOf(weaponSheet, ".dos100-item-tab-panels");
  const materials = weaponSheet.locator('[data-identity-editor="materials"]');
  await expect(materials.locator("[data-identity-none]")).toHaveText("None");
  await expect(materials.locator("input, li button")).toHaveCount(0);
  for (const offset of [40, 90]) {
    const view = await at(weaponPanels, offset);
    await edit(materials);
    await dialog.locator('[data-action="addRow"]').click();
    await rows.last().fill(offset === 40 ? "Discarded" : "Also discarded");
    if (offset === 40) await dialog.locator('[data-action="cancelDialog"]').click();
    else await dialog.locator('.window-header [data-action="close"]').click();
    await expect(dialog).toHaveCount(0);
    expect((await systemOf(page, actorId, ids.weapon))["materials"]).toEqual([]);
    expect(await top(weaponPanels), `cancel at ${offset}`).toBe(view);
  }
  let view = await at(weaponPanels, 60);
  await edit(materials);
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill(" Silver ");
  await rows.last().press("Enter");
  await rows.last().fill("cold-iron");
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill("SILVER");
  await dialog.locator('[data-action="addRow"]').click();
  // Nothing is written while the draft is open.
  expect((await systemOf(page, actorId, ids.weapon))["materials"]).toEqual([]);
  await save();
  await expect.poll(async () => (await systemOf(page, actorId, ids.weapon))["materials"]).toEqual(["Silver", "cold-iron"]);
  await expect(materials.locator("li.dos100-pill")).toHaveText(["Silver", "cold-iron"]);
  expect(await top(weaponPanels), "save").toBe(view);
  // Removing one: the draft holds what's stored.
  view = await at(weaponPanels, 30);
  await edit(materials);
  await expect.poll(() => rows.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))).toEqual(["Silver", "cold-iron"]);
  await dialog.locator('[data-action="deleteRow"][data-index="1"]').click();
  await save();
  await expect.poll(async () => (await systemOf(page, actorId, ids.weapon))["materials"]).toEqual(["Silver"]);
  expect(await top(weaponPanels), "remove").toBe(view);
  // A set changed meanwhile (another client) isn't overwritten.
  await edit(materials);
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill("Stale");
  await page.evaluate(async ({ actorId, weapon }) => {
    await game.actors.get(actorId)!.items.get(weapon)!.update({ "system.materials": ["Silver", "Gold"] });
  }, { actorId, weapon: ids.weapon });
  await save();
  await expect(page.locator("#notifications")).toContainText("Materials changed while it was being edited");
  expect((await systemOf(page, actorId, ids.weapon))["materials"]).toEqual(["Silver", "Gold"]);
  await page.evaluate(async ({ actorId, weapon }) => {
    await game.actors.get(actorId)!.items.get(weapon)!.update({ "system.materials": ["Silver"] });
  }, { actorId, weapon: ids.weapon });

  // The Weapon's Attack Properties, the same dialog: cancel, save, clear.
  const properties = weaponSheet.locator('[data-identity-editor="attackProperties"]');
  const weaponProperties = async () => (await systemOf(page, actorId, ids.weapon))["attackProperties"];
  view = await at(weaponPanels, 70);
  await edit(properties);
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill("Discarded");
  await dialog.locator('[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  expect(await weaponProperties()).toEqual([]);
  expect(await top(weaponPanels), "property cancel").toBe(view);
  view = await at(weaponPanels, 100);
  await edit(properties);
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill("Magical");
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill("blessed");
  await save();
  await expect.poll(weaponProperties).toEqual(["Magical", "blessed"]);
  await expect(properties.locator("li.dos100-pill")).toHaveText(["Magical", "blessed"]);
  expect(await top(weaponPanels), "property save").toBe(view);
  view = await at(weaponPanels, 50);
  await edit(properties);
  await dialog.locator('[data-action="deleteRow"][data-index="1"]').click();
  await dialog.locator('[data-action="deleteRow"][data-index="0"]').click();
  await save();
  await expect.poll(weaponProperties).toEqual([]);
  await expect(properties.locator("[data-identity-none]")).toHaveText("None");
  expect(await top(weaponPanels), "property clear").toBe(view);
  await expect(weaponSheet.locator('[role="tabpanel"][data-tab="details"]')).toHaveClass(/active/);
  // The Action below inherits Magical.
  await page.evaluate(async ({ actorId, weapon }) => {
    await game.actors.get(actorId)!.items.get(weapon)!.update({ "system.attackProperties": ["Magical"] });
  }, { actorId, weapon: ids.weapon });

  // The Action inherits the Weapon's until it authors its own: opening
  // and cancelling keep it inherited; unticking Inherit and saving an
  // empty draft makes it explicitly none; its own set saves; Inherit
  // again goes back to null.
  await weaponSheet.locator(`button[data-action="editAction"][data-identifier="${actionId}"]`).click();
  const actionSheet = page.locator(".action-sheet");
  await page.evaluate((id) => foundry.applications.instances.get(id)!.setPosition({ height: 320 }), (await actionSheet.getAttribute("id"))!);
  await actionSheet.locator('[role="tab"][data-group="primary"][data-tab="action"]').click();
  const actionPanels = panelsOf(actionSheet, ".dos100-action-tab-panels");
  const own = actionSheet.locator('[data-identity-editor="materials"]');
  const attack = async () => ((await systemOf(page, actorId, ids.weapon))["actions"] as { items: Record<string, { attack?: { materials?: string[] | null } }> }).items[actionId]!.attack;
  await expect(own.locator("[data-identity-inherited]")).toHaveText("Inherited: Silver");
  await expect(own.locator("input, li button")).toHaveCount(0);

  view = await at(actionPanels, 180);
  await edit(own);
  await expect(dialog.getByLabel("Inherit Materials")).toBeChecked();
  await expect(dialog.locator("[data-list-inactive]")).toHaveText("Inherited: Silver");
  await dialog.locator('[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  expect((await attack())?.materials ?? null).toBeNull();
  expect(await top(actionPanels), "action cancel").toBe(view);

  view = await at(actionPanels, 240);
  await edit(own);
  await dialog.getByLabel("Inherit Materials").uncheck();
  await expect(dialog.locator("li.empty-state")).toHaveText("None");
  await save();
  await expect.poll(async () => (await attack())?.materials).toEqual([]);
  await expect(own.locator("[data-identity-none]")).toHaveText("None");
  expect(await top(actionPanels), "action explicitly none").toBe(view);

  view = await at(actionPanels, 120);
  await edit(own);
  await expect(dialog.getByLabel("Inherit Materials")).not.toBeChecked();
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill("Bone");
  await save();
  await expect.poll(async () => (await attack())?.materials).toEqual(["Bone"]);
  await expect(own.locator("li.dos100-pill")).toHaveText(["Bone"]);
  expect(await top(actionPanels), "action own").toBe(view);

  view = await at(actionPanels, 200);
  await edit(own);
  await dialog.getByLabel("Inherit Materials").check();
  await save();
  await expect.poll(async () => (await attack())?.materials).toBeNull();
  await expect(own.locator("[data-identity-inherited]")).toHaveText("Inherited: Silver");
  expect(await top(actionPanels), "action inherit").toBe(view);

  // Its Attack Properties the same way, across repeated edits: cancel
  // keeps them inherited, explicitly none ([]) is distinct from inherited
  // (null), its own set saves and clears, and Inherit goes back to null.
  const ownProperties = actionSheet.locator('[data-identity-editor="properties"]');
  const inherit = dialog.getByLabel("Inherit Attack Properties");
  const actionProperties = async () => {
    const attack = ((await systemOf(page, actorId, ids.weapon))["actions"] as { items: Record<string, { attack?: { properties?: string[] | null } }> }).items[actionId]!.attack;
    return attack?.properties ?? null;
  };
  await expect(ownProperties.locator("[data-identity-inherited]")).toHaveText("Inherited: Magical");
  const steps: { offset: number; label: string; act: () => Promise<void>; stored: string[] | null; shows: (summary: Locator) => Promise<void> }[] = [
    {
      offset: 220, label: "properties cancel", stored: null,
      act: async () => {
        await expect(inherit).toBeChecked();
        await inherit.uncheck();
        await dialog.locator('[data-action="cancelDialog"]').click();
        await expect(dialog).toHaveCount(0);
      },
      shows: (summary) => expect(summary.locator("[data-identity-inherited]")).toHaveText("Inherited: Magical"),
    },
    {
      offset: 160, label: "properties explicitly none", stored: [],
      act: async () => { await inherit.uncheck(); await save(); },
      shows: (summary) => expect(summary.locator("[data-identity-none]")).toHaveText("None"),
    },
    {
      offset: 260, label: "properties own", stored: ["Holy", "Cursed"],
      act: async () => {
        await expect(inherit).not.toBeChecked();
        for (const value of ["Holy", "Cursed", "holy"]) {
          await dialog.locator('[data-action="addRow"]').click();
          await rows.last().fill(value);
        }
        await save();
      },
      shows: (summary) => expect(summary.locator("li.dos100-pill")).toHaveText(["Holy", "Cursed"]),
    },
    {
      offset: 140, label: "properties cleared", stored: [],
      act: async () => {
        await dialog.locator('[data-action="deleteRow"][data-index="1"]').click();
        await dialog.locator('[data-action="deleteRow"][data-index="0"]').click();
        await save();
      },
      shows: (summary) => expect(summary.locator("[data-identity-none]")).toHaveText("None"),
    },
    {
      offset: 200, label: "properties inherit", stored: null,
      act: async () => { await inherit.check(); await save(); },
      shows: (summary) => expect(summary.locator("[data-identity-inherited]")).toHaveText("Inherited: Magical"),
    },
  ];
  for (const step of steps) {
    view = await at(actionPanels, step.offset);
    expect(view, `${step.label}: scrolled`).toBeGreaterThan(0);
    await edit(ownProperties);
    await step.act();
    await expect.poll(actionProperties, step.label).toEqual(step.stored);
    await step.shows(ownProperties);
    // Kept, or clamped where the content got shorter.
    const max = await actionPanels.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(await top(actionPanels), step.label).toBe(Math.min(view, max));
    await expect(actionSheet.locator('[role="tabpanel"][data-tab="action"]')).toHaveClass(/active/);
  }

  // The Action deleted (another window or client) while a draft is open:
  // its editor closes, and saving the draft warns and writes nothing,
  // never recreating the Action.
  await edit(own);
  await dialog.getByLabel("Inherit Materials").uncheck();
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill("Orphaned");
  await page.evaluate(async ({ actorId, weapon, actionId }) => {
    await game.actors.get(actorId)!.items.get(weapon)!.update({ "system.actions.items": { [actionId]: new foundry.data.operators.ForcedDeletion() } });
  }, { actorId, weapon: ids.weapon, actionId });
  await expect(actionSheet).toHaveCount(0);
  await save();
  await expect(page.locator("#notifications")).toContainText("Materials can no longer be edited here");
  const actions = ((await systemOf(page, actorId, ids.weapon))["actions"] as { items: Record<string, unknown> }).items;
  expect(actions[actionId]).toBeUndefined();

  // An Effect's condition identities, suggested from the Statuses; saved,
  // then cleared.
  const effectSheet = page.locator(`#${await openItemSheet(page, actorId, ids.effect)}`);
  await page.evaluate((id) => foundry.applications.instances.get(id)!.setPosition({ height: 320 }), (await effectSheet.getAttribute("id"))!);
  await openTab(effectSheet, "details");
  const effectPanels = panelsOf(effectSheet, ".dos100-item-tab-panels");
  const conditions = effectSheet.locator('[data-identity-editor="conditions"]');
  view = await at(effectPanels, 50);
  await edit(conditions);
  await expect(dialog.locator("datalist option").first()).toHaveAttribute("value", "Asleep");
  await dialog.locator('[data-action="addRow"]').click();
  await rows.last().fill("Poison");
  await save();
  await expect.poll(async () => (await systemOf(page, actorId, ids.effect))["conditions"]).toEqual(["Poison"]);
  expect(await top(effectPanels), "condition save").toBe(view);
  view = await at(effectPanels, 80);
  await edit(conditions);
  await dialog.locator('[data-action="deleteRow"][data-index="0"]').click();
  await save();
  await expect.poll(async () => (await systemOf(page, actorId, ids.effect))["conditions"]).toEqual([]);
  expect(await top(effectPanels), "condition clear").toBe(view);
  await expect(conditions.locator("[data-identity-none]")).toHaveText("None");
  await page.evaluate(async (id) => foundry.applications.instances.get(id)?.close(), (await effectSheet.getAttribute("id"))!);
  // The Effect keeps Poison for the Defense below.
  await page.evaluate(async ({ actorId, effect }) => {
    await game.actors.get(actorId)!.items.get(effect)!.update({ "system.conditions": ["Poison"] });
  }, { actorId, effect: ids.effect });

  // A Defense in the Builder: reshaped by its target, then a criterion added.
  const traitSheet = page.locator(`#${await openItemSheet(page, actorId, ids.trait)}`);
  await openTab(traitSheet, "details");
  await traitSheet.locator('[data-item-defenses] [data-action="addDefense"]').click();
  const builder = page.locator(".defense-builder-dialog");
  await builder.getByLabel("Name").fill("Non-Silver");
  // A Special Rule with a value can be modified numerically; switching to
  // one without a value (Headshot) reshapes it to suppression.
  const operation = builder.getByLabel("Operation", { exact: true });
  await builder.getByLabel("Acts on").selectOption("specialRule");
  await builder.getByLabel("Special Rule").selectOption("flame");
  await operation.selectOption("numeric");
  await expect(builder.locator('[name="operand"]')).toHaveCount(1);
  await builder.getByLabel("Special Rule").selectOption("headshot");
  await expect(operation).toHaveValue("suppress");
  await expect(operation.locator('option[value="numeric"]')).toHaveCount(0);
  await expect(builder.locator('[name="operand"]')).toHaveCount(0);
  await builder.getByLabel("Acts on").selectOption("damage");
  await builder.locator('[name="operationType"]').selectOption("scale");
  await builder.locator('[name="operand"]').fill("0.5");
  // Pierce has no stage; Damage does again.
  await builder.getByLabel("Acts on").selectOption("pierce");
  await expect(builder.locator('[name="stage"]')).toHaveCount(0);
  await expect(builder.getByLabel("Name")).toHaveValue("Non-Silver");
  await builder.getByLabel("Acts on").selectOption("damage");
  await expect(builder.getByLabel("Applies", { exact: true })).toHaveValue("beforeDr");
  await builder.locator('[data-action="addCriterion"]').click();
  const criteria = builder.locator("tr[data-criterion-key]");
  await criteria.nth(0).locator('select[name$=".list"]').selectOption("exclude");
  await criteria.nth(0).locator('input[name$=".value"]').fill("Silver");
  // Two more rows; then, with no render between, the first moves to
  // another list and the third is removed: the third is the one that goes.
  await builder.locator('[data-action="addCriterion"]').click();
  await criteria.nth(1).locator('input[name$=".value"]').fill("Bone");
  await builder.locator('[data-action="addCriterion"]').click();
  await criteria.nth(2).locator('input[name$=".value"]').fill("Steel");
  await criteria.nth(1).locator('select[name$=".list"]').selectOption("any");
  await criteria.nth(0).locator('select[name$=".list"]').selectOption("all");
  await criteria.nth(2).locator('[data-action="removeCriterion"]').click();
  await expect(criteria).toHaveCount(2);
  await expect(criteria.nth(0).locator('input[name$=".value"]')).toHaveValue("Silver");
  await expect(criteria.nth(1).locator('input[name$=".value"]')).toHaveValue("Bone");
  await expect(criteria.nth(1).locator('select[name$=".list"]')).toHaveValue("any");
  await criteria.nth(0).locator('select[name$=".list"]').selectOption("exclude");
  await builder.locator('[data-action="saveAndClose"]').click();
  await expect(builder).toHaveCount(0);
  await expect.poll(async () => (await systemOf(page, actorId, ids.trait))["defenses"]).toMatchObject([
    { name: "Non-Silver", classification: "resistance", target: "damage", rule: null, operation: { kind: "numeric", type: "scale", value: "0.5", stage: "beforeDr" }, match: { all: [], any: [{ type: "material", value: "Bone" }], exclude: [{ type: "material", value: "Silver" }] }, stacking: null },
  ]);

  // Basics shows it; deactivating the Trait withdraws it and nothing else.
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "record");
  const defenses = sheet.locator('[data-tab="basics"] [data-basics-defenses]');
  await expect(defenses.getByRole("list", { name: "Damage Resistances" }).locator("li")).toHaveText("Non-Silver ×0.5");
  const actorSource = () => page.evaluate((actorId) => JSON.stringify(game.actors.get(actorId)!.toObject().system), actorId);
  const before = await actorSource();
  await page.evaluate(async ({ actorId, trait }) => {
    await game.actors.get(actorId)!.items.get(trait)!.update({ "system.active": false });
  }, { actorId, trait: ids.trait });
  await expect(defenses.locator(".dos100-hint")).toHaveText("No Defenses.");
  expect(await actorSource()).toBe(before);
  expect(((await systemOf(page, actorId, ids.trait))["defenses"] as unknown[]).length).toBe(1);

  // Deleting the Item, or the Actor holding it, renders nothing in an open
  // Action editor: it closes itself rather than stay on a deleted Action.
  const openEditor = async (itemSheet: Locator, itemId: string) => {
    const id = await page.evaluate(async ({ actorId, itemId, stub }) => {
      const id = foundry.utils.randomID();
      await game.actors.get(actorId)!.items.get(itemId)!.update({ [`system.actions.items.${id}`]: { id, name: "Howl", type: "other", range: { type: "none" }, ...stub } });
      return id;
    }, { actorId, itemId, stub: ACTION_STUB });
    // The control's own click: the PC sheet is over this one now.
    await itemSheet.locator(`button[data-action="editAction"][data-identifier="${id}"]`).evaluate((button: HTMLElement) => button.click());
    await expect(actionSheet).toHaveCount(1);
  };
  await openEditor(weaponSheet, ids.weapon);
  await page.evaluate(async ({ actorId, weapon }) => { await game.actors.get(actorId)!.items.get(weapon)!.delete(); }, { actorId, weapon: ids.weapon });
  await expect(actionSheet).toHaveCount(0);
  await openEditor(traitSheet, ids.trait);
  await page.evaluate(async (actorId) => { await game.actors.get(actorId)!.delete(); }, actorId);
  await expect(actionSheet).toHaveCount(0);
});
