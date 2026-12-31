import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";
import { openPcSheet } from "./support/pc-sheet.js";

// The inventory workflows Phase 02 left unexercised in a live world:
// Workbench drag-and-drop and its Magazine entry point, Battery and Tank
// controls, the Unload & Delete choices, the owned internal Magazine's
// presentation, and cross-Actor copying. Each test is one journey sharing
// one fixture; the planners' rules are covered by the unit tier.

const physical = { carried: true, equipped: false };
const rounds = (name: string, quantity: number, abbreviation: string, caliber = "9mm") => ({
  name,
  type: "ammunition",
  system: { ...physical, caliber, abbreviation, quantity, weight: { actual: { base: 0.01 }, felt: { base: 0.01 } }, price: { base: 1 } },
});
const rifle = (name: string) => ({
  name,
  type: "weapon",
  system: { ...physical, ammunition: { type: "detachable", families: ["stanag"], caliber: "9mm", magazineId: null } },
});
const box = (name: string, capacity = 10) => ({ name, type: "magazine", system: { ...physical, family: "STANAG", caliber: "9mm", capacity } });
const shotgun = (name: string) => ({
  name,
  type: "weapon",
  system: { ...physical, ammunition: { type: "internal", magazineId: null, magazine: { name: "", caliber: "12 gauge", capacity: 6, storageType: "tube" } } },
});

type Row = { id: string; name: string; type: string; system: Record<string, unknown> };
type Storage = { type: string; value?: number; ammunition?: unknown; sequence?: { ammunitionId: string; quantity: number }[]; pattern?: unknown };

async function items(page: Page, actorId: string): Promise<Row[]> {
  return page.evaluate((actorId) => {
    const actor = game.actors.get(actorId);
    if (!actor) throw new Error("no actor");
    return actor.items.map((item) => ({ id: item.id, name: item.name, type: item.type, system: JSON.parse(JSON.stringify(item.system)) as Record<string, unknown> }));
  }, actorId);
}

async function create(page: Page, actorId: string, data: object[]): Promise<Record<string, string>> {
  return page.evaluate(async ({ actorId, data }) => {
    const docs = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", data);
    return Object.fromEntries(docs.map((d) => [d.name, d.id]));
  }, { actorId, data });
}

// Fills a Magazine to capacity from one stack through the inventory API
// (setup, not the behavior under test). A Refill repeats its pattern to
// capacity, so the Magazine's capacity is what decides how much loads.
async function load(page: Page, actorId: string, magazineId: string, stackId: string): Promise<void> {
  const result = await page.evaluate(async ({ actorId, magazineId, stackId }) => {
    const actor = game.actors.get(actorId)!;
    const api = game.dos100.inventory;
    const plan = api.planners.planRefill(api.view(actor), magazineId, [{ snapshot: api.snapshot(actor.items.get(stackId)), quantity: 1 }]);
    if (!plan.ok) return plan;
    return api.submit(actor, plan.value, "[E2E] setup");
  }, { actorId, magazineId, stackId });
  expect(result.ok, JSON.stringify(result)).toBe(true);
}

const find = (all: Row[], name: string) => all.find((i) => i.name === name);
const storageOf = (all: Row[], id: string) => all.find((i) => i.id === id)?.system["storage"] as Storage | undefined;
const stored = (all: Row[], id: string) => (storageOf(all, id)?.sequence ?? []).reduce((sum, run) => sum + run.quantity, 0);
const quantityOf = (all: Row[], name: string) => (find(all, name)?.system["quantity"] as number | undefined) ?? 0;
// By Weapon name: an internal Magazine is named after its Weapon.
const linkOf = (all: Row[], name: string) =>
  ((all.find((i) => i.type === "weapon" && i.name === name)?.system["ammunition"] as { magazineId?: string | null } | undefined)?.magazineId) ?? null;

// The loaded rounds head first, by abbreviation.
function sequenceOf(all: Row[], id: string): string[] {
  const storage = storageOf(all, id) as { ammunition: Record<string, { abbreviation: string }>; sequence: { ammunitionId: string; quantity: number }[] };
  return storage.sequence.flatMap((run) => Array<string>(run.quantity).fill(storage.ammunition[run.ammunitionId]!.abbreviation));
}

const workbench = (page: Page, magazineId: string) =>
  page.locator(".ammunition-workbench").filter({ has: page.locator(`[data-workbench-magazine="${magazineId}"]`) });

async function closeWorkbenches(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (const app of [...foundry.applications.instances.values()]) {
      if (app.element?.classList.contains("ammunition-workbench")) await app.close();
    }
  });
}

// Clicks a control on a Magazine's sheet (Details tab), then closes the
// sheet. Its Refill, or a Tank's Fill, opens the Magazine's Workbench,
// which then covers the sheet's close button.
async function useMagazineSheet(page: Page, actorId: string, magazineId: string, action: string): Promise<void> {
  const sheetId = await openItemSheet(page, actorId, magazineId);
  const sheet = page.locator(`#${sheetId}`);
  await openTab(sheet, "details");
  await sheet.locator(`[data-action="${action}"]`).click();
  await page.evaluate(async (id) => foundry.applications.instances.get(id)?.close(), sheetId);
  await expect(sheet).toHaveCount(0);
}

async function inventoryTab(page: Page, actorId: string) {
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  return sheet;
}

test("the Workbench reorders a draft pattern by drag-and-drop, persists nothing until confirmed, and installs from the Magazine's side", async ({ foundryPage: page, fixtureLane }) => {
  await closeWorkbenches(page);
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await create(page, actorId, [rounds("[E2E] FMJ", 40, "F"), rounds("[E2E] Tracer", 10, "T"), rifle("[E2E] Rifle"), box("[E2E] Box"), box("[E2E] Spare")]);

  // The Box is a spare while its rounds are edited; it goes in afterwards.
  await useMagazineSheet(page, actorId, ids["[E2E] Box"]!, "refillMagazine");
  const bench = workbench(page, ids["[E2E] Box"]!);

  // Draft F×2, T×1, then drag the Tracer row above the FMJ row.
  await bench.locator('tr[data-pattern-row="0"] select').selectOption({ label: "[E2E] FMJ [F]" });
  await bench.locator('tr[data-pattern-row="0"] input[type=number]').fill("2");
  await bench.locator('tr[data-pattern-row="0"] input[type=number]').press("Tab");
  await bench.locator('[data-action="addPatternRow"]').click();
  await bench.locator('tr[data-pattern-row="1"] select').selectOption({ label: "[E2E] Tracer [T]" });
  await expect(bench.locator("[data-workbench-preview] li")).toHaveText(["F ×2", "T ×1", "F ×2", "T ×1", "F ×2", "T ×1", "F ×1"]);
  // Dragged by its grip, as a player would (a press on the select opens it).
  await bench.locator('tr[data-pattern-row="1"] td').first().dragTo(bench.locator('tr[data-pattern-row="0"] td').first());
  await expect(bench.locator('tr[data-pattern-row="0"] select option:checked')).toHaveText("[E2E] Tracer [T]");
  await expect(bench.locator("[data-workbench-preview] li")).toHaveText(["T ×1", "F ×2", "T ×1", "F ×2", "T ×1", "F ×2", "T ×1"]);
  // Loaded rounds aren't reorderable: only draft rows are draggable.
  await expect(bench.locator("[data-workbench-sequence] [draggable]")).toHaveCount(0);

  // Nothing is persisted by editing the draft.
  let all = await items(page, actorId);
  expect(storageOf(all, ids["[E2E] Box"]!)).toMatchObject({ sequence: [], pattern: null });

  // The Box is empty, so Refill loads the reordered pattern unasked.
  await bench.locator('[data-action="refill"]').click();
  await expect.poll(async () => stored(await items(page, actorId), ids["[E2E] Box"]!)).toBe(10);
  all = await items(page, actorId);
  expect(sequenceOf(all, ids["[E2E] Box"]!)).toEqual(["T", "F", "F", "T", "F", "F", "T", "F", "F", "T"]);
  expect([quantityOf(all, "[E2E] FMJ"), quantityOf(all, "[E2E] Tracer")]).toEqual([34, 6]);

  // Refilling the loaded Box with FMJ alone would return its four
  // Tracers, so it asks first, and declining changes nothing.
  await bench.locator('[data-action="deletePatternRow"][data-index="0"]').click();
  await bench.locator('[data-action="refill"]').click();
  const confirm = page.locator(".application.dialog").filter({ hasText: "4 rounds currently loaded will be returned" });
  await confirm.locator('[data-action="no"]').click();
  await expect(confirm).toHaveCount(0);
  all = await items(page, actorId);
  expect(sequenceOf(all, ids["[E2E] Box"]!)).toEqual(["T", "F", "F", "T", "F", "F", "T", "F", "F", "T"]);
  expect([quantityOf(all, "[E2E] FMJ"), quantityOf(all, "[E2E] Tracer")]).toEqual([34, 6]);

  // Installed, the Box's rounds can't be changed until it's ejected.
  await page.evaluate(async ({ actorId, rifleId, boxId }) => {
    await game.actors.get(actorId)!.items.get(rifleId)!.update({ "system.ammunition.magazineId": boxId });
  }, { actorId, rifleId: ids["[E2E] Rifle"]!, boxId: ids["[E2E] Box"]! });
  await expect(bench.locator('[data-action="refill"]')).toBeDisabled();
  await expect(bench.locator('[data-action="refill"]')).toHaveAttribute("data-tooltip", "This Magazine is installed in [E2E] Rifle. Eject it before changing its rounds.");

  // From the Spare Magazine's own Workbench, swap it into the Rifle: the
  // same operation as from the Weapon, and the Box stays owned and loaded.
  await useMagazineSheet(page, actorId, ids["[E2E] Spare"]!, "refillMagazine");
  const spare = workbench(page, ids["[E2E] Spare"]!);
  const row = spare.locator(`[data-weapon-row="${ids["[E2E] Rifle"]}"]`);
  await expect(row).toContainText("[E2E] Box");
  await row.locator('[data-action="installIntoWeapon"]').click();
  await expect.poll(async () => linkOf(await items(page, actorId), "[E2E] Rifle")).toBe(ids["[E2E] Spare"]);
  expect(stored(await items(page, actorId), ids["[E2E] Box"]!)).toBe(10);
  await closeWorkbenches(page);
});

test("Battery and Tank controls recharge, drain, fill, refuse a different fuel, and undo", async ({ foundryPage: page, fixtureLane }) => {
  await closeWorkbenches(page);
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await create(page, actorId, [
    { name: "[E2E] Cell", type: "magazine", system: { ...physical, family: "cell", caliber: "Plasma", capacity: 100, storage: { type: "battery", value: 20 } } },
    { name: "[E2E] Tank", type: "magazine", system: { ...physical, family: "tank", caliber: "Fuel", capacity: 50, storage: { type: "tank", ammunition: null, value: 0 } } },
    rounds("[E2E] Napalm", 30, "N", "Fuel"),
    rounds("[E2E] Promethium", 10, "P", "Fuel"),
  ]);
  const charge = async () => storageOf(await items(page, actorId), ids["[E2E] Cell"]!)?.value;
  const tank = async () => storageOf(await items(page, actorId), ids["[E2E] Tank"]!);

  // Battery: recharge and drain (from its sheet, which has no Workbench
  // opener) set full and zero charge; Undo puts each back.
  const undo = async () =>
    page.evaluate(async (actorId) => {
      const result = await game.dos100.inventory.undoLast(game.actors.get(actorId)!);
      return result.ok ? "ok" : result.error?.reason;
    }, actorId);
  await useMagazineSheet(page, actorId, ids["[E2E] Cell"]!, "rechargeMagazine");
  await expect.poll(charge).toBe(100);
  expect(await undo()).toBe("ok");
  await expect.poll(charge).toBe(20);
  await useMagazineSheet(page, actorId, ids["[E2E] Cell"]!, "unloadMagazine");
  await expect.poll(charge).toBe(0);
  expect(await undo()).toBe("ok");
  await expect.poll(charge).toBe(20);

  // An Undo refuses to overwrite a later hand edit, with its own reason
  // (retrying can't help, unlike a stale operation), and keeps the edit.
  await useMagazineSheet(page, actorId, ids["[E2E] Cell"]!, "rechargeMagazine");
  await expect.poll(charge).toBe(100);
  await page.evaluate(async ({ actorId, cellId }) => {
    await game.actors.get(actorId)!.items.get(cellId)!.update({ "system.storage": { type: "battery", value: 50 } });
  }, { actorId, cellId: ids["[E2E] Cell"]! });
  expect(await undo()).toBe("undoStale");
  expect(await charge()).toBe(50);

  // Tank: its sheet's Fill opens the Workbench; fill from Napalm toward
  // capacity, taking the whole stack.
  await useMagazineSheet(page, actorId, ids["[E2E] Tank"]!, "refillMagazine");
  const fuel = workbench(page, ids["[E2E] Tank"]!);
  await fuel.locator(`[data-loose-row="${ids["[E2E] Napalm"]}"] [data-action="fillTank"]`).click();
  await expect.poll(async () => (await tank())?.value).toBe(30);
  let all = await items(page, actorId);
  expect(find(all, "[E2E] Napalm")).toBeUndefined();
  expect((await tank())?.ammunition).toMatchObject({ name: "[E2E] Napalm", abbreviation: "N" });

  // A different fuel can't be mixed in, and says why.
  const refused = fuel.locator(`[data-loose-row="${ids["[E2E] Promethium"]}"] [data-action="fillTank"]`);
  await expect(refused).toBeDisabled();
  await expect(refused).toHaveAttribute("data-tooltip", /.+/);

  // Drain reconstructs an equivalent Napalm stack; Undo refills the Tank.
  await fuel.locator('[data-action="drainTank"]').click();
  await expect.poll(async () => (await tank())?.value).toBe(0);
  all = await items(page, actorId);
  expect(find(all, "[E2E] Napalm")?.system).toMatchObject({ quantity: 30, caliber: "Fuel", abbreviation: "N" });
  expect(quantityOf(all, "[E2E] Promethium")).toBe(10);
  await fuel.locator('[data-action="undoOperation"]').click();
  await expect.poll(async () => (await tank())?.value).toBe(30);
  expect(find(await items(page, actorId), "[E2E] Napalm")).toBeUndefined();
  await closeWorkbenches(page);
});

test("an owned internal Magazine is presented from the actual Magazine, and deleting loaded storage offers Cancel, Unload & Delete, and Delete with Contents", async ({ foundryPage: page, fixtureLane }) => {
  await closeWorkbenches(page);
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await create(page, actorId, [
    rounds("[E2E] FMJ", 20, "F"),
    rounds("[E2E] Shells", 10, "S", "12 gauge"),
    rifle("[E2E] Rifle"),
    box("[E2E] Box", 4),
    box("[E2E] Box Two", 3),
    shotgun("[E2E] Shotgun"),
  ]);
  await expect.poll(async () => linkOf(await items(page, actorId), "[E2E] Shotgun")).not.toBeNull();
  const tubeId = linkOf(await items(page, actorId), "[E2E] Shotgun")!;
  // Loaded as a spare, then installed.
  await load(page, actorId, ids["[E2E] Box"]!, ids["[E2E] FMJ"]!);
  await page.evaluate(async ({ actorId, rifleId, boxId }) => {
    await game.actors.get(actorId)!.items.get(rifleId)!.update({ "system.ammunition.magazineId": boxId });
  }, { actorId, rifleId: ids["[E2E] Rifle"]!, boxId: ids["[E2E] Box"]! });
  await load(page, actorId, ids["[E2E] Box Two"]!, ids["[E2E] FMJ"]!);
  await load(page, actorId, tubeId, ids["[E2E] Shells"]!);
  let all = await items(page, actorId);
  expect([quantityOf(all, "[E2E] FMJ"), quantityOf(all, "[E2E] Shells")]).toEqual([13, 4]);

  // The owned Shotgun shows its actual Magazine, not the definition, and
  // follows edits to that Magazine across closing and reopening.
  const weaponSheet = async () => {
    const shotgunSheet = page.locator(`#${await openItemSheet(page, actorId, ids["[E2E] Shotgun"]!)}`);
    await openTab(shotgunSheet, "details");
    return shotgunSheet;
  };
  let shotgunSheet = await weaponSheet();
  await expect(shotgunSheet.locator("[data-internal-definition]")).toHaveCount(0);
  await expect(shotgunSheet.locator("[data-magazine-count]")).toHaveText("6 / 6");
  await page.evaluate(async ({ actorId, tubeId }) => {
    await game.actors.get(actorId)!.items.get(tubeId)!.update({ "system.capacity": 8 });
  }, { actorId, tubeId });
  await expect(shotgunSheet.locator("[data-magazine-count]")).toHaveText("6 / 8");
  await shotgunSheet.locator('button[data-action="openMagazine"]').click();
  await expect(page.locator(".application.magazine").filter({ hasText: "[E2E] Shotgun" })).toBeVisible();
  await page.evaluate(async ({ actorId, weaponId, tubeId }) => {
    const actor = game.actors.get(actorId)!;
    for (const id of [weaponId, tubeId]) {
      const app = foundry.applications.instances.get(actor.items.get(id)!.sheet.id);
      await app?.close();
    }
  }, { actorId, weaponId: ids["[E2E] Shotgun"]!, tubeId });
  shotgunSheet = await weaponSheet();
  await expect(shotgunSheet.locator("[data-magazine-count]")).toHaveText("6 / 8");
  await page.evaluate(async (id) => { await foundry.applications.instances.get(id)?.close(); }, (await shotgunSheet.getAttribute("id")) ?? "");

  const sheet = await inventoryTab(page, actorId);
  const magazines = sheet.getByRole("region", { name: "Magazines" });
  const dialog = (name: string) => page.locator(".application.dialog").filter({ hasText: `Delete ${name}` });
  const historyLength = () => page.evaluate((actorId) => game.dos100.inventory.history(`Actor.${actorId}`).length, actorId);
  const recorded = await historyLength();

  // Cancel changes nothing; the dialog states both consequences.
  await magazines.locator(`[data-item-row="${ids["[E2E] Box"]}"] [data-action="deleteItem"]`).click();
  await expect(dialog("[E2E] Box")).toContainText("Delete with Contents destroys the stored ammunition");
  await expect(dialog("[E2E] Box")).toContainText("Neither can be undone.");
  await dialog("[E2E] Box").locator('[data-action="cancel"]').click();
  await expect(dialog("[E2E] Box")).toHaveCount(0);
  all = await items(page, actorId);
  expect([stored(all, ids["[E2E] Box"]!), quantityOf(all, "[E2E] FMJ"), linkOf(all, "[E2E] Rifle")]).toEqual([4, 13, ids["[E2E] Box"]]);

  // Unload & Delete: rounds return, the Magazine and the Rifle's link go,
  // in one operation that isn't offered for Undo.
  await magazines.locator(`[data-item-row="${ids["[E2E] Box"]}"] [data-action="deleteItem"]`).click();
  await dialog("[E2E] Box").locator('[data-action="unload"]').click();
  await expect.poll(async () => find(await items(page, actorId), "[E2E] Box")).toBeUndefined();
  all = await items(page, actorId);
  expect([quantityOf(all, "[E2E] FMJ"), linkOf(all, "[E2E] Rifle")]).toEqual([17, null]);
  expect(await historyLength()).toBe(recorded);

  // Delete with Contents discards them.
  await magazines.locator(`[data-item-row="${ids["[E2E] Box Two"]}"] [data-action="deleteItem"]`).click();
  await dialog("[E2E] Box Two").locator('[data-action="delete"]').click();
  await expect.poll(async () => find(await items(page, actorId), "[E2E] Box Two")).toBeUndefined();
  expect(quantityOf(await items(page, actorId), "[E2E] FMJ")).toBe(17);

  // A Weapon with a loaded internal Magazine: Unload & Delete removes both
  // and returns the shells.
  await sheet.getByRole("region", { name: "Weapons" }).locator(`[data-item-row="${ids["[E2E] Shotgun"]}"] [data-action="deleteItem"]`).click();
  await dialog("[E2E] Shotgun").locator('[data-action="unload"]').click();
  await expect.poll(async () => find(await items(page, actorId), "[E2E] Shotgun")).toBeUndefined();
  all = await items(page, actorId);
  expect(all.some((i) => i.id === tubeId)).toBe(false);
  expect(quantityOf(all, "[E2E] Shells")).toBe(10);
});

test("dropping on another Actor copies Weapons with their Magazines, a detachable Magazine alone, and never a locked internal Magazine", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId: sourceId } = await resetFixtures(page, fixtureLane);
  const targetId = await page.evaluate(async ({ systemId, lane }) => {
    const actor = await Actor.create({ name: "[E2E] Recipient", type: "pc", flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } });
    return actor!.id;
  }, { systemId: SYSTEM_ID, lane: fixtureLane });
  const ids = await create(page, sourceId, [rounds("[E2E] FMJ", 20, "F"), rounds("[E2E] Shells", 10, "S", "12 gauge"), rifle("[E2E] Rifle"), box("[E2E] Box", 4), box("[E2E] Loose Box", 2), shotgun("[E2E] Shotgun")]);
  await expect.poll(async () => linkOf(await items(page, sourceId), "[E2E] Shotgun")).not.toBeNull();
  const tubeId = linkOf(await items(page, sourceId), "[E2E] Shotgun")!;
  await load(page, sourceId, ids["[E2E] Box"]!, ids["[E2E] FMJ"]!);
  await page.evaluate(async ({ actorId, rifleId, boxId }) => {
    await game.actors.get(actorId)!.items.get(rifleId)!.update({ "system.ammunition.magazineId": boxId });
  }, { actorId: sourceId, rifleId: ids["[E2E] Rifle"]!, boxId: ids["[E2E] Box"]! });
  await load(page, sourceId, ids["[E2E] Loose Box"]!, ids["[E2E] FMJ"]!);
  await load(page, sourceId, tubeId, ids["[E2E] Shells"]!);
  const before = await items(page, sourceId);

  await openPcSheet(page, targetId);
  const drop = (itemId: string) => page.evaluate(async ({ sourceId, targetId, itemId }) => {
    const uuid = game.actors.get(sourceId)!.items.get(itemId)!.uuid;
    await game.actors.get(targetId)!.sheet._onDrop({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid }) } });
  }, { sourceId, targetId, itemId });

  await drop(ids["[E2E] Shotgun"]!);
  await drop(ids["[E2E] Rifle"]!);
  await drop(ids["[E2E] Loose Box"]!);
  await drop(tubeId);
  await expect.poll(async () => (await items(page, targetId)).length).toBe(5);

  // Embedded ids are scoped to their Actor, so a copy may keep one (core's
  // drop does); what matters is that every link resolves inside the
  // destination. Each copied Weapon links its own copied Magazine, which
  // holds the same rounds; none links the source's Magazine id.
  const copied = await items(page, targetId);
  for (const [weaponName, count] of [["[E2E] Shotgun", 6], ["[E2E] Rifle", 4]] as const) {
    const link = linkOf(copied, weaponName);
    expect(link).not.toBeNull();
    expect(link).not.toBe(linkOf(before, weaponName));
    expect(copied.find((i) => i.id === link)?.type).toBe("magazine");
    expect(stored(copied, link!)).toBe(count);
  }
  // A Magazine's contents stay coherent: every round's snapshot is present.
  for (const magazine of copied.filter((i) => i.type === "magazine")) {
    const storage = magazine.system["storage"] as { ammunition: Record<string, unknown>; sequence: { ammunitionId: string }[] };
    for (const run of storage.sequence) expect(storage.ammunition[run.ammunitionId]).toBeDefined();
  }
  // The detachable Magazine came alone and unlinked; the locked one didn't
  // come on its own (only the Shotgun's own copy exists).
  expect(copied.filter((i) => i.type === "magazine").map((i) => i.name).sort()).toEqual(["[E2E] Box", "[E2E] Loose Box", "[E2E] Shotgun"]);
  // Copying leaves the source as it was.
  expect(await items(page, sourceId)).toEqual(before);
});
