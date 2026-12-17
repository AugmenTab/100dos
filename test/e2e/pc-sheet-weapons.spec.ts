import { type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";

// Weapon/Magazine lifecycle and the Ammunition Workbench need Foundry's
// document lifecycle (_onCreate/_preDelete/_onDelete) and the atomic
// modifyBatch commit, so they live here; their rendering is browser-tier.

const physical = { carried: true, equipped: false };
const ammunition = (name: string, quantity: number, abbreviation: string) => ({
  name,
  type: "ammunition",
  system: { ...physical, caliber: "9mm", abbreviation, quantity, weight: { actual: { base: 0.01 }, felt: { base: 0.01 } }, price: { base: 1 } },
});

type Inventory = { id: string; name: string; type: string; system: Record<string, unknown> }[];

async function inventory(page: Page, actorId: string): Promise<Inventory> {
  return page.evaluate((actorId) => {
    const actor = game.actors.get(actorId);
    if (!actor) throw new Error("no actor");
    return actor.items.map((item) => ({ id: item.id, name: item.name, type: item.type, system: JSON.parse(JSON.stringify(item.system)) as Record<string, unknown> }));
  }, actorId);
}

function linkOf(items: Inventory, weaponName: string): string | null {
  const weapon = items.find((i) => i.name === weaponName);
  return ((weapon?.system["ammunition"] as { magazineId?: string | null } | undefined)?.magazineId) ?? null;
}

function stored(items: Inventory, id: string): number {
  const storage = items.find((i) => i.id === id)?.system["storage"] as { sequence?: { quantity: number }[] } | undefined;
  return (storage?.sequence ?? []).reduce((sum, run) => sum + run.quantity, 0);
}

function quantity(items: Inventory, name: string): number | undefined {
  return items.find((i) => i.name === name)?.system["quantity"] as number | undefined;
}

test("Weapon, Magazine and Ammunition sheets open on Details and persist their dependent and whole-object edits", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async (actorId) => {
    const docs = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [
      { name: "[E2E] Pistol", type: "weapon" },
      { name: "[E2E] Clip", type: "magazine", system: { capacity: 6 } },
      { name: "[E2E] Rounds", type: "ammunition", system: { quantity: 12 } },
    ]);
    return Object.fromEntries(docs.map((d) => [d.type, d.id]));
  }, actorId);
  const system = (id: string) => page.evaluate(({ actorId, id }) => JSON.parse(JSON.stringify(game.actors.get(actorId)!.items.get(id)!.system)) as Record<string, unknown>, { actorId, id });

  // Weapon: Category and Type are one write; a new maximum keeps an
  // undamaged Weapon undamaged.
  const weapon = page.locator(`#${await openItemSheet(page, actorId, ids["weapon"]!)}`);
  await openTab(weapon, "details");
  await expect(weapon.locator("select[data-weapon-category]")).toHaveValue("firearm");
  // A new Weapon has no range until one is authored (Foundry would
  // otherwise initialize Reach to "", which reads as "has Reach").
  expect((await system(ids["weapon"]!))["range"]).toEqual({ optimal: null, reach: null });
  await expect(weapon.locator("input[data-toggle-reach]")).not.toBeChecked();
  await expect(weapon.locator("input[data-toggle-optimal]")).not.toBeChecked();
  await weapon.locator("select[data-weapon-category]").selectOption("sword");
  await expect.poll(async () => (await system(ids["weapon"]!))["classification"]).toEqual({ category: "sword", type: "sword" });
  await weapon.locator("input[data-breakpoints-max]").fill("300");
  await weapon.locator("input[data-breakpoints-max]").press("Tab");
  await expect.poll(async () => (await system(ids["weapon"]!))["breakpoints"]).toEqual({ value: 300, max: 300 });

  // Reload Time is a timed base or Single Loading, never both: switching
  // replaces it whole, and a base can't be written onto Single Loading.
  await weapon.locator("input[data-toggle-reload]").check();
  await expect.poll(async () => (await system(ids["weapon"]!))["reloadTime"]).toEqual({ type: "time", base: "" });
  await weapon.locator('input[name="system.reloadTime.base"]').fill("2");
  await weapon.locator('input[name="system.reloadTime.base"]').press("Tab");
  await expect.poll(async () => (await system(ids["weapon"]!))["reloadTime"]).toEqual({ type: "time", base: "2" });
  await weapon.locator("input[data-toggle-single-loading]").check();
  await expect.poll(async () => (await system(ids["weapon"]!))["reloadTime"]).toEqual({ type: "singleLoading" });
  await expect(weapon.locator('input[name="system.reloadTime.base"]')).toHaveCount(0);
  await page.evaluate(async ({ actorId, id }) => {
    await game.actors.get(actorId)!.items.get(id)!.update({ "system.reloadTime.base": "2" }).catch(() => undefined);
  }, { actorId, id: ids["weapon"]! });
  expect((await system(ids["weapon"]!))["reloadTime"]).toEqual({ type: "singleLoading" });
  await weapon.locator("input[data-toggle-single-loading]").uncheck();
  await expect.poll(async () => (await system(ids["weapon"]!))["reloadTime"]).toEqual({ type: "time", base: "" });

  // Magazine: an empty storage can change type, replaced whole.
  const magazine = page.locator(`#${await openItemSheet(page, actorId, ids["magazine"]!)}`);
  await openTab(magazine, "details");
  await expect(magazine.locator("[data-count]")).toHaveText("0 / 6");
  await magazine.locator("select[data-storage-type]").selectOption("battery");
  await expect.poll(async () => (await system(ids["magazine"]!))["storage"]).toEqual({ type: "battery", value: 0 });

  // Ammunition: plain fields persist; the abbreviation falls back to initials.
  const rounds = page.locator(`#${await openItemSheet(page, actorId, ids["ammunition"]!)}`);
  await openTab(rounds, "details");
  await expect(rounds.locator('input[name="system.abbreviation"]')).toHaveAttribute("placeholder", "S");
  await rounds.locator('input[name="system.caliber"]').fill("9 mm");
  await rounds.locator('input[name="system.caliber"]').press("Tab");
  await expect.poll(async () => (await system(ids["ammunition"]!))["caliber"]).toBe("9 mm");
});

test("an internal-storage Weapon owns a locked Magazine through creation, duplication, and deletion", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [
      {
        name: "[E2E] Shotgun",
        type: "weapon",
        system: { ammunition: { type: "internal", magazineId: null, magazine: { name: "", caliber: "8 gauge", capacity: 6, storageType: "tube" } } },
      },
    ]);
  }, actorId);

  // Acquiring it instantiates and links its own internal Magazine.
  await expect.poll(async () => linkOf(await inventory(page, actorId), "[E2E] Shotgun")).not.toBeNull();
  let items = await inventory(page, actorId);
  const magazineId = linkOf(items, "[E2E] Shotgun")!;
  expect(items.find((i) => i.id === magazineId)).toMatchObject({ type: "magazine", name: "[E2E] Shotgun", system: { capacity: 6 } });

  // The locked Magazine can't be deleted on its own.
  await page.evaluate(async ({ actorId, magazineId }) => {
    await game.actors.get(actorId)!.items.get(magazineId)!.delete();
  }, { actorId, magazineId });
  expect((await inventory(page, actorId)).some((i) => i.id === magazineId)).toBe(true);

  // Duplicating from the sheet gives the copy its own Magazine, never a shared one.
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  const weapons = sheet.getByRole("region", { name: "Weapons" });
  const shotgunId = items.find((i) => i.name === "[E2E] Shotgun")!.id;
  await weapons.locator(`[data-item-row="${shotgunId}"] [data-action="duplicateItem"]`).click();
  await expect.poll(async () => (await inventory(page, actorId)).filter((i) => i.type === "magazine").length).toBe(2);
  items = await inventory(page, actorId);
  const links = items.filter((i) => i.type === "weapon").map((w) => (w.system["ammunition"] as { magazineId: string | null }).magazineId);
  expect(new Set(links).size).toBe(2);
  expect(links).not.toContain(null);
  // The copy is named and identified as one, as Foundry's own Duplicate does.
  const identifiers = items.filter((i) => i.type === "weapon").map((w) => [w.name, w.system["identifier"]]);
  expect(identifiers).toEqual(expect.arrayContaining([["[E2E] Shotgun", "e2eShotgun"], ["[E2E] Shotgun (Copy)", "e2eShotgunCopy"]]));
  // So is its new internal Magazine, named from the original's Magazine.
  await expect.poll(async () => (await inventory(page, actorId)).filter((i) => i.type === "magazine").map((m) => m.name).sort())
    .toEqual(["[E2E] Shotgun", "[E2E] Shotgun (Copy)"]);

  // The Magazines table marks them locked: no Delete control.
  const magazines = sheet.getByRole("region", { name: "Magazines" });
  await expect(magazines.locator(`[data-item-row="${magazineId}"] [data-action="deleteItem"]`)).toHaveCount(0);

  // Deleting the Weapon takes its internal Magazine with it.
  await weapons.locator(`[data-item-row="${shotgunId}"] [data-action="deleteItem"]`).click();
  await expect.poll(async () => (await inventory(page, actorId)).some((i) => i.id === magazineId)).toBe(false);
  expect((await inventory(page, actorId)).filter((i) => i.type === "magazine")).toHaveLength(1);
});

test("the Workbench installs and ejects a Magazine, Refills the spare from a pattern, and Undo restores the inventory", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async ({ actorId, created }) => {
    const actor = game.actors.get(actorId)!;
    const docs = await actor.createEmbeddedDocuments("Item", created);
    return Object.fromEntries(docs.map((d) => [d.name, d.id]));
  }, {
    actorId,
    created: [
      ammunition("[E2E] FMJ", 40, "F"),
      ammunition("[E2E] Tracer", 2, "T"),
      { name: "[E2E] Rifle", type: "weapon", system: { ...physical, ammunition: { type: "detachable", families: ["stanag"], caliber: "9mm", magazineId: null } } },
      { name: "[E2E] Box", type: "magazine", system: { ...physical, family: "STANAG", caliber: "9 mm", capacity: 10 } },
    ],
  });

  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  // A Weapon's Workbench opens from its own sheet; the Inventory row has none.
  await expect(sheet.getByRole("region", { name: "Weapons" }).locator('[data-action="openWorkbench"]')).toHaveCount(0);
  const rifleSheet = page.locator(`#${await openItemSheet(page, actorId, ids["[E2E] Rifle"]!)}`);
  await openTab(rifleSheet, "details");
  await rifleSheet.locator('[data-action="openWorkbench"]').click();
  await rifleSheet.locator('.window-header [data-action="close"]').click();
  await expect(rifleSheet).toHaveCount(0);

  const rifleBench = page.locator(".ammunition-workbench");
  await expect(rifleBench.locator("[data-workbench-empty]")).toBeVisible();
  await rifleBench.locator(`[data-magazine-row="${ids["[E2E] Box"]}"] [data-action="installMagazine"]`).click();
  await expect.poll(async () => linkOf(await inventory(page, actorId), "[E2E] Rifle")).toBe(ids["[E2E] Box"]);
  // Installed, its rounds can't change: Refill says why. Eject it.
  await expect(rifleBench.locator('[data-action="refill"]')).toBeDisabled();
  await expect(rifleBench.locator('[data-action="refill"]')).toHaveAttribute("data-tooltip", "This Magazine is installed in [E2E] Rifle. Eject it before changing its rounds.");
  await rifleBench.locator('[data-action="ejectMagazine"]').click();
  await expect.poll(async () => linkOf(await inventory(page, actorId), "[E2E] Rifle")).toBeNull();
  await rifleBench.locator('.window-header [data-action="close"]').click();
  await expect(rifleBench).toHaveCount(0);

  // The spare's own Workbench, from its sheet's Refill.
  const boxSheet = page.locator(`#${await openItemSheet(page, actorId, ids["[E2E] Box"]!)}`);
  await openTab(boxSheet, "details");
  await boxSheet.locator('[data-action="refillMagazine"]').click();
  await page.evaluate(async (id) => foundry.applications.instances.get(id)?.close(), (await boxSheet.getAttribute("id")) ?? "");
  const workbench = page.locator(".ammunition-workbench");
  await expect(workbench.locator(`[data-workbench-magazine="${ids["[E2E] Box"]}"]`)).toHaveCount(1);

  // The draft starts with one row of the first available ammunition;
  // add a Tracer row so the pattern is F, T and loading stops when the
  // two Tracers run out.
  await expect(workbench.locator("tr[data-pattern-row]")).toHaveCount(1);
  await workbench.locator('tr[data-pattern-row="0"] select').selectOption({ label: "[E2E] FMJ [F]" });
  await workbench.locator('[data-action="addPatternRow"]').click();
  await workbench.locator('tr[data-pattern-row="1"] select').selectOption({ label: "[E2E] Tracer [T]" });
  await expect(workbench.locator("[data-workbench-preview] li")).toHaveText(["F ×1", "T ×1", "F ×1", "T ×1", "F ×1"]);
  await expect(workbench.locator("[data-workbench-stopped]")).toContainText("[E2E] Tracer");

  // The Box is empty, so nothing would be returned: no confirmation.
  await workbench.locator('[data-action="refill"]').click();

  await expect.poll(async () => stored(await inventory(page, actorId), ids["[E2E] Box"]!)).toBe(5);
  let items = await inventory(page, actorId);
  expect(quantity(items, "[E2E] FMJ")).toBe(37);
  // The emptied Tracer stack is deleted, not left at zero.
  expect(items.some((i) => i.name === "[E2E] Tracer")).toBe(false);
  await expect(workbench.locator("[data-workbench-count]")).toHaveText("5 / 10");

  // A Magazine can't be shrunk below what it holds (Item.validateJoint
  // runs on updates).
  const capacity = await page.evaluate(async ({ actorId, boxId }) => {
    const box = game.actors.get(actorId)!.items.get(boxId)!;
    await box.update({ "system.capacity": 3 }).catch(() => undefined);
    return box.system["capacity"];
  }, { actorId, boxId: ids["[E2E] Box"]! });
  expect(capacity).toBe(10);

  // Undo reverses exactly the Refill: contents returned, the Tracer stack
  // recreated with its id, the Box still a spare.
  await workbench.locator('[data-action="undoOperation"]').click();
  await expect.poll(async () => stored(await inventory(page, actorId), ids["[E2E] Box"]!)).toBe(0);
  items = await inventory(page, actorId);
  expect(quantity(items, "[E2E] FMJ")).toBe(40);
  expect(items.find((i) => i.id === ids["[E2E] Tracer"])?.system["quantity"]).toBe(2);
  expect(linkOf(items, "[E2E] Rifle")).toBeNull();

  // Leave nothing open over the sidebar for the next test on this worker.
  await workbench.locator('.window-header [data-action="close"]').click();
  await expect(workbench).toHaveCount(0);
});
