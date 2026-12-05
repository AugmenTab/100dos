import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openTab } from "./support/item-sheet.js";

// Containers in live Foundry: authoring a populated world Container through
// its sheet, acquiring it whole on an Actor, a compendium round trip, and
// an Actor's containment lifecycle with its derived figures and refusals.
// Rendering is covered in test/browser/item-sheet-container.spec.ts and
// pc-sheet-inventory.spec.ts; graph, derivation and copy planning in
// src/module/items/containment.test.ts and inventory/container-tree.test.ts.

type Stored = { id: string; name: string; containerId: string | null; equipped: boolean };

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
  await page.evaluate(async (uuid) => { await fromUuidSync(uuid)!.sheet.close(); }, uuid);
}

// Every Item of a collection whose name starts with the lane prefix, with
// where it is stored.
async function worldItems(page: Page, lane: number): Promise<Stored[]> {
  return page.evaluate((p) => game.items.filter((i) => i.name.startsWith(p)).map((i) => ({ id: i.id, name: i.name, containerId: (i.system.containerId as string | null) ?? null, equipped: i.system.equipped === true })), prefix(lane));
}

async function actorItems(page: Page, actorId: string): Promise<Stored[]> {
  return page.evaluate((actorId) => game.actors.get(actorId)!.items.map((i) => ({ id: i.id, name: i.name, containerId: (i.system.containerId as string | null) ?? null, equipped: i.system.equipped === true })), actorId);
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
  await openTab(sheet, "details");
  await sheet.locator("input[data-capacity-weight]").fill("10");
  await sheet.locator("input[data-capacity-weight]").press("Tab");
  await sheet.locator('button[data-behavior="percent"]').click();
  await expect(sheet.locator("input[data-reduction-value]")).toHaveValue("50");
  await sheet.locator("input[data-reduction-value]").fill("25");
  await sheet.locator("input[data-reduction-value]").press("Tab");
  await expect.poll(() => page.evaluate((id) => JSON.stringify(game.items.get(id)!.system.weightBehavior), rucksack)).toBe(JSON.stringify({ type: "percent", value: 25, when: "equipped" }));
  expect(await page.evaluate((id) => game.items.get(id)!.system.capacity, rucksack)).toEqual({ weight: 10, carryingUnits: null });

  // ── Contents: created inside, nested, and one moved in by a drop ───
  const knifeUuid = await page.evaluate(async ({ p, rucksack }) => {
    const physical = (weight: number, units: number) => ({ weight: { actual: { base: weight }, felt: { base: weight } }, carryingUnits: units });
    await Item.create({ name: `${p} Rope`, type: "gear", system: { ...physical(1, 1), containerId: rucksack, stacking: { type: "stack", quantity: 4 } } });
    const pouch = (await Item.create({ name: `${p} Pouch`, type: "container", system: { ...physical(0.5, 1), containerId: rucksack } }))!;
    await Item.create({ name: `${p} Coins`, type: "gear", system: { ...physical(0.25, 0), containerId: pouch.id, price: { base: 10 } } });
    const knife = (await Item.create({ name: `${p} Knife`, type: "weapon", system: physical(1, 1) }))!;
    return knife.uuid;
  }, { p, rucksack });
  await page.evaluate(async ({ uuid, knifeUuid }) => {
    const sheet = fromUuidSync(uuid)!.sheet as unknown as { _onDropContent(event: object): Promise<void> };
    await sheet._onDropContent({ preventDefault() {}, stopPropagation() {}, target: null, dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid: knifeUuid }) } });
  }, { uuid, knifeUuid });
  await expect.poll(async () => byName(await worldItems(page, fixtureLane), "Knife").containerId).toBe(rucksack);

  // ── Persistence and derived figures, after closing and reopening ───
  await closeSheet(page, uuid);
  const reopened = await openSheet(page, uuid);
  await openTab(reopened, "contents");
  await expect(reopened.locator("[data-container-contents] tbody tr")).toHaveText([/Knife/, /Pouch/, /Rope/]);
  await expect(reopened.locator('[data-content-id] [data-content-units]')).toHaveText(["1", "1", "4"]);
  // 2 + Knife 1 + Pouch (0.5 + 0.25) + Rope 4; unequipped, so no reduction.
  await expect(reopened.locator("[data-loaded-weight]")).toHaveText("Weight: 7.75 kgs");
  await expect(reopened.locator("[data-loaded-felt]")).toHaveText("Felt Weight: 7.75 kgs");
  await expect(reopened.locator("[data-loaded-price]")).toHaveText("Price: 60");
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
  for (const name of ["Rope", "Pouch", "Coins", "Knife"]) expect(listed, name).not.toContain(byName(source, name).id);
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

    // ── A locked compendium refuses, and nothing is written ──────────
    const refused = await page.evaluate(async ({ packId, rucksack }) => {
      const pack = game.packs.get(packId)! as unknown as { configure(c: object): Promise<unknown>; index: { size: number } };
      await pack.configure({ locked: true });
      const copy = await game.dos100.containers.copyTree(game.items.get(rucksack)!, { kind: "pack", pack: packId }, { containerId: null });
      return { copy, size: pack.index.size };
    }, { packId, rucksack });
    expect(refused).toEqual({ copy: null, size: 3 });
  } finally {
    await page.evaluate(async (packId) => {
      const pack = game.packs.get(packId) as unknown as { configure(c: object): Promise<unknown>; deleteCompendium(): Promise<unknown> } | undefined;
      await pack?.configure({ locked: false });
      await pack?.deleteCompendium();
    }, packId);
  }
});

test("an Actor's Items move, nest, derive, duplicate and survive their Container's deletion; invalid moves are refused", async ({ foundryPage: page, fixtureLane }) => {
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
  expect(await page.evaluate(({ actorId, id }) => game.dos100.containers.takeOutOneLevel(game.actors.get(actorId)!.items.get(id)!), { actorId, id: ids.lamp })).toBe(true);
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
  const satchel = await openSheet(page, satchelUuid);
  // 1 + Rope 3 + Rounds 0.1; Felt halves the contents while equipped.
  await expect(satchel.locator("[data-loaded-weight]")).toHaveText("Weight: 4.1 kgs");
  await expect(satchel.locator("[data-loaded-felt]")).toHaveText("Felt Weight: 2.55 kgs");
  // A quantity change re-renders the open Container sheet with new figures.
  await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.update({ "system.stacking.quantity": 5 }), { actorId, id: ids.rope });
  await expect(satchel.locator("[data-loaded-weight]")).toHaveText("Weight: 6.1 kgs");
  await openTab(satchel, "contents");
  // Rope ×5 at 1 Unit, then 10 Rounds at 0.1.
  await expect(satchel.locator('[data-content-id] [data-content-units]')).toHaveText(["5", "1"]);
  await closeSheet(page, satchelUuid);
  const holdingUuid = await page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.uuid, { actorId, id: ids.holding });
  const holding = await openSheet(page, holdingUuid);
  await openTab(holding, "contents");
  // The installed Magazine follows its Weapon and counts once, beside it.
  await expect(holding.locator("[data-container-contents] tbody tr")).toHaveText([/Box/, /Rifle/]);
  await expect(holding.locator("[data-contents-weight]")).toHaveText("3.5");
  // Fixed: weighs only itself outside, but its contents still fill it — over, advisorily.
  await expect(holding.locator("[data-loaded-weight]")).toHaveText("Weight: 0.5 kgs");
  await expect(holding.locator('[data-capacity="weight"]')).toHaveAttribute("data-exceeded", "");
  await closeSheet(page, holdingUuid);
  // The installed Magazine can't be moved apart from its Weapon.
  expect(await move(ids.magazine, ids.backpack)).toBe(false);

  // ── Circular containment is refused ────────────────────────────────
  expect(await move(ids.satchel, ids.backpack)).toBe(true);
  expect((await item(ids.satchel))!.equipped).toBe(false);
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

  // ── Deleting a Container releases its contents one level outward ───
  expect(await page.evaluate(({ actorId, id }) => game.dos100.containers.deleteContainer(game.actors.get(actorId)!.items.get(id)!), { actorId, id: ids.backpack })).toBe(true);
  const remaining = await actorItems(page, actorId);
  expect(remaining.find((i) => i.id === ids.backpack)).toBeUndefined();
  expect(remaining.find((i) => i.id === ids.satchel)!.containerId).toBeNull();
  expect(remaining.find((i) => i.id === ids.lamp)!.containerId).toBeNull();
  expect(remaining.find((i) => i.id === ids.rope)!.containerId).toBe(ids.satchel);
});
