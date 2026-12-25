import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openTab } from "./support/item-sheet.js";
import { openPcSheet } from "./support/pc-sheet.js";

// Containers in live Foundry: authoring a populated world Container through
// its sheet, acquiring it whole on an Actor, a compendium round trip, an
// Actor's containment lifecycle with its derived figures and refusals,
// acquisition versus relocation through the real world sidebar and sheets
// (with the directory following every containment change), deletion of a
// Container with everything in it on every surface, and repeated
// acquisition of the same nonstackable definitions. Rendering is covered
// in test/browser/item-sheet-container.spec.ts and pc-sheet-inventory.spec.ts;
// graph, derivation and copy planning in src/module/items/containment.test.ts
// and inventory/container-tree.test.ts.

type Stored = { id: string; name: string; type?: string; containerId: string | null; equipped: boolean };

// Each test lane names its documents apart, since world Items are shared.
const prefix = (lane: number) => `[E2E L${lane}]`;

async function openSheet(page: Page, uuid: string): Promise<Locator> {
  const id = await page.evaluate(async (uuid) => {
    const item = fromUuidSync(uuid)!;
    await item.sheet.render(true);
    return item.sheet.id;
  }, uuid);
  return page.locator(`#${id}`);
}

async function closeSheet(page: Page, uuid: string): Promise<void> {
  await page.evaluate(async (uuid) => { await fromUuidSync(uuid)?.sheet.close(); }, uuid);
}

// Opens a sheet side by side with another (two fit the 1280px viewport), so
// a drag can reach either.
async function openSheetAt(page: Page, uuid: string, left: number, tab: string): Promise<Locator> {
  const sheet = await openSheet(page, uuid);
  await page.evaluate(({ id, left }) => { foundry.applications.instances.get(id)?.setPosition({ left, top: 10, width: 620 }); }, { id: (await sheet.getAttribute("id"))!, left });
  await openTab(sheet, tab);
  return sheet;
}

const contentsOf = (sheet: Locator) => sheet.locator('section[data-group="primary"][data-tab="contents"]');

// A drag from `source` onto `target`, with the HTML5 drag events
// dispatched as test/simulations/support/table.ts explains: the source's
// own dragstart fills the DataTransfer, and the drop goes to whatever is on
// top at the target's centre.
async function drag(source: Locator, target: Locator): Promise<string> {
  await expect(target).toBeVisible();
  // A sheet re-rendered by another worker's world write between the
  // visibility check and this read has no box for a moment: wait for one.
  let box: { x: number; y: number; width: number; height: number } | null = null;
  await expect.poll(async () => (box = await target.boundingBox()) !== null).toBe(true);
  box = box!;
  return source.evaluate((element, { x, y }) => {
    const data = new DataTransfer();
    const at = { bubbles: true, cancelable: true, composed: true, dataTransfer: data, clientX: x, clientY: y };
    element.dispatchEvent(new DragEvent("dragstart", { ...at, clientX: 0, clientY: 0 }));
    const under = document.elementFromPoint(x, y);
    if (under) {
      under.dispatchEvent(new DragEvent("dragenter", at));
      under.dispatchEvent(new DragEvent("dragover", at));
      under.dispatchEvent(new DragEvent("drop", at));
    }
    element.dispatchEvent(new DragEvent("dragend", { ...at, clientX: 0, clientY: 0 }));
    return data.getData("text/plain");
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

// The world Items directory, shown, and one Item's entry in it.
async function showItemsDirectory(page: Page): Promise<void> {
  const tab = page.locator('#sidebar [data-action="tab"][data-tab="items"]');
  if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
  await expect(page.locator("#items")).toBeVisible();
}
const directoryEntry = (page: Page, id: string) => page.locator(`#items .directory-item[data-entry-id="${id}"]`);

// Every Item of a collection whose name starts with the lane prefix, with
// where it is stored.
async function worldItems(page: Page, lane: number): Promise<Stored[]> {
  return page.evaluate((p) => game.items.filter((i) => i.name.startsWith(p)).map((i) => ({ id: i.id, name: i.name, containerId: (i.system.containerId as string | null) ?? null, equipped: i.system.equipped === true })), prefix(lane));
}

async function actorItems(page: Page, actorId: string): Promise<Stored[]> {
  return page.evaluate((actorId) => game.actors.get(actorId)!.items.map((i) => ({ id: i.id, name: i.name, type: i.type, containerId: (i.system.containerId as string | null) ?? null, equipped: i.system.equipped === true })), actorId);
}

const byName = (items: Stored[], name: string) => items.find((i) => i.name.endsWith(name))!;

async function dropOnActor(page: Page, actorId: string, uuid: string): Promise<void> {
  await page.evaluate(async ({ actorId, uuid }) => {
    await game.actors.get(actorId)!.sheet._onDrop({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid }) } });
  }, { actorId, uuid });
}

// Rucksack (Percent 50%, Weight capacity 10) ⊃ { Rope ×4, Knife, Pouch ⊃ { Coins } }.
async function worldRucksack(page: Page, lane: number): Promise<{ rucksack: string; uuid: string }> {
  return page.evaluate(async (p) => {
    for (const stale of game.items.filter((i) => i.name.startsWith(p))) if (game.items.get(stale.id)) await stale.delete();
    const physical = (weight: number, units: number, extra: Record<string, unknown> = {}) => ({ weight: { actual: { base: weight }, felt: { base: weight } }, carryingUnits: units, ...extra });
    const rucksack = (await Item.create({ name: `${p} Rucksack`, type: "container", system: physical(2, 4, { price: { base: 50 } }) }))!;
    return { rucksack: rucksack.id, uuid: rucksack.uuid };
  }, prefix(lane));
}

test("a world Container is authored, populated and nested through its sheet, then acquired whole by an Actor", async ({ foundryPage: page, fixtureLane }) => {
  const p = prefix(fixtureLane);
  const { rucksack, uuid } = await worldRucksack(page, fixtureLane);

  // ── Authoring: capacity and Weight Behavior through the sheet ──────
  const sheet = await openSheet(page, uuid);
  // At its default size, the physical sidebar fits without scrolling, with
  // Breakpoints in view.
  const fit = await sheet.evaluate((window) => {
    const sidebar = window.querySelector(".dos100-item-sidebar")!;
    const content = window.querySelector(".window-content")!.getBoundingClientRect();
    return { overflow: sidebar.scrollHeight - sidebar.clientHeight, breakpoints: window.querySelector("[data-breakpoints]")!.getBoundingClientRect().bottom, bottom: content.bottom };
  });
  expect(fit.overflow).toBeLessThanOrEqual(1);
  expect(fit.breakpoints).toBeLessThanOrEqual(fit.bottom);
  await expect(sheet.locator("[data-physical-sidebar] [data-loaded-weight]")).toHaveCount(0);
  await openTab(sheet, "details");
  await expect(sheet.locator('input[name="system.nickname"]')).toHaveCount(0);
  await expect(sheet.getByLabel("Carrying Unit Capacity")).toHaveValue("");
  await sheet.getByLabel("Weight Capacity (kgs)").fill("10");
  await sheet.getByLabel("Weight Capacity (kgs)").press("Tab");
  await expect.poll(() => page.evaluate((id) => game.items.get(id)!.system.capacity, rucksack)).toEqual({ weight: 10, carryingUnits: null });
  await sheet.locator('button[data-behavior="percent"]').click();
  await expect(sheet.locator("input[data-reduction-value]")).toHaveValue("50");
  await sheet.locator("input[data-reduction-value]").fill("25");
  await sheet.locator("input[data-reduction-value]").press("Tab");
  await expect.poll(() => page.evaluate((id) => JSON.stringify(game.items.get(id)!.system.weightBehavior), rucksack)).toBe(JSON.stringify({ type: "percent", value: 25, when: "equipped" }));
  expect(await page.evaluate((id) => game.items.get(id)!.system.capacity, rucksack)).toEqual({ weight: 10, carryingUnits: null });

  // ── Contents: created inside, nested, and a definition acquired by a drop ───
  const knife = await page.evaluate(async ({ p, rucksack }) => {
    const physical = (weight: number, units: number) => ({ weight: { actual: { base: weight }, felt: { base: weight } }, carryingUnits: units });
    await Item.create({ name: `${p} Rope`, type: "gear", system: { ...physical(1, 1), containerId: rucksack, stacking: { type: "stack", quantity: 4 } } });
    const pouch = (await Item.create({ name: `${p} Pouch`, type: "container", system: { ...physical(0.5, 1), containerId: rucksack } }))!;
    await Item.create({ name: `${p} Coins`, type: "gear", system: { ...physical(0.25, 0), containerId: pouch.id, price: { base: 10 } } });
    const knife = (await Item.create({ name: `${p} Knife`, type: "weapon", system: physical(1, 1) }))!;
    return { id: knife.id, uuid: knife.uuid };
  }, { p, rucksack });
  await page.evaluate(async ({ uuid, knifeUuid }) => {
    const sheet = fromUuidSync(uuid)!.sheet as unknown as { _onDropContent(event: object): Promise<void> };
    await sheet._onDropContent({ preventDefault() {}, stopPropagation() {}, target: null, dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid: knifeUuid }) } });
  }, { uuid, knifeUuid: knife.uuid });
  // A root-level world Item is a definition: the Rucksack gets a new copy,
  // and the original stays where it was.
  const knives = async () => (await worldItems(page, fixtureLane)).filter((i) => i.name.endsWith("Knife"));
  await expect.poll(async () => (await knives()).length).toBe(2);
  const storedKnife = (await knives()).find((i) => i.id !== knife.id)!;
  expect(storedKnife.containerId).toBe(rucksack);
  expect((await knives()).find((i) => i.id === knife.id)!.containerId).toBeNull();

  // ── Persistence and derived figures, after closing and reopening ───
  await closeSheet(page, uuid);
  const reopened = await openSheet(page, uuid);
  await openTab(reopened, "contents");
  await expect(reopened.locator("[data-container-contents] tbody tr")).toHaveText([/Knife/, /Pouch/, /Rope/]);
  await expect(reopened.locator('[data-content-id] [data-content-units]')).toHaveText(["1", "1", "4"]);
  // 2 + Knife 1 + Pouch (0.5 + 0.25) + Rope 4; unequipped, so no reduction.
  const summary = reopened.locator("[data-container-summary]");
  await expect(summary.locator("[data-contents-weight]")).toHaveText("5.75 kgs");
  await expect(summary.locator("[data-loaded-weight]")).toHaveText("7.75 kgs");
  await expect(summary.locator("[data-loaded-felt]")).toHaveText("7.75 kgs");
  await expect(summary.locator("[data-loaded-price]")).toHaveText("60");
  await expect(reopened.locator('[data-capacity="weight"] .pc-encumbrance-bar-label')).toHaveText("Weight (kgs): 5.75 / 10");
  // The Items directory lists only what isn't stored.
  const listed = await page.evaluate(async () => {
    const directory = (globalThis as unknown as { ui: { items: { _prepareDirectoryContext(c: Record<string, unknown>, o: object): Promise<void> } } }).ui.items;
    const context: Record<string, unknown> = {};
    await directory._prepareDirectoryContext(context, {});
    const ids: string[] = [];
    const walk = (node: { entries: { id?: string; _id?: string }[]; children: unknown[] }) => {
      for (const entry of node.entries) ids.push(entry.id ?? entry._id ?? "");
      for (const child of node.children) walk(child as typeof node);
    };
    walk(context["tree"] as Parameters<typeof walk>[0]);
    return ids;
  });
  const source = await worldItems(page, fixtureLane);
  expect(listed).toContain(rucksack);
  expect(listed).toContain(knife.id);
  expect(listed).not.toContain(storedKnife.id);
  for (const name of ["Rope", "Pouch", "Coins"]) expect(listed, name).not.toContain(byName(source, name).id);
  await closeSheet(page, uuid);

  // ── Acquisition: the whole tree, as independent copies ─────────────
  const { actorId } = await resetFixtures(page, fixtureLane);
  await dropOnActor(page, actorId, uuid);
  await expect.poll(async () => (await actorItems(page, actorId)).filter((i) => i.name.startsWith(p)).length).toBe(5);
  const owned = await actorItems(page, actorId);
  const sourceIds = new Set(source.map((i) => i.id));
  for (const item of owned) {
    expect(sourceIds.has(item.id), item.name).toBe(false);
    if (item.containerId) expect(sourceIds.has(item.containerId), `${item.name}'s Container`).toBe(false);
  }
  expect(byName(owned, "Rucksack").containerId).toBeNull();
  for (const name of ["Rope", "Pouch", "Knife"]) expect(byName(owned, name).containerId, name).toBe(byName(owned, "Rucksack").id);
  expect(byName(owned, "Coins").containerId).toBe(byName(owned, "Pouch").id);
  // ── Another Item's change redraws the sheet, keeping unsaved typing ──
  // On the Actor's own copy, whose collection no other worker changes.
  const kept = await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.uuid, { actorId, id: byName(owned, "Rucksack").id });
  const own = await openSheet(page, kept);
  await openTab(own, "details");
  // A change that leaves the sheet's own Item alone, and its redraw.
  const redraw = () => page.evaluate(async ({ p, kept, actorId }) => {
    const element = (fromUuidSync(kept)!.sheet as unknown as { element: HTMLElement }).element;
    const redrawn = async (change: () => Promise<unknown>) => {
      // Never around a field, so always replaced.
      const prior = element.querySelector(".dos100-item-tabs");
      await change();
      while (element.querySelector(".dos100-item-tabs") === prior || !element.querySelector("prose-mirror.active")) await new Promise((done) => setTimeout(done, 10));
    };
    const actor = game.actors.get(actorId)!;
    await redrawn(() => actor.createEmbeddedDocuments("Item", [{ name: `${p} Other`, type: "gear" }]));
    await redrawn(() => actor.items.getName(`${p} Other`)!.delete());
  }, { p, kept, actorId });
  const stored = () => page.evaluate((kept) => {
    const item = fromUuidSync(kept)!;
    const system = item.system as unknown as { capacity: { weight: number | null }; weightBehavior: { value: number }; description: string };
    return { name: item.name, weight: system.capacity.weight, reduction: system.weightBehavior.value, description: system.description };
  }, kept);
  const saved = await stored();
  // Half a number, redrawn twice, finished, and saved by leaving the field.
  const weight = own.getByLabel("Weight Capacity (kgs)");
  await weight.fill("1");
  await redraw();
  await redraw();
  await expect(weight).toBeFocused();
  await page.keyboard.type("2");
  await expect(weight).toHaveValue("12");
  // Nothing more is typed after this redraw: leaving still saves.
  await redraw();
  expect(await stored()).toEqual(saved);
  await weight.press("Tab");
  await expect.poll(stored).toEqual({ ...saved, weight: 12 });
  // A caret between two digits, then one digit selected.
  await weight.fill("13");
  await weight.press("ArrowLeft");
  await redraw();
  await page.keyboard.type("2");
  await expect(weight).toHaveValue("123");
  await weight.press("Tab");
  await expect.poll(stored).toEqual({ ...saved, weight: 123 });
  await weight.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await redraw();
  await page.keyboard.type("9");
  await expect(weight).toHaveValue("193");
  await weight.press("Tab");
  await expect.poll(stored).toEqual({ ...saved, weight: 193 });
  // Typed straight through redraws, no key is lost.
  await weight.fill("");
  await Promise.all([redraw(), page.keyboard.type("1234567890.12345", { delay: 5 })]);
  await expect(weight).toHaveValue("1234567890.12345");
  await weight.fill("12");
  await weight.press("Tab");
  await expect.poll(stored).toEqual({ ...saved, weight: 12 });
  // A field with its own handler, and a caret inside a name.
  const reduction = own.locator("input[data-reduction-value]");
  await reduction.fill("35");
  await reduction.press("Shift+ArrowLeft");
  await redraw();
  await page.keyboard.type("0");
  await reduction.press("Tab");
  await expect.poll(stored).toEqual({ ...saved, weight: 12, reduction: 30 });
  const name = own.locator('input[name="name"]');
  await name.fill(`${p} Rucack`);
  await name.press("ArrowLeft");
  await name.press("ArrowLeft");
  await name.press("ArrowLeft");
  await redraw();
  await page.keyboard.type("ks");
  await name.press("Tab");
  await expect.poll(stored).toEqual({ ...saved, name: `${p} Rucksack`, weight: 12, reduction: 30 });
  // Enter saves too, and a refused value is still put back.
  await reduction.fill("101");
  await redraw();
  await expect(reduction).toHaveValue("101");
  await reduction.press("Enter");
  await expect(reduction).toHaveValue("30");
  // Left while the sheet is being rendered, when Foundry ignores changes.
  await weight.fill("14");
  await page.evaluate(async (kept) => {
    const sheet = fromUuidSync(kept)!.sheet as unknown as { render(): Promise<unknown>; _renderHTML(...args: unknown[]): Promise<unknown> };
    const original = sheet._renderHTML;
    sheet._renderHTML = function (...args) {
      delete (sheet as { _renderHTML?: unknown })._renderHTML;
      (document.activeElement as HTMLElement).blur();
      return original.apply(this, args);
    };
    await sheet.render();
  }, kept);
  await expect.poll(async () => (await stored()).weight).toBe(14);
  // Selected whole, a field is still replaced by what is typed next.
  await weight.focus();
  await page.keyboard.press("Control+a");
  await redraw();
  await page.keyboard.type("12");
  await weight.press("Tab");
  await expect.poll(async () => (await stored()).weight).toBe(12);
  // The description editor: its text, its caret, and its Save.
  await openTab(own, "description");
  const editor = own.locator('prose-mirror[name="system.description"]');
  await editor.locator(".ProseMirror").click();
  // Clicked into and not typed in yet, it still takes what comes next.
  await redraw();
  await expect(editor.locator(".ProseMirror")).toBeFocused();
  // With a space last, which HTML alone would drop.
  await page.keyboard.type("Wax ");
  await redraw();
  // Selected, the text is still there after a redraw.
  await page.keyboard.press("Control+a");
  await redraw();
  await expect(editor.locator(".ProseMirror p")).toHaveText(["Wax"]);
  await page.keyboard.press("End");
  await page.keyboard.type("canvas");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Two stras");
  await page.keyboard.press("ArrowLeft");
  await redraw();
  await expect(editor.locator(".ProseMirror p")).toHaveText(["Wax canvas", "Two stras"]);
  await expect(editor.locator(".ProseMirror")).toBeFocused();
  await page.keyboard.type("p");
  await redraw();
  await expect(editor.locator(".ProseMirror p")).toHaveText(["Wax canvas", "Two straps"]);
  expect((await stored()).description).toBe(saved.description);
  await expect(editor.locator(".ProseMirror")).toBeFocused();
  const long = " and a lid, with two buckles that never quite close";
  await Promise.all([redraw(), page.keyboard.type(long, { delay: 5 })]);
  await expect(editor.locator(".ProseMirror p")).toHaveText(["Wax canvas", `Two strap${long}s`]);
  for (const _ of long) await page.keyboard.press("Backspace");
  // Unsaved, it is kept after the focus has moved on too.
  await name.focus();
  await redraw();
  await expect(editor.locator(".ProseMirror p")).toHaveText(["Wax canvas", "Two straps"]);
  await editor.locator(".ProseMirror").focus();
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await stored()).description).toBe("<p>Wax canvas</p><p>Two straps</p>");
  // Saved, it is no longer kept: a later change elsewhere shows.
  await page.evaluate(async (kept) => { await fromUuidSync(kept)!.update({ "system.description": "<p>Changed</p>", "system.capacity.weight": 10, "system.weightBehavior.value": 25 }); }, kept);
  await expect(editor.locator(".ProseMirror p")).toHaveText(["Changed"]);
  await closeSheet(page, kept);

  // The source is untouched.
  expect(await worldItems(page, fixtureLane)).toEqual(source);
});

test("a populated Container round-trips through a compendium, and a locked compendium refuses a copy", async ({ foundryPage: page, fixtureLane }) => {
  const p = prefix(fixtureLane);
  const { rucksack } = await worldRucksack(page, fixtureLane);
  await page.evaluate(async ({ p, rucksack }) => {
    const pouch = (await Item.create({ name: `${p} Pouch`, type: "container", system: { containerId: rucksack } }))!;
    await Item.create({ name: `${p} Coins`, type: "gear", system: { containerId: pouch.id } });
  }, { p, rucksack });
  const packId = await page.evaluate(async (p) => (await CompendiumCollection.createCompendium({ label: `${p} Containers`, type: "Item" })).collection, p);
  try {
    // ── Export: the tree, coherent inside the compendium ─────────────
    const exported = await page.evaluate(async ({ packId, rucksack }) => {
      const copy = await game.dos100.containers.copyTree(game.items.get(rucksack)!, { kind: "pack", pack: packId }, { containerId: null });
      const documents = await game.packs.get(packId)!.getDocuments();
      return { root: copy?.uuid ?? null, documents: documents.map((d) => ({ id: d.id, name: d.name, containerId: (d.system.containerId as string | null) ?? null, equipped: false })) };
    }, { packId, rucksack });
    expect(exported.root).not.toBeNull();
    expect(exported.documents).toHaveLength(3);
    const packRoot = byName(exported.documents, "Rucksack");
    expect(packRoot.containerId).toBeNull();
    expect(byName(exported.documents, "Pouch").containerId).toBe(packRoot.id);
    expect(byName(exported.documents, "Coins").containerId).toBe(byName(exported.documents, "Pouch").id);

    // ── Acquisition from the compendium ───────────────────────────────
    const { actorId } = await resetFixtures(page, fixtureLane);
    await dropOnActor(page, actorId, exported.root!);
    await expect.poll(async () => (await actorItems(page, actorId)).filter((i) => i.name.startsWith(p)).length).toBe(3);
    const owned = await actorItems(page, actorId);
    const packIds = new Set(exported.documents.map((d) => d.id));
    for (const item of owned) expect(packIds.has(item.id) || packIds.has(item.containerId ?? ""), item.name).toBe(false);
    expect(byName(owned, "Coins").containerId).toBe(byName(owned, "Pouch").id);

    // ── Foundry's own Import Entry brings the contents after it ──────
    const before = (await worldItems(page, fixtureLane)).length;
    await page.evaluate(async ({ packId, id }) => {
      const items = game.items as unknown as { importFromCompendium(pack: unknown, id: string): Promise<unknown> };
      await items.importFromCompendium(game.packs.get(packId), id);
    }, { packId, id: packRoot.id });
    await expect.poll(async () => (await worldItems(page, fixtureLane)).length).toBe(before + 3);

    // ── Inside the compendium: the window lists only the root ─────────
    const pouchId = byName(exported.documents, "Pouch").id;
    const coinsId = byName(exported.documents, "Coins").id;
    await page.evaluate(async (packId) => { await game.packs.get(packId)!.render(true); }, packId);
    const window = page.locator(`#Compendium-${packId.replace(".", "_")}`);
    const listed = (id: string) => window.locator(`.directory-item[data-entry-id="${id}"]`);
    await expect(listed(packRoot.id)).toHaveCount(1);
    await expect(listed(pouchId)).toHaveCount(0);
    // A compendium made this session indexes containment too, so its
    // unloaded entries resolve.
    const indexed = (id: string) => page.evaluate(({ packId, id }) => {
      const system = game.packs.get(packId)!.index.get(id)?.system;
      return system && "containerId" in system ? system["containerId"] : "missing";
    }, { packId, id });
    expect(await indexed(coinsId)).toBe(pouchId);
    expect(await indexed(pouchId)).toBe(packRoot.id);

    // ── Deleting the nested Pouch from the Rucksack takes its Coins ───
    const packStored = () => page.evaluate(async (packId) => (await game.packs.get(packId)!.getDocuments()).map((d) => d.id), packId);
    const packSheet = await openSheet(page, exported.root!);
    await openTab(packSheet, "contents");
    await packSheet.locator(`[data-content-id="${pouchId}"] [data-action="deleteContent"]`).click();
    const confirm = page.locator(".application.dialog").filter({ hasText: "Delete with Contents" });
    await expect(confirm).toContainText("1 in all");
    await confirm.locator('[data-action="delete"]').click();
    // The Rucksack stays, listed; its sheet shows it empty.
    await expect.poll(packStored).toEqual([packRoot.id]);
    await expect(listed(packRoot.id)).toHaveCount(1);
    await expect(window.locator(".directory-item")).toHaveCount(1);
    await expect(contentsOf(packSheet).locator(".dense-table-empty-state")).toBeVisible();
    await closeSheet(page, exported.root!);
    await page.evaluate(async (packId) => { await (game.packs.get(packId) as unknown as { apps: { close(): Promise<unknown> }[] }).apps?.[0]?.close(); }, packId);

    // ── A locked compendium refuses, and nothing is written ──────────
    const refused = await page.evaluate(async ({ packId, rucksack }) => {
      const pack = game.packs.get(packId)! as unknown as { configure(c: object): Promise<unknown>; index: { size: number } };
      await pack.configure({ locked: true });
      const copy = await game.dos100.containers.copyTree(game.items.get(rucksack)!, { kind: "pack", pack: packId }, { containerId: null });
      return { copy, size: pack.index.size };
    }, { packId, rucksack });
    // The Rucksack left above.
    expect(refused).toEqual({ copy: null, size: 1 });
  } finally {
    await page.evaluate(async (packId) => {
      const pack = game.packs.get(packId) as unknown as { configure(c: object): Promise<unknown>; deleteCompendium(): Promise<unknown> } | undefined;
      await pack?.configure({ locked: false });
      await pack?.deleteCompendium();
    }, packId);
  }
});

test("an Actor's Items move, nest, derive and duplicate, leave a Container dragged onto the Inventory, and go with their Container's deletion; invalid moves are refused", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const physical = (weight: number, units: number, extra: Record<string, unknown> = {}) => ({ weight: { actual: { base: weight }, felt: { base: weight } }, carryingUnits: units, ...extra });
    await actor.createEmbeddedDocuments("Item", [
      { name: "Backpack", type: "container", system: physical(2, 0) },
      { name: "Satchel", type: "container", system: physical(1, 1, { equipped: true, weightBehavior: { type: "percent", value: 50, when: "equipped" } }) },
      { name: "Holding", type: "container", system: physical(0.5, 1, { weightBehavior: { type: "fixed" }, capacity: { weight: 3, carryingUnits: null } }) },
      { name: "Lamp", type: "gear", system: physical(1, 1, { equipped: true }) },
      { name: "Rope", type: "gear", system: physical(1, 1, { stacking: { type: "stack", quantity: 3 } }) },
      { name: "Rounds", type: "ammunition", system: { ...physical(0.01, 0.1), quantity: 10, caliber: "9mm" } },
      { name: "Box", type: "magazine", system: { ...physical(0.5, 1), caliber: "9mm", capacity: 30, family: "stanag" } },
    ]);
    const id = (name: string) => actor.items.getName(name)!.id;
    await actor.createEmbeddedDocuments("Item", [
      { name: "Rifle", type: "weapon", system: { ...physical(3, 2), ammunition: { type: "detachable", families: ["stanag"], caliber: "9mm", magazineId: id("Box") } } },
    ]);
    return { backpack: id("Backpack"), satchel: id("Satchel"), holding: id("Holding"), lamp: id("Lamp"), rope: id("Rope"), rounds: id("Rounds"), rifle: id("Rifle"), magazine: id("Box") };
  }, actorId);
  const move = (id: string, to: string | null) =>
    page.evaluate(({ actorId, id, to }) => game.dos100.containers.moveToContainer(game.actors.get(actorId)!.items.get(id)!, to), { actorId, id, to });
  const item = async (id: string) => (await actorItems(page, actorId)).find((i) => i.id === id);

  // ── Moving keeps the document; storing it unequips it ──────────────
  expect(await move(ids.lamp, ids.backpack)).toBe(true);
  expect(await item(ids.lamp)).toMatchObject({ id: ids.lamp, containerId: ids.backpack, equipped: false });
  expect(await move(ids.lamp, ids.satchel)).toBe(true);
  expect(await move(ids.lamp, null)).toBe(true);
  expect((await item(ids.lamp))!.containerId).toBeNull();
  // A stored Item can't be equipped.
  await move(ids.lamp, ids.backpack);
  await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.update({ "system.equipped": true }), { actorId, id: ids.lamp });
  expect((await item(ids.lamp))!.equipped).toBe(false);

  // ── Derivation: an equipped Percent Container, and a Fixed one ─────
  await move(ids.rope, ids.satchel);
  await move(ids.rounds, ids.satchel);
  await move(ids.rifle, ids.holding);
  const satchelUuid = await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.uuid, { actorId, id: ids.satchel });
  const satchel = await openSheetAt(page, satchelUuid, 0, "contents");
  // 1 + Rope 3 + Rounds 0.1; Felt halves the contents while equipped.
  await expect(satchel.locator("[data-loaded-weight]")).toHaveText("4.1 kgs");
  await expect(satchel.locator("[data-loaded-felt]")).toHaveText("2.55 kgs");
  // A quantity change re-renders the open Container sheet with new figures.
  await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.update({ "system.stacking.quantity": 5 }), { actorId, id: ids.rope });
  await expect(satchel.locator("[data-loaded-weight]")).toHaveText("6.1 kgs");
  // Rope ×5 at 1 Unit, then 10 Rounds at 0.1.
  await expect(satchel.locator('[data-content-id] [data-content-units]')).toHaveText(["5", "1"]);
  // Dragged by its row onto the Actor's Inventory: the same Rounds, out of
  // the Satchel at the root, every unit kept.
  const actorSheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await page.evaluate((id) => { foundry.applications.instances.get(id)?.setPosition({ left: 630, top: 10, width: 640 }); }, (await actorSheet.getAttribute("id"))!);
  await actorSheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  await drag(satchel.locator(`[data-content-id="${ids.rounds}"]`), actorSheet.locator(".pc-inventory-encumbrance"));
  await expect.poll(async () => (await item(ids.rounds))?.containerId).toBeNull();
  expect(await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.system["quantity"], { actorId, id: ids.rounds })).toBe(10);
  await expect(satchel.locator("[data-container-contents] tbody tr")).toHaveText([/Rope/]);
  await move(ids.rounds, ids.satchel);
  await closeSheet(page, satchelUuid);
  const holdingUuid = await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.uuid, { actorId, id: ids.holding });
  const holding = await openSheet(page, holdingUuid);
  await openTab(holding, "contents");
  // The installed Magazine follows its Weapon and counts once, beside it.
  await expect(holding.locator("[data-container-contents] tbody tr")).toHaveText([/Box/, /Rifle/]);
  await expect(holding.locator("[data-contents-weight]")).toHaveText("3.5 kgs");
  // Fixed: weighs only itself outside, but its contents still fill it — over, advisorily.
  await expect(holding.locator("[data-loaded-weight]")).toHaveText("0.5 kgs");
  await expect(holding.locator('[data-capacity="weight"]')).toHaveAttribute("data-exceeded", "");
  await closeSheet(page, holdingUuid);
  // The installed Magazine can't be moved apart from its Weapon.
  expect(await move(ids.magazine, ids.backpack)).toBe(false);

  // ── A populated Container moves whole; circular containment is refused ──
  expect(await move(ids.satchel, ids.backpack)).toBe(true);
  expect((await item(ids.satchel))!.equipped).toBe(false);
  expect((await item(ids.rope))!.containerId).toBe(ids.satchel);
  expect((await item(ids.rounds))!.containerId).toBe(ids.satchel);
  expect(await move(ids.backpack, ids.satchel)).toBe(false);
  await page.evaluate(({ actorId, id, to }) => game.actors.get(actorId)!.items.get(id)!.update({ "system.containerId": to }), { actorId, id: ids.backpack, to: ids.backpack });
  expect((await item(ids.backpack))!.containerId).toBeNull();

  // ── Duplicating copies the whole tree independently ────────────────
  const before = await actorItems(page, actorId);
  await page.evaluate(({ actorId, id }) => game.dos100.containers.duplicateTree(game.actors.get(actorId)!.items.get(id)!), { actorId, id: ids.backpack });
  const after = await actorItems(page, actorId);
  const copies = after.filter((i) => !before.some((b) => b.id === i.id));
  // Backpack, Lamp, Satchel, Rope, Rounds.
  expect(copies.map((c) => c.name).sort()).toEqual(["Backpack (Copy)", "Lamp", "Rope", "Rounds", "Satchel"]);
  const copiedBackpack = copies.find((c) => c.name === "Backpack (Copy)")!;
  const copiedSatchel = copies.find((c) => c.name === "Satchel")!;
  expect(copiedSatchel.containerId).toBe(copiedBackpack.id);
  expect(copies.find((c) => c.name === "Rope")!.containerId).toBe(copiedSatchel.id);
  for (const original of before) expect(after.find((i) => i.id === original.id)).toEqual(original);

  // ── Deleting a Container deletes everything in it, after saying so ──
  // Backpack ⊃ { Lamp, Satchel ⊃ { Rope, Rounds } }, through the Inventory's Delete.
  const containers = actorSheet.getByRole("region", { name: "Containers" });
  await containers.locator(`[data-item-row="${ids.backpack}"] [data-action="deleteItem"]`).click();
  const confirm = page.locator(".application.dialog").filter({ hasText: "Delete with Contents" });
  await expect(confirm).toContainText("Everything stored in Backpack is deleted with it: 4 in all");
  // Cancel deletes nothing.
  await confirm.locator('[data-action="cancel"]').click();
  await expect(confirm).toHaveCount(0);
  expect(await item(ids.backpack)).toBeDefined();
  await containers.locator(`[data-item-row="${ids.backpack}"] [data-action="deleteItem"]`).click();
  await confirm.locator('[data-action="delete"]').click();
  const gone = [ids.backpack, ids.lamp, ids.satchel, ids.rope, ids.rounds];
  await expect.poll(async () => (await actorItems(page, actorId)).filter((i) => gone.includes(i.id))).toEqual([]);
  // Its duplicate is another object, untouched.
  const remaining = await actorItems(page, actorId);
  for (const copy of copies) expect(remaining.find((i) => i.id === copy.id), copy.name).toEqual(copy);

  // A Weapon's detachable Magazine is its own possession: deleting the
  // Holding deletes the Rifle in it, as deleting the Rifle alone would,
  // and the Box stays, at the root.
  expect(await page.evaluate(({ actorId, id }) => game.dos100.containers.deleteContainer(game.actors.get(actorId)!.items.get(id)!), { actorId, id: ids.holding })).toBe(true);
  await expect.poll(async () => (await actorItems(page, actorId)).some((i) => i.id === ids.rifle)).toBe(false);
  expect(await item(ids.magazine)).toMatchObject({ id: ids.magazine, containerId: null });
  await page.evaluate(async (id) => foundry.applications.instances.get(id)?.close(), (await actorSheet.getAttribute("id"))!);
});

test("world definitions dragged from the sidebar are acquired as copies, stored Items move, and deletion takes only what was stored", async ({ foundryPage: page, fixtureLane }) => {
  const p = prefix(fixtureLane);
  const ids = await page.evaluate(async (p) => {
    for (const stale of game.items.filter((i) => i.name.startsWith(p))) if (game.items.get(stale.id)) await stale.delete();
    const physical = (weight: number, units: number) => ({ weight: { actual: { base: weight }, felt: { base: weight } }, carryingUnits: units });
    const make = async (name: string, type: string, system: Record<string, unknown>) => (await Item.create({ name: `${p} ${name}`, type, system }))!.id;
    return {
      lamp: await make("Lamp", "gear", physical(1, 1)),
      rifle: await make("Rifle", "weapon", physical(3, 2)),
      rucksack: await make("Rucksack", "container", physical(2, 4)),
      pouch: await make("Pouch", "container", physical(0.5, 1)),
    };
  }, p);
  const all = () => worldItems(page, fixtureLane);
  const named = async (name: string) => (await all()).filter((i) => i.name === `${p} ${name}`);
  const where = async (id: string) => (await all()).find((i) => i.id === id)?.containerId;
  await showItemsDirectory(page);
  const rucksack = await openSheetAt(page, `Item.${ids.rucksack}`, 0, "contents");
  const pouch = await openSheetAt(page, `Item.${ids.pouch}`, 630, "contents");

  // ── The owner's case: one Lamp definition into two Containers ──────
  expect(await drag(directoryEntry(page, ids.lamp), contentsOf(rucksack))).toContain(ids.lamp);
  await drag(directoryEntry(page, ids.rifle), contentsOf(rucksack));
  await expect(rucksack.locator("[data-container-contents] tbody tr")).toHaveText([/Lamp/, /Rifle/]);
  await drag(directoryEntry(page, ids.lamp), contentsOf(pouch));
  await expect(pouch.locator("[data-container-contents] tbody tr")).toHaveText([/Lamp/]);
  // Three independent Lamps: the definition, one in each Container.
  const lamps = await named("Lamp");
  expect(lamps.map((l) => l.containerId).sort()).toEqual([ids.pouch, ids.rucksack, null].sort());
  const inRucksack = lamps.find((l) => l.containerId === ids.rucksack)!.id;
  const inPouch = lamps.find((l) => l.containerId === ids.pouch)!.id;
  const rifleCopy = (await named("Rifle")).find((r) => r.id !== ids.rifle)!;
  expect(rifleCopy.containerId).toBe(ids.rucksack);
  expect(await where(ids.rifle)).toBeNull();
  // The definitions stay listed; what was stored isn't.
  await expect(directoryEntry(page, ids.lamp)).toHaveCount(1);
  await expect(directoryEntry(page, ids.rifle)).toHaveCount(1);
  for (const id of [inRucksack, inPouch, rifleCopy.id]) await expect(directoryEntry(page, id)).toHaveCount(0);

  // ── Each copy is its own object ────────────────────────────────────
  const breakpoints = (id: string) => page.evaluate((id) => (game.items.get(id)!.system["breakpoints"] as { value: number }).value, id);
  await page.evaluate((id) => game.items.get(id)!.update({ "system.breakpoints.value": 50 }), inRucksack);
  expect([await breakpoints(inRucksack), await breakpoints(inPouch), await breakpoints(ids.lamp)]).toEqual([50, 200, 200]);

  // ── A stored Item dragged by its row moves, keeping its identity ───
  await drag(rucksack.locator(`[data-content-id="${inRucksack}"]`), contentsOf(pouch));
  await expect.poll(() => where(inRucksack)).toBe(ids.pouch);
  expect(await breakpoints(inRucksack)).toBe(50);
  expect(await named("Lamp")).toHaveLength(3);
  await expect(pouch.locator("[data-container-contents] tbody tr")).toHaveText([/Lamp/, /Lamp/]);
  await expect(rucksack.locator("[data-container-contents] tbody tr")).toHaveText([/Rifle/]);
  // ── Delete on a row deletes that instance only ─────────────────────
  // At once, as in the Inventory: it's a Lamp, holding nothing.
  await pouch.locator(`[data-content-id="${inPouch}"] [data-action="deleteContent"]`).click();
  await expect.poll(async () => (await named("Lamp")).map((l) => l.id).sort()).toEqual([ids.lamp, inRucksack].sort());
  // The other copy and the definition are untouched, and nothing new is listed.
  expect(await breakpoints(inRucksack)).toBe(50);
  expect(await where(inRucksack)).toBe(ids.pouch);
  expect([await where(ids.lamp), await breakpoints(ids.lamp)]).toEqual([null, 200]);
  await expect(directoryEntry(page, ids.lamp)).toHaveCount(1);
  await expect(directoryEntry(page, inPouch)).toHaveCount(0);
  await expect(pouch.locator("[data-container-contents] tbody tr")).toHaveText([/Lamp/]);

  // ── A populated Container moves whole ──────────────────────────────
  // Moved by a macro, the directory follows at once: the Pouch leaves it.
  await page.evaluate(({ pouch, rucksack }) => game.dos100.containers.moveToContainer(game.items.get(pouch)!, rucksack), { pouch: ids.pouch, rucksack: ids.rucksack });
  await expect(directoryEntry(page, ids.pouch)).toHaveCount(0);
  expect(await where(inRucksack)).toBe(ids.pouch);
  await expect(rucksack.locator("[data-container-contents] tbody tr")).toHaveText([/Pouch/, /Rifle/]);

  // ── Deleting a nested Container deletes it with its contents ───────
  // Its ancestor and sibling stay.
  await closeSheet(page, `Item.${ids.pouch}`);
  await rucksack.locator(`[data-content-id="${ids.pouch}"] [data-action="deleteContent"]`).click();
  const confirm = page.locator(".application.dialog").filter({ hasText: "Delete with Contents" });
  await expect(confirm).toContainText(`Everything stored in ${p} Pouch is deleted with it: 1 in all`);
  await confirm.locator('[data-action="delete"]').click();
  await expect.poll(async () => (await all()).map((i) => i.id).sort()).toEqual([ids.lamp, ids.rifle, ids.rucksack, rifleCopy.id].sort());
  await expect(rucksack.locator("[data-container-contents] tbody tr")).toHaveText([/Rifle/]);
  await closeSheet(page, `Item.${ids.rucksack}`);

  // ── The directory's own Delete says so too, and takes it all ───────
  await page.evaluate((id) => void game.items.get(id)!.deleteDialog(), ids.rucksack);
  await expect(confirm).toContainText(`Everything stored in ${p} Rucksack is deleted with it: 1 in all`);
  await confirm.locator('[data-action="delete"]').click();
  // The definitions remain, listed as they were; nothing stored was released.
  await expect.poll(async () => (await all()).map((i) => i.id).sort()).toEqual([ids.lamp, ids.rifle].sort());
  await expect(directoryEntry(page, ids.rucksack)).toHaveCount(0);
  await expect(directoryEntry(page, rifleCopy.id)).toHaveCount(0);
  for (const id of [ids.lamp, ids.rifle]) await expect(directoryEntry(page, id)).toHaveCount(1);
});

test("an Actor acquires the same nonstackable definitions repeatedly, as independent objects", async ({ foundryPage: page, fixtureLane }) => {
  const p = prefix(fixtureLane);
  const { actorId } = await resetFixtures(page, fixtureLane);
  const uuids = await page.evaluate(async (p) => {
    for (const stale of game.items.filter((i) => i.name.startsWith(p))) if (game.items.get(stale.id)) await stale.delete();
    const make = async (name: string, type: string, system: Record<string, unknown> = {}) => (await Item.create({ name: `${p} ${name}`, type, system }))!;
    const kit = await make("Kit", "container");
    await make("Bandage", "gear", { containerId: kit.id });
    return {
      flashlight: (await make("Flashlight", "gear")).uuid,
      shotgun: (await make("Shotgun", "weapon", { ammunition: { type: "internal", magazineId: null, magazine: { name: "", caliber: "12 gauge", capacity: 6, storageType: "tube" } } })).uuid,
      plate: (await make("Plate", "armor")).uuid,
      kit: kit.uuid,
    };
  }, p);
  for (const uuid of [uuids.flashlight, uuids.flashlight, uuids.flashlight, uuids.shotgun, uuids.shotgun, uuids.plate, uuids.plate, uuids.kit, uuids.kit]) await dropOnActor(page, actorId, uuid);
  // By type too: an internal Magazine is named after its Weapon.
  const types: Record<string, string> = { Flashlight: "gear", Bandage: "gear", Shotgun: "weapon", Plate: "armor", Kit: "container" };
  const owned = async (name: string) => (await actorItems(page, actorId)).filter((i) => i.name === `${p} ${name}` && i.type === types[name]);
  const magazineOf = (id: string) => page.evaluate(({ actorId, id }) => (game.actors.get(actorId)!.items.get(id)!.system["ammunition"] as { magazineId: string | null }).magazineId, { actorId, id });

  // Every drop is another object: none rejected, relocated, overwritten or stacked.
  const flashlights = await owned("Flashlight");
  expect(flashlights).toHaveLength(3);
  expect(new Set(flashlights.map((f) => f.id)).size).toBe(3);
  expect(await owned("Plate")).toHaveLength(2);
  const shotguns = await owned("Shotgun");
  expect(shotguns).toHaveLength(2);
  // Each Weapon has its own internal Magazine.
  await expect.poll(async () => (await Promise.all(shotguns.map((s) => magazineOf(s.id)))).every((m) => m !== null)).toBe(true);
  const magazines = await Promise.all(shotguns.map((s) => magazineOf(s.id)));
  expect(new Set(magazines).size).toBe(2);
  // Each Kit has its own Bandage.
  const kits = await owned("Kit");
  const bandages = await owned("Bandage");
  expect(kits).toHaveLength(2);
  expect(bandages.map((b) => b.containerId).sort()).toEqual(kits.map((k) => k.id).sort());

  // Changing one never changes another.
  const update = (id: string, data: Record<string, unknown>) => page.evaluate(({ actorId, id, data }) => game.actors.get(actorId)!.items.get(id)!.update(data), { actorId, id, data });
  const system = (id: string) => page.evaluate(({ actorId, id }) => JSON.parse(JSON.stringify(game.actors.get(actorId)!.items.get(id)!.system)) as Record<string, unknown>, { actorId, id });
  await update(flashlights[0]!.id, { "system.breakpoints.value": 40 });
  await update(flashlights[1]!.id, { "system.equipped": true });
  await page.evaluate(({ actorId, id, to }) => game.dos100.containers.moveToContainer(game.actors.get(actorId)!.items.get(id)!, to), { actorId, id: flashlights[2]!.id, to: kits[0]!.id });
  const after = await Promise.all(flashlights.map((f) => system(f.id)));
  expect(after.map((s) => (s["breakpoints"] as { value: number }).value)).toEqual([40, 200, 200]);
  expect(after.map((s) => s["equipped"])).toEqual([false, true, false]);
  expect(after.map((s) => s["containerId"])).toEqual([null, null, kits[0]!.id]);
  const plates = await owned("Plate");
  await update(plates[0]!.id, { "system.equipped": true });
  expect((await owned("Plate")).map((pl) => pl.equipped).sort()).toEqual([false, true]);

  // Deleting one spares the other and what the other owns.
  await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.delete(), { actorId, id: shotguns[0]!.id });
  const ownedIds = async () => (await actorItems(page, actorId)).map((i) => i.id);
  expect(await ownedIds()).toContain(shotguns[1]!.id);
  expect(await ownedIds()).toContain(magazines[1]!);
  // Deleting one Kit deletes its own Bandage, never the other Kit's.
  expect(await page.evaluate(({ actorId, id }) => game.dos100.containers.deleteContainer(game.actors.get(actorId)!.items.get(id)!), { actorId, id: kits[1]!.id })).toBe(true);
  const remaining = await actorItems(page, actorId);
  expect(remaining.find((i) => i.id === kits[0]!.id)).toBeDefined();
  expect(remaining.filter((i) => i.name === `${p} Bandage`).map((b) => b.containerId)).toEqual([kits[0]!.id]);
  expect(remaining.filter((i) => i.containerId === kits[0]!.id).map((i) => i.name).sort()).toEqual([`${p} Bandage`, `${p} Flashlight`]);
  // The world definitions are untouched.
  expect(await page.evaluate((p) => game.items.filter((i) => i.name === `${p} Bandage`).length, p)).toBe(1);
});
