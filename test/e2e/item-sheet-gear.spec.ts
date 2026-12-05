import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { openTab } from "./support/item-sheet.js";

// Gear authoring, persistence, Action use and lifecycle need Foundry: form
// submits, the Action editor, Item creation, child grants and equipped
// propagation, and the use mechanism's writes. Rendering is covered in
// test/browser/item-sheet-gear.spec.ts; the identity and use rules in
// src/module/items/gear.test.ts.

type Gear = Record<string, unknown> & {
  equipped: boolean;
  nickname: string;
  stacking: { type: string; quantity?: number };
  breakpoints: { value: number; max: number };
  weight: { actual: { base: number; total: number }; felt: { total: number } };
  price: { base: number; total: number };
  actions: { uses: Record<string, unknown>; items: Record<string, { uses: { value: number } }> };
};

async function worldGear(page: Page, name: string, system: Record<string, unknown> = {}): Promise<string> {
  return page.evaluate(async ({ name, system }) => {
    for (const stale of game.items.filter((i) => i.name === name)) await stale.delete();
    const item = await Item.create({ name, type: "gear", system });
    if (!item) throw new Error("Failed to create world Gear.");
    return item.uuid;
  }, { name, system });
}

// The prepared values, derived totals included: a DataModel serializes
// its source, so each field is copied from the live object instead.
async function systemOf(page: Page, uuid: string): Promise<Gear> {
  return page.evaluate((uuid) => {
    const system = fromUuidSync(uuid)!.system as unknown as Record<string, unknown> & { schema: { fields: object } };
    return JSON.parse(JSON.stringify(Object.fromEntries(Object.keys(system.schema.fields).map((key) => [key, system[key]])))) as Gear;
  }, uuid);
}

async function openSheet(page: Page, uuid: string): Promise<Locator> {
  const id = await page.evaluate(async (uuid) => {
    const item = fromUuidSync(uuid)!;
    await item.sheet.render(true);
    return item.sheet.id;
  }, uuid);
  return page.locator(`#${id}`);
}

async function closeSheet(page: Page, uuid: string): Promise<void> {
  await page.evaluate(async (uuid) => { await fromUuidSync(uuid)!.sheet.close(); }, uuid);
}

async function fill(control: Locator, value: string): Promise<void> {
  await control.fill(value);
  await control.press("Tab");
}

// The existing use mechanism (Dos100Item.useAction), as the Dashboard's
// quick use and future Combat tab call it.
async function useAction(page: Page, uuid: string, actionId: string): Promise<void> {
  await page.evaluate(async ({ uuid, actionId }) => {
    await (fromUuidSync(uuid) as unknown as { useAction(id: string): Promise<void> }).useAction(actionId);
  }, { uuid, actionId });
}

// Notifications outlive a test in the shared session, so a warning is
// found by its subject (the Item, or "Item: Action") as well as its text.
const warning = (page: Page, subject: string, text: string) =>
  page.locator("#notifications .notification.warning").filter({ hasText: subject }).filter({ hasText: text });

async function dropOn(page: Page, actorId: string, uuid: string): Promise<void> {
  await page.evaluate(async ({ actorId, uuid }) => {
    await game.actors.get(actorId)!.sheet._onDrop({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid }) } });
  }, { actorId, uuid });
}

async function ownedUuid(page: Page, actorId: string, name: string): Promise<string> {
  return page.evaluate(({ actorId, name }) => game.actors.get(actorId)!.items.find((i) => i.name === name)!.uuid, { actorId, name });
}

test("individual Gear is authored through its sheet, persists, is acquired, and spends an Action's own charges", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const name = `[E2E] Portable Computer ${fixtureLane}`;
  const uuid = await worldGear(page, name);
  let sheet = await openSheet(page, uuid);
  await openTab(sheet, "details");
  const details = sheet.locator('.tab[data-tab="details"]');
  await expect(details.locator("button[data-gear-stacking]")).toHaveText("Individual");
  await expect(sheet.locator("input[data-quantity]")).toHaveCount(0);

  // General properties, then Breakpoints: a new maximum moves an undamaged
  // value with it; a value below it is damage.
  await fill(details.locator('input[name="system.nickname"]'), "Lappy");
  await expect.poll(async () => (await systemOf(page, uuid)).nickname).toBe("Lappy");
  await fill(sheet.locator("input[data-weight-actual]"), "2");
  await expect.poll(async () => (await systemOf(page, uuid)).weight.actual.total).toBe(2);
  await fill(sheet.locator('input[name="system.price.base"]'), "800");
  await expect.poll(async () => (await systemOf(page, uuid)).price.total).toBe(800);
  await fill(sheet.locator("input[data-breakpoints-max]"), "150");
  await expect.poll(async () => (await systemOf(page, uuid)).breakpoints).toEqual({ value: 150, max: 150 });
  await fill(sheet.locator('input[name="system.breakpoints.value"]'), "100");
  await expect.poll(async () => (await systemOf(page, uuid)).breakpoints).toEqual({ value: 100, max: 150 });
  await expect(sheet.locator("[data-breakpoints] [data-condition]")).toHaveText("Cracked");

  // An Action with limited uses of its own, authored in the Action editor.
  await details.locator('[data-action="addAction"]').click();
  await expect(details.locator('[data-action="editAction"]')).toHaveCount(1);
  const actionId = Object.keys((await systemOf(page, uuid)).actions.items)[0]!;
  await details.locator('[data-action="editAction"]').click();
  const editor = page.locator(".action-sheet");
  await expect(editor).toBeVisible();
  await editor.locator('[role="tab"][data-group="primary"][data-tab="usage"]').click();
  await editor.locator('select[name="activation.type"]').selectOption("full");
  await editor.locator('select[name="uses.per"]').selectOption("day");
  await fill(editor.locator('input[name="uses.value"]'), "2");
  await fill(editor.locator('input[name="uses.actionCost.formula"]'), "1");
  await expect.poll(async () => (await page.evaluate((uuid) => JSON.parse(JSON.stringify(fromUuidSync(uuid)!.system["actions"])) as Gear["actions"], uuid)).items[actionId]!.uses)
    .toMatchObject({ per: "day", value: 2, actionCost: { formula: "1" } });
  await editor.locator('[data-action="close"]').click();

  // Persisted across close and reopen.
  await closeSheet(page, uuid);
  sheet = await openSheet(page, uuid);
  await openTab(sheet, "details");
  await expect(sheet.locator('input[name="system.nickname"]')).toHaveValue("Lappy");
  await expect(sheet.locator('input[name="system.breakpoints.value"]')).toHaveValue("100");
  await expect(sheet.locator("input[data-breakpoints-max]")).toHaveValue("150");
  await expect(sheet.locator('.tab[data-tab="details"]').getByRole("row", { name: /New Action/ })).toContainText("2 / 0");
  await closeSheet(page, uuid);

  // Acquired, it is used through the existing mechanism: its own charges
  // spend one at a time, independent of any quantity, and are refused at 0.
  await dropOn(page, actorId, uuid);
  const owned = await ownedUuid(page, actorId, name);
  expect(await systemOf(page, owned)).toMatchObject({ nickname: "Lappy", stacking: { type: "individual" }, breakpoints: { value: 100, max: 150 } });
  await useAction(page, owned, actionId);
  await expect.poll(async () => (await systemOf(page, owned)).actions.items[actionId]!.uses.value).toBe(1);
  await useAction(page, owned, actionId);
  await useAction(page, owned, actionId);
  await expect(warning(page, "Lappy: New Action", "No uses remaining")).toBeVisible();
  expect((await systemOf(page, owned)).actions.items[actionId]!.uses.value).toBe(0);
  expect((await systemOf(page, owned)).stacking).toEqual({ type: "individual" });
  await page.evaluate(async (uuid) => { await fromUuidSync(uuid)?.delete(); }, uuid);
});

test("a stack's quantity drives its totals, is edited from the Inventory, and converts identity only without creating or discarding objects", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const name = `[E2E] Rope ${fixtureLane}`;
  const uuid = await worldGear(page, name, { weight: { actual: { base: 0.5 }, felt: { base: 0.5 } }, price: { base: 3 } });
  const sheet = await openSheet(page, uuid);
  await openTab(sheet, "details");
  const toggle = sheet.locator("button[data-gear-stacking]");

  // Becoming a stack makes a stack of one, whose quantity is then authored.
  await toggle.click();
  await expect.poll(async () => (await systemOf(page, uuid)).stacking).toEqual({ type: "stack", quantity: 1 });
  await expect(toggle).toHaveText("Stackable");
  await fill(sheet.locator("input[data-quantity]"), "4");
  await expect.poll(async () => (await systemOf(page, uuid)).stacking).toEqual({ type: "stack", quantity: 4 });
  expect(await systemOf(page, uuid)).toMatchObject({ weight: { actual: { total: 2 }, felt: { total: 2 } }, price: { total: 12 } });
  await expect(sheet.locator("[data-weight-breakdown]")).toHaveAttribute("data-tooltip", "Stack: 2 kgs");
  // Four objects never collapse into one.
  await toggle.click();
  await expect(warning(page, name, "more than one object")).toBeVisible();
  expect((await systemOf(page, uuid)).stacking).toEqual({ type: "stack", quantity: 4 });
  await closeSheet(page, uuid);

  // Acquired with its quantity, then adjusted from the Inventory.
  await dropOn(page, actorId, uuid);
  const owned = await ownedUuid(page, actorId, name);
  const ownedId = owned.split(".").pop()!;
  const pc = page.locator(`#${await openPcSheet(page, actorId)}`);
  await pc.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  const row = pc.getByRole("region", { name: "Gear", exact: true }).locator(`[data-item-row="${ownedId}"]`);
  await expect(row.locator("[data-quantity] span")).toHaveText("4");
  await row.locator('[data-action="adjustQuantity"][data-delta="1"]').click();
  await expect(row.locator("[data-quantity] span")).toHaveText("5");
  await expect(row).toContainText("2.5 kgs");
  for (let i = 0; i < 4; i++) await row.locator('[data-action="adjustQuantity"][data-delta="-1"]').click();
  await expect(row.locator("[data-quantity] span")).toHaveText("1");

  // The owned sheet agrees, and a stack of one becomes an individual object.
  await row.locator('[data-action="editItem"]').click();
  const ownedSheet = page.locator(".application.sheet.item.gear").filter({ hasText: name });
  await expect(ownedSheet.locator("input[data-quantity]")).toHaveValue("1");
  await openTab(ownedSheet, "details");
  await ownedSheet.locator("button[data-gear-stacking]").click();
  await expect.poll(async () => (await systemOf(page, owned)).stacking).toEqual({ type: "individual" });
  await expect(row.locator("[data-quantity]")).toContainText("—");
  await expect(row.locator('[data-action="adjustQuantity"]')).toHaveCount(0);

  // An exhausted stack can't become one object either.
  await ownedSheet.locator("button[data-gear-stacking]").click();
  await expect.poll(async () => (await systemOf(page, owned)).stacking).toEqual({ type: "stack", quantity: 1 });
  // The owned sheet covers the row; it's set aside while the row is used.
  await ownedSheet.locator('[data-action="close"]').click();
  await row.locator('[data-action="adjustQuantity"][data-delta="-1"]').click();
  await expect(row.locator("[data-quantity] span")).toHaveText("0");
  await row.locator('[data-action="editItem"]').click();
  await openTab(ownedSheet, "details");
  await ownedSheet.locator("button[data-gear-stacking]").click();
  await expect(warning(page, name, "exhausted stack")).toBeVisible();
  expect((await systemOf(page, owned)).stacking).toEqual({ type: "stack", quantity: 0 });
  await ownedSheet.locator('[data-action="close"]').click();
  await page.evaluate(async (uuid) => { await fromUuidSync(uuid)?.delete(); }, uuid);
});

test("single-use Medical Supplies consume their quantity, exhaust without vanishing, unequip and deactivate their child, and copy independently", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const name = `[E2E] Medical Supplies ${fixtureLane}`;
  const action = (id: string, itemCost: string, own: Record<string, unknown> = {}) => ({
    id, img: "icons/svg/item-bag.svg", name: id, identifier: id, description: "", type: "healing",
    activation: { type: "full", cost: null }, target: "", range: { type: "touch" }, area: "", duration: { type: "na", value: "" },
    concentration: false, dismissible: false,
    uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 0, formula: itemCost, perAttack: false }, actionCost: { value: 0, formula: "", perAttack: false }, ...own },
    notes: { effectNotes: [], footnotes: [] }, opposedTest: { options: [], targetFailureEffect: null },
  });
  const ids = await page.evaluate(async ({ actorId, name, items }) => {
    const [gear] = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [{
      name, type: "gear",
      system: {
        equipped: true,
        stacking: { type: "stack", quantity: 10 },
        weight: { actual: { base: 0.25 }, felt: { base: 0.25 } },
        price: { base: 5 },
        actions: { uses: { per: "unlimited", value: 0, max: 0, formula: "" }, items, pinned: false, notes: { effectNotes: [], footnotes: [] } },
        grants: [{ id: "grant00000000001", kind: "child", type: "trait", name: "[E2E] Field Medic", img: "", system: {} }],
      },
    }]);
    return { gear: gear!.id, uuid: gear!.uuid };
  }, {
    actorId,
    name,
    items: {
      dress: action("dress", "1"),
      treat: action("treat", "3"),
      bulk: action("bulk", "7"),
      flare: action("flare", "0", { per: "day", value: 1, max: 1, actionCost: { value: 1, formula: "", perAttack: false } }),
    },
  });
  const uuid = ids.uuid;
  const quantity = async () => (await systemOf(page, uuid)).stacking.quantity;
  type Row = { name: string; active?: boolean; equipped?: boolean; grantedBy?: string; id: string };
  const items = () => page.evaluate((actorId) => game.actors.get(actorId)!.items.map((i) => ({
    id: i.id, name: i.name, active: i.system["active"] as boolean | undefined, equipped: i.system["equipped"] as boolean | undefined,
    grantedBy: i.getFlag("100dos", "grantedBy") as string | undefined,
  })), actorId) as Promise<Row[]>;
  const child = async () => (await items()).filter((i) => i.name === "[E2E] Field Medic");
  // The equipped stack's granted child is active.
  await expect.poll(async () => (await child())[0]?.active).toBe(true);

  // Single is chosen in the shared Uses; availability is the quantity.
  const sheet = await openSheet(page, uuid);
  await openTab(sheet, "details");
  await sheet.locator("select[data-shared-uses-per]").selectOption("single");
  await expect.poll(async () => (await systemOf(page, uuid)).actions.uses).toEqual({ per: "single" });
  await expect(sheet.locator("input[data-single-available]")).toHaveValue("10");
  await expect(sheet.locator('[name^="system.actions.uses."]')).toHaveCount(0);

  // An Action's own charge on one of ten equivalent objects is refused,
  // and nothing is spent.
  await useAction(page, uuid, "flare");
  await expect(warning(page, `${name}: flare`, "Make a separate Item")).toBeVisible();
  expect(await quantity()).toBe(10);
  expect((await systemOf(page, uuid)).actions.items["flare"]!.uses.value).toBe(1);

  // 1-3. One unit, then three; availability follows.
  await useAction(page, uuid, "dress");
  await expect.poll(quantity).toBe(9);
  await useAction(page, uuid, "treat");
  await expect.poll(quantity).toBe(6);
  await expect(sheet.locator("input[data-single-available]")).toHaveValue("6");
  await expect(sheet.locator("input[data-quantity]")).toHaveValue("6");
  // 4. More than remains is refused without change.
  await useAction(page, uuid, "bulk");
  await expect(warning(page, `${name}: bulk`, "No uses remaining")).toBeVisible();
  expect(await quantity()).toBe(6);
  // 5-7. Exactly to zero: the Item stays, its totals are zero, and it is
  // unequipped in the same write, so its child goes inactive.
  await useAction(page, uuid, "treat");
  await useAction(page, uuid, "treat");
  await expect.poll(quantity).toBe(0);
  const exhausted = await systemOf(page, uuid);
  expect(exhausted).toMatchObject({ equipped: false, weight: { actual: { total: 0 }, felt: { total: 0 } }, price: { total: 0 } });
  await expect.poll(async () => (await child())[0]?.active).toBe(false);
  await expect(sheet.locator('input[name="system.equipped"]')).toBeDisabled();
  // 8. Nothing more can be used, not even a free use.
  await useAction(page, uuid, "dress");
  await expect(warning(page, `${name}: dress`, "no objects left")).toBeVisible();
  expect(await quantity()).toBe(0);
  // 9. Recharging restores no quantity.
  await page.evaluate(async (uuid) => {
    const item = fromUuidSync(uuid) as unknown as { rechargeActions(period: string): Promise<void> };
    await item.rechargeActions("day");
    await item.rechargeActions("encounter");
  }, uuid);
  expect(await quantity()).toBe(0);
  await closeSheet(page, uuid);

  // 10. Replenishing from the Inventory restores uses, but doesn't equip.
  const pc = page.locator(`#${await openPcSheet(page, actorId)}`);
  await pc.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  const table = pc.getByRole("region", { name: "Gear", exact: true });
  const row = table.locator(`[data-item-row="${ids.gear}"]`);
  await expect(row.locator('[data-action="toggleItemEquipped"]')).toBeDisabled();
  for (let i = 0; i < 2; i++) await row.locator('[data-action="adjustQuantity"][data-delta="1"]').click();
  await expect(row.locator("[data-quantity] span")).toHaveText("2");
  expect((await systemOf(page, uuid)).equipped).toBe(false);
  expect((await child())[0]!.active).toBe(false);
  await useAction(page, uuid, "dress");
  await expect.poll(quantity).toBe(1);
  // An Action's own charge on the last object is fine: no other member.
  await useAction(page, uuid, "flare");
  await expect.poll(async () => (await systemOf(page, uuid)).actions.items["flare"]!.uses.value).toBe(0);
  expect(await quantity()).toBe(1);

  // Equipped explicitly, the child follows again.
  await row.locator('[data-action="toggleItemEquipped"]').click();
  await expect.poll(async () => (await child())[0]?.active).toBe(true);

  // A duplicate copies the represented quantity with its own child; the
  // original's child stays its own, and deleting the copy spares both.
  await row.locator('[data-action="duplicateItem"]').click();
  await expect.poll(async () => (await child()).length).toBe(2);
  const all = await items();
  const copy = all.find((i) => i.name === `${name} (Copy)`)!;
  const copyUuid = await ownedUuid(page, actorId, copy.name);
  expect((await systemOf(page, copyUuid)).stacking).toEqual({ type: "stack", quantity: 1 });
  expect((await child()).map((c) => c.grantedBy).sort()).toEqual([ids.gear, copy.id].sort());
  await table.locator(`[data-item-row="${copy.id}"] [data-action="deleteItem"]`).click();
  await expect.poll(async () => (await child()).map((c) => c.grantedBy)).toEqual([ids.gear]);
  expect((await items()).find((i) => i.id === ids.gear)).toMatchObject({ equipped: true });
  expect((await child())[0]!.active).toBe(true);
});
