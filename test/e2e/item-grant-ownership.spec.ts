import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { contributingNames, openPcSheet } from "./support/pc-sheet.js";
import { reloadGmPage } from "./support/session.js";

// Grant ownership across Foundry's document lifecycle: a copy is
// independent (none of the original's children or parent), and a parent
// only holds off or deletes the children that name it, and never changes
// whether a child is switched on. The copy data itself is unit-tested
// (grant-relationships.test.ts).

type Relation = { id: string; name: string; type: string; active: unknown; grantedBy: string | null; children: string[]; supplements: string[]; slot: unknown; lane: unknown };

async function relations(page: Page, actorId: string): Promise<Relation[]> {
  return page.evaluate(({ actorId, systemId }) =>
    game.actors.get(actorId)!.items.map((item) => ({
      id: item.id,
      name: item.name,
      type: item.type,
      active: item.system["active"],
      grantedBy: (item.getFlag(systemId, "grantedBy") as string | undefined) ?? null,
      children: (item.getFlag(systemId, "childItemIds") as string[] | undefined) ?? [],
      supplements: (item.getFlag(systemId, "supplementItemIds") as string[] | undefined) ?? [],
      slot: item.getFlag(systemId, "_grantSlot") ?? null,
      lane: item.getFlag(systemId, "e2eLane") ?? null,
    })), { actorId, systemId: SYSTEM_ID });
}

const named = (all: Relation[], name: string) => all.find((r) => r.name === name);
const only = (all: Relation[], name: string) => {
  const matches = all.filter((r) => r.name === name);
  expect(matches, name).toHaveLength(1);
  return matches[0]!;
};

// The Links tab's drop, as the sheet receives it.
async function dropLink(page: Page, actorId: string, parentId: string, uuid: string, tab: "children" | "supplements"): Promise<void> {
  await page.evaluate(async ({ actorId, parentId, uuid, tab }) => {
    const sheet = game.actors.get(actorId)!.items.get(parentId)!.sheet as unknown as { _onDropLink(event: object, section: object): Promise<void> };
    await sheet._onDropLink({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid }) } }, { dataset: { tab } });
  }, { actorId, parentId, uuid, tab });
}

async function itemUuid(page: Page, actorId: string, id: string): Promise<string> {
  return page.evaluate(({ actorId, id }) => game.actors.get(actorId)!.items.get(id)!.uuid, { actorId, id });
}

async function setActive(page: Page, actorId: string, id: string, active: boolean): Promise<void> {
  await page.evaluate(async ({ actorId, id, active }) => { await game.actors.get(actorId)!.items.get(id)!.update({ "system.active": active }); }, { actorId, id, active });
}

const grant = (kind: "child" | "supplement", name: string) => ({ id: name.replace(/\W/g, "").slice(0, 16), kind, type: "trait", name, img: "", system: {} });

test("a duplicate owns none of the original's children or parent, and no stale reference reaches another parent's child", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async ({ actorId, systemId, lane, granted }) => {
    const docs = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [
      { name: "[E2E] Parent", type: "ability", flags: { [systemId]: { e2eLane: lane } } },
      { name: "[E2E] Linked Child", type: "trait" },
      { name: "[E2E] Other Parent", type: "ability" },
      { name: "[E2E] Granter", type: "ability", system: { grants: [granted] } },
    ]);
    return Object.fromEntries(docs.map((d) => [d.name, d.id]));
  }, { actorId, systemId: SYSTEM_ID, lane: fixtureLane, granted: grant("child", "[E2E] Granted Child") });
  const parent = ids["[E2E] Parent"]!;
  const child = ids["[E2E] Linked Child"]!;
  const granter = ids["[E2E] Granter"]!;

  // 1. An owned Item with a child linked directly through its Links tab
  // (no authored grant).
  await dropLink(page, actorId, parent, await itemUuid(page, actorId, child), "children");
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Linked Child")?.grantedBy).toBe(parent);
  expect(named(await relations(page, actorId), "[E2E] Parent")!.children).toEqual([child]);
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Granted Child")?.grantedBy).toBe(granter);

  // 2-3. Duplicated from the Features tab, the copy references none of it,
  // and keeps its other flags.
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="features"]').click();
  const features = sheet.locator('.tab[data-group="primary"][data-tab="features"]');
  await features.locator(`[data-action="duplicateItem"][data-item-id="${parent}"]`).click();
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Parent (Copy)")).toBeDefined();
  let all = await relations(page, actorId);
  const copy = only(all, "[E2E] Parent (Copy)");
  expect(copy).toMatchObject({ children: [], supplements: [], grantedBy: null, slot: null, lane: fixtureLane });
  expect(only(all, "[E2E] Parent").children).toEqual([child]);

  // 4-5. The copy doesn't hold the original's child off; the original does.
  await setActive(page, actorId, copy.id, false);
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Parent (Copy)")?.active).toBe(false);
  expect(await contributingNames(page, actorId, "trait")).toContain("[E2E] Linked Child");
  await setActive(page, actorId, parent, false);
  await expect.poll(() => contributingNames(page, actorId, "trait")).not.toContain("[E2E] Linked Child");
  await setActive(page, actorId, parent, true);
  await expect.poll(() => contributingNames(page, actorId, "trait")).toContain("[E2E] Linked Child");

  // 6-7. Deleting the copy leaves the original and its child.
  await features.locator(`[data-action="deleteItem"][data-item-id="${copy.id}"]`).click();
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Parent (Copy)")).toBeUndefined();
  all = await relations(page, actorId);
  expect(only(all, "[E2E] Parent").children).toEqual([child]);
  expect(only(all, "[E2E] Linked Child").grantedBy).toBe(parent);

  // An Item with authored grants duplicates into its own, new children.
  await features.locator(`[data-action="duplicateItem"][data-item-id="${granter}"]`).click();
  await expect.poll(async () => (await relations(page, actorId)).filter((r) => r.name === "[E2E] Granted Child").length).toBe(2);
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Granter (Copy)")?.children.length).toBe(1);
  all = await relations(page, actorId);
  const granterCopy = only(all, "[E2E] Granter (Copy)");
  const originalGranted = only(all, "[E2E] Granter").children;
  expect(originalGranted).toHaveLength(1);
  expect(granterCopy.children).not.toEqual(originalGranted);
  expect(all.find((r) => r.id === granterCopy.children[0])!.grantedBy).toBe(granterCopy.id);
  expect(all.find((r) => r.id === originalGranted[0])!.grantedBy).toBe(granter);

  // A duplicated granted child keeps no parent: the original's still owns
  // only its own child.
  await features.locator(`[data-action="duplicateItem"][data-item-id="${child}"]`).click();
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Linked Child (Copy)")).toBeDefined();
  all = await relations(page, actorId);
  expect(only(all, "[E2E] Linked Child (Copy)")).toMatchObject({ grantedBy: null, slot: null });
  expect(only(all, "[E2E] Parent").children).toEqual([child]);

  // A stale reference (a parent listing another parent's child) neither
  // holds it off nor deletes it, and isn't shown in its Links tab.
  const impostor = ids["[E2E] Other Parent"]!;
  await page.evaluate(async ({ actorId, impostor, child, systemId }) => {
    await game.actors.get(actorId)!.items.get(impostor)!.update({ [`flags.${systemId}.childItemIds`]: [child] });
  }, { actorId, impostor, child, systemId: SYSTEM_ID });
  await setActive(page, actorId, impostor, false);
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Other Parent")?.active).toBe(false);
  expect(named(await relations(page, actorId), "[E2E] Linked Child")!.active).toBe(true);
  expect(await contributingNames(page, actorId, "trait")).toContain("[E2E] Linked Child");
  const shown = await page.evaluate(async ({ actorId, impostor }) => {
    const item = game.actors.get(actorId)!.items.get(impostor)!;
    await item.sheet.render(true);
    const element = document.getElementById(item.sheet.id)!;
    const rows = element.querySelectorAll('.tab[data-group="links"][data-tab="children"] tbody tr [data-action="deleteLinkedItem"]').length;
    await item.sheet.close();
    return rows;
  }, { actorId, impostor });
  expect(shown).toBe(0);

  // Linking an already-owned child to another parent reassigns it: the
  // previous parent stops listing it, so deleting that parent spares it.
  await page.evaluate(async ({ actorId, impostor, systemId }) => {
    await game.actors.get(actorId)!.items.get(impostor)!.update({ [`flags.${systemId}.childItemIds`]: [], "system.active": true });
  }, { actorId, impostor, systemId: SYSTEM_ID });
  await dropLink(page, actorId, impostor, await itemUuid(page, actorId, child), "children");
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Linked Child")?.grantedBy).toBe(impostor);
  all = await relations(page, actorId);
  expect(only(all, "[E2E] Parent").children).toEqual([]);
  expect(only(all, "[E2E] Other Parent").children).toEqual([child]);
  // Linking it under the other tab moves it rather than listing it twice.
  await dropLink(page, actorId, impostor, await itemUuid(page, actorId, child), "supplements");
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Other Parent")?.supplements).toEqual([child]);
  expect(named(await relations(page, actorId), "[E2E] Other Parent")!.children).toEqual([]);
  await dropLink(page, actorId, impostor, await itemUuid(page, actorId, child), "children");
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Other Parent")?.children).toEqual([child]);
  // An Item can't be linked beneath its own descendant.
  await dropLink(page, actorId, child, await itemUuid(page, actorId, impostor), "children");
  await expect(page.locator("#notifications .notification.warning").filter({ hasText: "already grants this item" })).toBeVisible();
  expect(named(await relations(page, actorId), "[E2E] Other Parent")!.grantedBy).toBeNull();

  await page.evaluate(async ({ actorId, parent }) => { await game.actors.get(actorId)!.items.get(parent)!.delete(); }, { actorId, parent });
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Parent")).toBeUndefined();
  expect(named(await relations(page, actorId), "[E2E] Linked Child")).toBeDefined();
  // Its rightful parent still takes it.
  await page.evaluate(async ({ actorId, impostor }) => { await game.actors.get(actorId)!.items.get(impostor)!.delete(); }, { actorId, impostor });
  await expect.poll(async () => named(await relations(page, actorId), "[E2E] Linked Child")).toBeUndefined();
});

test("a child's own on or off survives its parents being switched off and on, however often, while only an unbroken active chain counts", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  // One write, and every write it causes.
  const set = (name: string, data: Record<string, unknown>) => page.evaluate(async ({ actorId, name, data }) => {
    const actor = game.actors.get(actorId)!;
    await actor.items.getName(name)!.update(data);
    await game.dos100.energyShields.settled(actor);
  }, { actorId, name, data });
  const on = (name: string) => set(name, { "system.active": true });
  const off = (name: string) => set(name, { "system.active": false });
  // Each named Item's own switch.
  const switches = (...names: string[]) => page.evaluate(({ actorId, names }) => names.map((name) => game.actors.get(actorId)!.items.getName(name)?.system["active"]), { actorId, names });
  const counting = async () => (await contributingNames(page, actorId)).filter((name) => !name.startsWith("[E2E]"));
  const blinded = () => page.evaluate((actorId) => game.actors.get(actorId)!.statuses.has("blinded"), actorId);
  const item = (name: string, type: string, system: object = {}, kind = "child") => ({ id: name.padEnd(16, "0"), kind, type, name, img: "", system });

  // A Race granting two Traits and an unlinked-by-activation supplement;
  // Trait B grants an Effect in turn. Armor, not worn, grants an Ability.
  await page.evaluate(async ({ actorId, race, armor }) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [race, armor]);
    await game.dos100.energyShields.settled(actor);
  }, {
    actorId,
    race: { name: "Race", type: "race", system: { active: true, grants: [item("A", "trait"), item("B", "trait", { grants: [item("Glare", "effect", { statuses: ["blinded"], deleteOnExpire: true })] }), item("Manual", "ability", {}, "supplement")] } },
    armor: { name: "Armor", type: "armor", system: { equipped: false, grants: [item("Servo", "ability")] } },
  });
  await expect.poll(counting).toEqual(["A", "B", "Glare", "Manual", "Race"]);
  expect(await switches("Servo")).toEqual([true]);

  // The player switches A off. The Race's cycles never bring it back, never
  // touch the others, B's own child included. What holds that one off is
  // the Race, not B, which is on.
  const holder = (name: string) => page.evaluate(({ actorId, name }) => (game.actors.get(actorId)!.items.getName(name) as unknown as { heldOffBy: { name: string } | null }).heldOffBy?.name ?? null, { actorId, name });
  await off("A");
  for (let cycle = 0; cycle < 2; cycle++) {
    await off("Race");
    expect(await counting()).toEqual(["Manual"]);
    expect([await holder("A"), await holder("B"), await holder("Glare"), await holder("Manual")]).toEqual([null, "Race", "Race", null]);
    expect(await switches("A", "B", "Glare")).toEqual([false, true, true]);
    expect(await blinded()).toBe(false);
    await on("Race");
    expect(await counting()).toEqual(["B", "Glare", "Manual", "Race"]);
    expect(await blinded()).toBe(true);
  }

  // Choices made while the Race is off count once it is on, after a reload
  // too. B off holds its own child off without changing it.
  await off("Race");
  await on("A");
  await off("B");
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="features"]').click();
  const dimmed = sheet.locator("section[data-tab='features'] .depleted");
  await expect.poll(async () => (await dimmed.allTextContents()).sort()).toEqual(["A", "B", "Servo"]);
  await expect(dimmed.filter({ hasText: /^A$/ })).toHaveAttribute("data-tooltip", /while Race, which grants it/);
  // Held off, a pinned Effect says so from Quick Use, and stays switched on.
  await set("Glare", { "system.actions.pinned": true });
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="dashboard"]').click();
  await sheet.locator('[data-action="useQuickItem"]').click();
  await expect(page.locator("#notifications .notification.warning").filter({ hasText: /^Glare: .* while B, which grants it/ })).toBeVisible();
  expect(await switches("Glare")).toEqual([true]);
  await reloadGmPage(page);
  expect(await counting()).toEqual(["Manual"]);
  await on("Race");
  expect(await counting()).toEqual(["A", "Manual", "Race"]);
  expect(await switches("Glare")).toEqual([true]);

  // The same under a physical parent, whatever takes it off.
  await off("Servo");
  await set("Armor", { "system.equipped": true });
  expect(await counting()).toEqual(["A", "Armor", "Manual", "Race"]);
  await on("Servo");
  expect(await counting()).toContain("Servo");
  await page.evaluate(async (actorId) => { await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [{ name: "Locker", type: "container" }]); }, actorId);
  const locker = (await relations(page, actorId)).find((r) => r.name === "Locker")!.id;
  await set("Armor", { "system.containerId": locker });
  expect(await counting()).not.toContain("Servo");
  expect(await switches("Servo")).toEqual([true]);

  // Alpha.1 switched a parent's children off with it and kept no record of
  // which had been off: such a parent still brings them all back once, and
  // they keep their own choices from then on. Choosing one while it is off
  // is already a choice.
  const legacy = (name: string) => page.evaluate(async ({ actorId, name, systemId }) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [
      { name, type: "template", system: { active: false } }, { name: `${name} 1`, type: "trait", system: { active: false } }, { name: `${name} 2`, type: "trait", system: { active: false } },
    ]);
    const [parent, one, two] = [name, `${name} 1`, `${name} 2`].map((n) => actor.items.getName(n));
    for (const child of [one!, two!]) await child.update({ [`flags.${systemId}.grantedBy`]: parent!.id });
    await parent!.update({ [`flags.${systemId}.childItemIds`]: [one!.id, two!.id] });
  }, { actorId, name, systemId: SYSTEM_ID });
  await legacy("Old");
  await on("Old");
  await expect.poll(() => switches("Old 1", "Old 2")).toEqual([true, true]);
  await off("Old 1");
  await off("Old");
  await on("Old");
  expect(await switches("Old 1", "Old 2")).toEqual([false, true]);
  await legacy("Older");
  await on("Older 1");
  await off("Older 1");
  expect(await counting()).not.toContain("Older 2");
  await on("Older");
  expect(await switches("Older 1", "Older 2")).toEqual([false, true]);
  expect(await counting()).toContain("Older 2");
});

test("copying to another Actor, by drop, XP acquisition or Links acquisition, brings no source-Actor grant references", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId: sourceId } = await resetFixtures(page, fixtureLane);
  const targetId = await page.evaluate(async ({ systemId, lane }) => {
    const actor = await Actor.create({ name: "[E2E] Recipient", type: "pc", flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } });
    return actor!.id;
  }, { systemId: SYSTEM_ID, lane: fixtureLane });
  const ids = await page.evaluate(async ({ actorId, systemId, lane, granted }) => {
    const docs = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [
      { name: "[E2E] Hub", type: "trait", flags: { [systemId]: { e2eLane: lane } } },
      { name: "[E2E] Spoke", type: "effect" },
      { name: "[E2E] Granting Ability", type: "ability", system: { grants: [granted] } },
    ]);
    return Object.fromEntries(docs.map((d) => [d.name, d.id]));
  }, { actorId: sourceId, systemId: SYSTEM_ID, lane: fixtureLane, granted: grant("child", "[E2E] Source Child") });
  await dropLink(page, sourceId, ids["[E2E] Hub"]!, await itemUuid(page, sourceId, ids["[E2E] Spoke"]!), "children");
  await expect.poll(async () => named(await relations(page, sourceId), "[E2E] Spoke")?.grantedBy).toBe(ids["[E2E] Hub"]);
  await expect.poll(async () => named(await relations(page, sourceId), "[E2E] Source Child")?.grantedBy).toBe(ids["[E2E] Granting Ability"]);
  const sourceBefore = await relations(page, sourceId);
  const sourceChild = only(sourceBefore, "[E2E] Source Child");

  await openPcSheet(page, targetId);
  const drop = (id: string) => page.evaluate(async ({ sourceId, targetId, id }) => {
    const uuid = game.actors.get(sourceId)!.items.get(id)!.uuid;
    await game.actors.get(targetId)!.sheet._onDrop({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid }) } });
  }, { sourceId, targetId, id });

  // Core's drop: a parent arrives without its children, a child without
  // its parent; other flags come along.
  await drop(ids["[E2E] Hub"]!);
  await drop(ids["[E2E] Spoke"]!);
  await drop(sourceChild.id);
  await expect.poll(async () => (await relations(page, targetId)).length).toBe(3);
  let target = await relations(page, targetId);
  expect(only(target, "[E2E] Hub")).toMatchObject({ children: [], supplements: [], grantedBy: null, lane: fixtureLane });
  expect(only(target, "[E2E] Spoke")).toMatchObject({ grantedBy: null });
  expect(only(target, "[E2E] Source Child")).toMatchObject({ grantedBy: null, slot: null });

  // XP acquisition: the acquired Ability creates its own child here.
  void drop(ids["[E2E] Granting Ability"]!);
  const dialog = page.locator(".ability-acquisition-dialog");
  await dialog.locator("button[data-action='skip']").click();
  await expect.poll(async () => named(await relations(page, targetId), "[E2E] Granting Ability")?.children.length).toBe(1);
  target = await relations(page, targetId);
  const acquired = only(target, "[E2E] Granting Ability");
  expect(acquired.children).not.toContain(sourceChild.id);
  expect(target.find((r) => r.id === acquired.children[0])).toMatchObject({ name: "[E2E] Source Child", grantedBy: acquired.id });

  // Links acquisition: the copy belongs to the new parent, and only to it.
  await dropLink(page, targetId, only(target, "[E2E] Hub").id, await itemUuid(page, sourceId, sourceChild.id), "supplements");
  await expect.poll(async () => named(await relations(page, targetId), "[E2E] Hub")?.supplements.length).toBe(1);
  target = await relations(page, targetId);
  const hub = only(target, "[E2E] Hub");
  expect(target.find((r) => r.id === hub.supplements[0])).toMatchObject({ name: "[E2E] Source Child", grantedBy: hub.id, slot: null, children: [] });

  // Nothing on the source changed.
  expect(await relations(page, sourceId)).toEqual(sourceBefore);
});
