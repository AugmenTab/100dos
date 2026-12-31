// Stackable Weapons in a live world: throwing knives and grenades held as
// one Item, spent through the ordinary Action use, and adjusted from the
// sheets. The rules themselves (identity, spend, rows) are unit tested in
// gear.test.ts, run-action.test.ts and combat-context.test.ts; here is what
// needs Foundry's documents, dialogs, a Scene and a second client.
import { type Page } from "@playwright/test";
import { fixDice } from "./support/attack-fixture.js";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openTab } from "./support/item-sheet.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { openPlayerClient } from "./support/second-client.js";
import { reloadGmPage } from "./support/session.js";

const THROW = "throwKnife000001";
const STAB = "stabKnife0000001";
const LOB = "lobGrenade000001";

// Each test activates a Scene of its own: one after the other, though none
// needs the one before.
test.describe.configure({ mode: "default" });

type Ids = { actorId: string; knives: string; grenades: string; sword: string; sceneId: string };

// A PC with WFM 60, no Weapons yet, and world definitions: a stack of
// `knives` and one of `grenades`. Two bystanders stand 10 m east.
async function setup(page: Page, lane: number, quantities: { knives: number; grenades: number }): Promise<Ids> {
  const { actorId } = await resetFixtures(page, lane);
  const world = await page.evaluate(async ({ actorId, quantities, ids, systemId, lane }) => {
    const mine = (d: { getFlag(scope: string, key: string): unknown }) => d.getFlag(systemId, "e2eLane") === lane;
    for (const s of game.scenes.filter(mine)) await s.delete();
    for (const i of game.items.filter(mine)) await i.delete();
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, id === "wfm" ? 60 : 40]));
    await actor.createEmbeddedDocuments("Item", [{
      name: "Human",
      type: "race",
      system: {
        active: true,
        baseCharacteristics: lineup,
        baseSize: "normal",
        bodyLocations: {
          torso: { type: "torso", label: "Torso", placement: "none", order: 0 },
          left: { type: "arm", label: "Left Arm", placement: "left", order: 0 },
          right: { type: "arm", label: "Right Arm", placement: "right", order: 0 },
        },
      },
    }]);
    const free = { value: 0, formula: "", perAttack: false };
    const attack = (id: string, name: string, type: string, extra: Record<string, unknown> = {}) => ({
      id, name, type, activation: { type: "half", cost: null },
      uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: free, actionCost: free },
      range: { type: "meters", value: "30" },
      attack: { held: "oneHanded", characteristic: "wfm", bonus: "", critical: { success: 1, failure: 100 } },
      damage: { dice: { count: "1", die: "d10" }, base: "4", pierce: "2", types: ["piercing"], specialDamageBonus: "" },
      ...extra,
    });
    const flags = { [systemId]: { e2eLane: lane } };
    const figures = (weight: number, price: number) => ({ weight: { actual: { base: weight }, felt: { base: weight } }, price: { base: price }, ammunition: { type: "none" }, wielding: "oneHanded" });
    const [knives, grenades, sword] = await Promise.all([
      Item.create({ name: "Throwing Knife", type: "weapon", flags, system: { ...figures(0.5, 20), classification: { category: "dagger", type: "knife" }, stacking: { type: "stack", quantity: quantities.knives }, actions: { items: { [ids.throw]: attack(ids.throw, "Throw", "thrownAttack"), [ids.stab]: attack(ids.stab, "Stab", "meleeAttack", { range: { type: "melee", reach: "0" } }) } } } }),
      Item.create({ name: "Grenade", type: "weapon", flags, system: { ...figures(0.4, 50), classification: { category: "grenade", type: "grenade" }, stacking: { type: "stack", quantity: quantities.grenades }, actions: { items: { [ids.lob]: attack(ids.lob, "Lob", "thrownAttack", { specialRules: { blast: { mode: "override", formula: "8" }, kill: { mode: "override", formula: "3" } } }) } } } }),
      // Made as before stacks: no `stacking` given. (One stored without it
      // is loaded in world-migration.spec.ts.)
      Item.create({ name: "Sword", type: "weapon", flags, system: { ...figures(2, 100), classification: { category: "sword", type: "sword" }, actions: { items: { [ids.throw]: attack(ids.throw, "Hurl", "thrownAttack") } } } }),
    ]);
    const tokens = { Near: [20, 10], Far: [21, 11] } as Record<string, [number, number]>;
    const scene = (await Scene.create({ name: "[E2E] Stacks", width: 4000, height: 3000, padding: 0, grid: { type: 1, size: 100, distance: 1, units: "m" }, flags }))!;
    const others = await Promise.all(Object.keys(tokens).map((name) => Actor.create({ name, type: "pc", flags: { [systemId]: { e2eFixture: "bystander", e2eLane: lane } } })));
    const at = ([x, y]: [number, number]) => ({ x: x * 100 - 50, y: y * 100 - 50, width: 1, height: 1 });
    await scene.createEmbeddedDocuments("Token", [
      { name: actor.name, actorId, ...at([10, 10]), disposition: 1, actorLink: true },
      ...others.map((other) => ({ name: other!.name, actorId: other!.id, ...at(tokens[other!.name!]!), disposition: -1 })),
    ]);
    // Viewed by this client alone, never activated: the world has one active
    // Scene, and another lane's would take its place mid-review.
    const scenes = game.scenes;
    Object.defineProperty(scenes, "viewed", { configurable: true, get: () => scenes.get(scene.id) ?? Reflect.get(Object.getPrototypeOf(scenes) as object, "viewed", scenes) });
    await game.settings.set("core", "messageMode", "public");
    return { knives: knives!.uuid, grenades: grenades!.uuid, sword: sword!.uuid, sceneId: scene.id };
  }, { actorId, quantities, ids: { throw: THROW, stab: STAB, lob: LOB }, systemId: SYSTEM_ID, lane });

  // Acquired as a player does, by dropping each on the sheet.
  const owned = await page.evaluate(async ({ actorId, uuids }) => {
    const actor = game.actors.get(actorId)!;
    for (const uuid of uuids) await actor.sheet._onDrop({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid }) } });
    const id = (name: string) => {
      const found = actor.items.filter((i) => i.name === name);
      if (found.length !== 1) throw new Error(`${name}: ${found.length} Items`);
      return found[0]!.id;
    };
    for (const name of ["Throwing Knife", "Grenade", "Sword"]) await actor.items.get(id(name))!.update({ "system.carried": true, "system.equipped": true });
    return { knives: id("Throwing Knife"), grenades: id("Grenade"), sword: id("Sword") };
  }, { actorId, uuids: [world.knives, world.grenades, world.sword] });
  return { actorId, ...owned, sceneId: world.sceneId };
}

const teardown = (page: Page, ids: Ids, lane: number) =>
  page.evaluate(async ({ ids, systemId, lane }) => {
    const holder = window as unknown as { originalUniform?: () => number };
    if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
    for (const app of [...foundry.applications.instances.values()]) if (/action-use/.test(app.element?.className ?? "")) await app.close();
    const all = (game.user?.getFlag(systemId, "pendingUses") ?? {}) as Record<string, { actorUuid: string } | null>;
    for (const [id, r] of Object.entries(all)) if (r?.actorUuid.endsWith(`Actor.${ids.actorId}`)) await game.user?.unsetFlag(systemId, `pendingUses.${id}`);
    for (const i of game.items.filter((i) => i.getFlag(systemId, "e2eLane") === lane)) await i.delete();
    await game.scenes.get(ids.sceneId)?.delete();
  }, { ids, systemId: SYSTEM_ID, lane });

type Weapon = { stacking: { type: string; quantity?: number }; carried: boolean; equipped: boolean };
const weapon = (page: Page, ids: Ids, item: string): Promise<Weapon> =>
  page.evaluate(({ actorId, item }) => {
    const { stacking, carried, equipped } = game.actors.get(actorId)!.items.get(item)!.toObject().system as unknown as Weapon;
    return { stacking, carried, equipped };
  }, { actorId: ids.actorId, item });
const quantity = async (page: Page, ids: Ids, item: string) => (await weapon(page, ids, item)).stacking.quantity;

const cardCount = (page: Page, actorId: string) =>
  page.evaluate(({ actorId, systemId }) => game.messages.contents.filter((m) => ((m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`)).length, { actorId, systemId: SYSTEM_ID });

// The entry point every control shares (Dos100Item.useAction).
const use = (page: Page, ids: Ids, item: string, action: string) =>
  page.evaluate(({ actorId, item, action }) => {
    void (game.actors.get(actorId)!.items.get(item) as unknown as { useAction(id: string): Promise<void> }).useAction(action);
  }, { actorId: ids.actorId, item, action });

const dialogOf = (page: Page) => page.locator(".dos100-action-use-window");
const warned = (page: Page, text: string) => page.locator("#notifications .notification.warning").filter({ hasText: text });

test("one Item of six knives: a throw spends one, hit or miss, a cancelled or melee use none; the last leaves it exhausted until one is recovered", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setup(page, fixtureLane, { knives: 6, grenades: 1 });
  try {
    const dialog = dialogOf(page);
    const roll = async (dice: [number, number][]) => {
      const before = await cardCount(page, ids.actorId);
      await fixDice(page, dice);
      await dialog.locator("[data-use-roll]").click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => cardCount(page, ids.actorId)).toBe(before + 1);
    };
    expect(await weapon(page, ids, ids.knives)).toEqual({ stacking: { type: "stack", quantity: 6 }, carried: true, equipped: true });

    // One Attack row on Combat, with what remains.
    const sheet = page.locator(`#${await openPcSheet(page, ids.actorId)}`);
    await sheet.locator('[role="tab"][data-group="primary"][data-tab="combat"]').click();
    const toggle = sheet.locator(`[data-action="toggleCombatExpanded"][data-expand-key="weapon:${ids.knives}"]`);
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    const row = sheet.locator(`tr[data-attack="${ids.knives}.${THROW}"]`);
    await expect(row).toHaveCount(1);
    const details = sheet.locator(`tr[data-attack-detail="${ids.knives}.${THROW}"]`);
    await expect(details).toContainText(/Remaining\s*6/);

    // A hit, then a miss: one each.
    await row.locator('[data-action="rollAttack"]').click();
    await expect(dialog).toContainText("Remaining 6 → 5");
    await roll([[100, 10], [10, 5]]);
    expect(await quantity(page, ids, ids.knives)).toBe(5);
    await expect(details).toContainText(/Remaining\s*5/);
    await use(page, ids, ids.knives, THROW);
    await expect(dialog).toHaveCount(1);
    await roll([[100, 95]]);
    expect(await weapon(page, ids, ids.knives)).toEqual({ stacking: { type: "stack", quantity: 4 }, carried: true, equipped: true });

    // Cancelled: nothing. Stabbed with: nothing.
    await use(page, ids, ids.knives, THROW);
    await dialog.locator("[data-action='cancelDialog']").click();
    await expect(dialog).toHaveCount(0);
    expect(await quantity(page, ids, ids.knives)).toBe(4);
    await use(page, ids, ids.knives, STAB);
    await expect(dialog).toHaveCount(1);
    await expect(dialog).not.toContainText("Remaining 4");
    await roll([[100, 10], [10, 5]]);
    expect(await quantity(page, ids, ids.knives)).toBe(4);

    // Submitted twice at once, a throw is still one throw.
    await use(page, ids, ids.knives, THROW);
    await expect(dialog).toHaveCount(1);
    const cardsBefore = await cardCount(page, ids.actorId);
    await fixDice(page, [[100, 10], [10, 5]]);
    await dialog.locator("[data-use-roll]").evaluate((button: HTMLElement) => { button.click(); button.click(); });
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => cardCount(page, ids.actorId)).toBe(cardsBefore + 1);
    expect(await quantity(page, ids, ids.knives)).toBe(3);

    // Changed from the Inventory while a throw is being set up, the dialog
    // follows; at nothing left it refuses to roll and says why.
    await use(page, ids, ids.knives, THROW);
    await expect(dialog).toContainText("Remaining 3 → 2");
    await page.evaluate(async ({ actorId, item }) => { await game.actors.get(actorId)!.items.get(item)!.update({ "system.stacking.quantity": 0 }); }, { actorId: ids.actorId, item: ids.knives });
    await expect(dialog).toContainText("no objects left");
    await expect(dialog.locator("[data-use-roll]")).toBeDisabled();
    await dialog.locator("[data-action='cancelDialog']").click();
    await expect(dialog).toHaveCount(0);
    await page.evaluate(async ({ actorId, item }) => { await game.actors.get(actorId)!.items.get(item)!.update({ "system.stacking.quantity": 1, "system.equipped": true }); }, { actorId: ids.actorId, item: ids.knives });

    // The last knife: exhausted, out of hand, and nothing more to use.
    await use(page, ids, ids.knives, THROW);
    await expect(dialog).toContainText("Remaining 1 → 0");
    await roll([[100, 95]]);
    expect(await weapon(page, ids, ids.knives)).toMatchObject({ stacking: { type: "stack", quantity: 0 }, equipped: false });
    for (const action of [THROW, STAB]) await use(page, ids, ids.knives, action);
    await expect(warned(page, "no objects left").first()).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(await quantity(page, ids, ids.knives)).toBe(0);

    // One recovered from the Inventory, equipped, and thrown again.
    await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
    const stock = sheet.getByRole("region", { name: "Weapons", exact: true }).locator(`[data-item-row="${ids.knives}"]`);
    await expect(stock.locator('[data-action="toggleItemEquipped"]')).toBeDisabled();
    await stock.locator('[data-action="adjustQuantity"][data-delta="1"]').click();
    await expect(stock.locator("[data-quantity] span")).toHaveText("1");
    expect((await weapon(page, ids, ids.knives)).equipped).toBe(false);
    await stock.locator('[data-action="toggleItemEquipped"]').click();
    await expect.poll(async () => (await weapon(page, ids, ids.knives)).equipped).toBe(true);
    await use(page, ids, ids.knives, THROW);
    await expect(dialog.locator("[data-use-roll]")).toBeEnabled();
    await dialog.locator("[data-action='cancelDialog']").click();
    await expect(dialog).toHaveCount(0);

    // An individual Weapon is thrown as before stacks: out of hand and no
    // longer carried, with no quantity.
    expect((await weapon(page, ids, ids.sword)).stacking).toEqual({ type: "individual" });
    await use(page, ids, ids.sword, THROW);
    await expect(dialog).toHaveCount(1);
    await roll([[100, 95]]);
    expect(await weapon(page, ids, ids.sword)).toEqual({ stacking: { type: "individual" }, carried: false, equipped: false });

    // Read again from the server.
    await reloadGmPage(page);
    expect(await quantity(page, ids, ids.knives)).toBe(1);
  } finally {
    await teardown(page, ids, fixtureLane);
  }
});

test("a grenade's area is reviewed, closed and finished, spending one whoever it caught; the last one's is found again on Combat", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setup(page, fixtureLane, { knives: 1, grenades: 3 });
  try {
    const dialog = dialogOf(page);
    // Thrown at both bystanders, and closed at the review of its landing.
    // Released, so spent, before that is confirmed.
    const lob = async (left: number) => {
      await use(page, ids, ids.grenades, LOB);
      await expect(dialog).toHaveCount(1);
      await dialog.locator("input[name='aimRange']").fill("10");
      await dialog.locator("input[name='aimRange']").press("Tab");
      await expect(dialog.locator("[data-use-area-count]")).toContainText("2");
      // A miss by one Degree: it lands a metre or so off, both still in reach.
      const tn = Number(await dialog.locator("[data-use-row='0'] [data-test-tooltip]").textContent());
      await fixDice(page, [[100, tn + 15], [10, 5], [10, 1], [10, 1], [10, 1]]);
      await dialog.locator("[data-use-roll]").click();
      await expect(dialog.locator("[data-use-landing='0']")).toContainText("Missed");
      await expect.poll(() => quantity(page, ids, ids.grenades)).toBe(left);
      await dialog.locator("form").press("Escape");
      await expect(dialog).toHaveCount(0);
    };
    await lob(2);
    await use(page, ids, ids.grenades, LOB);
    await expect(dialog.locator("[data-use-landing='0']")).toContainText("Missed");
    await dialog.locator("[data-use-roll]").click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => cardCount(page, ids.actorId)).toBe(1);
    expect(await quantity(page, ids, ids.grenades)).toBe(2);

    // The last one.
    await page.evaluate(async ({ actorId, item }) => { await game.actors.get(actorId)!.items.get(item)!.update({ "system.stacking.quantity": 1 }); }, { actorId: ids.actorId, item: ids.grenades });
    await lob(0);

    // Combat still offers to finish it, though nothing is left to equip.
    const sheet = page.locator(`#${await openPcSheet(page, ids.actorId)}`);
    await sheet.locator('[role="tab"][data-group="primary"][data-tab="combat"]').click();
    const unequipped = sheet.locator('[data-action="toggleCombatExpanded"][data-expand-key="unequipped"]');
    if ((await unequipped.getAttribute("aria-expanded")) !== "true") await unequipped.click();
    const spent = sheet.locator(`[data-unequipped-weapon="${ids.grenades}"]`);
    await spent.locator('[data-action="rollAttack"]').click();
    await expect(dialog.locator("[data-use-landing='0']")).toContainText("Missed");
    await dialog.locator("[data-use-roll]").click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => cardCount(page, ids.actorId)).toBe(2);
    const caught = await page.evaluate(({ actorId, systemId }) => game.messages.contents.flatMap((m) => {
      const card = (m.flags[systemId] as { actionCard?: { actorUuid: string; resolution: { areas: { recipients: unknown[] }[] } } } | undefined)?.actionCard;
      return card?.actorUuid.endsWith(`Actor.${actorId}`) ? [card.resolution.areas.reduce((sum, a) => sum + a.recipients.length, 0)] : [];
    }), { actorId: ids.actorId, systemId: SYSTEM_ID });
    expect(caught).toEqual([2, 2]);
    expect(await quantity(page, ids, ids.grenades)).toBe(0);
    // Finished: the row goes back to why it can't be equipped.
    await expect(spent.locator('[data-action="rollAttack"]')).toHaveCount(0);
    await expect(spent.locator('[data-action="equipWeapon"]')).toBeDisabled();
  } finally {
    await teardown(page, ids, fixtureLane);
  }
});

test("a Weapon's sheet converts it, refusing what would discard objects or a Magazine, and a stack in a Container weighs and costs what it holds", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setup(page, fixtureLane, { knives: 6, grenades: 1 });
  try {
    const open = async (item: string) => {
      const id = await page.evaluate(async ({ actorId, item }) => {
        const sheet = game.actors.get(actorId)!.items.get(item)!.sheet;
        await sheet.render(true);
        return sheet.id;
      }, { actorId: ids.actorId, item });
      const sheet = page.locator(`#${id}`);
      await openTab(sheet, "details");
      return sheet;
    };
    const update = (item: string, data: Record<string, unknown>) =>
      page.evaluate(async ({ actorId, item, data }) => {
        const updated = await game.actors.get(actorId)!.items.get(item)!.update(data);
        return !!updated;
      }, { actorId: ids.actorId, item, data });

    // Six never collapse into one; a stack takes no ammunition.
    let sheet = await open(ids.knives);
    const toggle = () => sheet.locator("button[data-gear-stacking]");
    await expect(toggle()).toHaveText("Stackable");
    await expect(sheet.locator("input[data-quantity]")).toHaveValue("6");
    await expect(sheet.locator("select[data-ammunition-type]")).toBeDisabled();
    await toggle().click();
    await expect(warned(page, "more than one object")).toBeVisible();
    // The same rule holds for a write that never saw the sheet.
    await update(ids.knives, { "system.ammunition": { type: "detachable", families: [], caliber: "", magazineId: null } });
    expect(await weapon(page, ids, ids.knives)).toMatchObject({ stacking: { type: "stack", quantity: 6 } });
    expect(await page.evaluate(({ actorId, item }) => (game.actors.get(actorId)!.items.get(item)!.system["ammunition"] as { type: string }).type, { actorId: ids.actorId, item: ids.knives })).toBe("none");
    await page.evaluate(async ({ actorId, item }) => { await game.actors.get(actorId)!.items.get(item)!.sheet.close(); }, { actorId: ids.actorId, item: ids.knives });

    // An individual Weapon with a Magazine can't stack; without one it
    // becomes a stack of one, and back.
    await update(ids.sword, { "system.ammunition": { type: "detachable", families: [], caliber: "9mm", magazineId: null } });
    sheet = await open(ids.sword);
    await toggle().click();
    await expect(warned(page, "Sword")).toBeVisible();
    expect((await weapon(page, ids, ids.sword)).stacking).toEqual({ type: "individual" });
    await sheet.locator("select[data-ammunition-type]").selectOption("none");
    await expect(toggle()).toHaveAttribute("data-tooltip", /stack/i);
    await toggle().click();
    await expect.poll(async () => (await weapon(page, ids, ids.sword)).stacking).toEqual({ type: "stack", quantity: 1 });
    await toggle().click();
    await expect.poll(async () => (await weapon(page, ids, ids.sword)).stacking).toEqual({ type: "individual" });
    await page.evaluate(async ({ actorId, item }) => { await game.actors.get(actorId)!.items.get(item)!.sheet.close(); }, { actorId: ids.actorId, item: ids.sword });

    // Six at 0.5 kg and 20 each, in a Pouch in a Crate (1 kg and 10 each),
    // beside the Sword (2 kg, 100) and the Grenade (0.4 kg, 50); then five.
    const crate = await page.evaluate(async ({ actorId, knives }) => {
      const actor = game.actors.get(actorId)!;
      const container = (name: string, containerId: string | null) => ({ name, type: "container", system: { carried: true, containerId, weight: { actual: { base: 1 }, felt: { base: 1 } }, price: { base: 10 } } });
      const [crate] = await actor.createEmbeddedDocuments("Item", [container("Crate", null)]);
      const [pouch] = await actor.createEmbeddedDocuments("Item", [container("Pouch", crate!.id)]);
      if (!(await game.dos100.containers.moveToContainer(actor.items.get(knives)!, pouch!.id))) throw new Error("Not stored");
      return crate!.id;
    }, { actorId: ids.actorId, knives: ids.knives });
    const figures = () => page.evaluate((actorId) => {
      const system = game.actors.get(actorId)!.system as unknown as { encumbrance: { carried: number; felt: number }; finances: { carried: number } };
      return [system.encumbrance.carried, system.encumbrance.felt, system.finances.carried];
    }, ids.actorId);
    expect(await figures()).toEqual([7.4, 7.4, 290]);
    expect((await weapon(page, ids, ids.knives)).equipped).toBe(false);
    await update(ids.knives, { "system.stacking.quantity": 5 });
    expect(await figures()).toEqual([6.9, 6.9, 270]);
    const pack = await page.evaluate(async ({ actorId, item }) => {
      const sheet = game.actors.get(actorId)!.items.get(item)!.sheet;
      await sheet.render(true);
      return sheet.id;
    }, { actorId: ids.actorId, item: crate });
    await openTab(page.locator(`#${pack}`), "contents");
    await expect(page.locator(`#${pack} [data-loaded-weight]`)).toHaveText("4.5 kgs");
    await expect(page.locator(`#${pack} [data-loaded-price]`)).toContainText("120");
  } finally {
    await teardown(page, ids, fixtureLane);
  }
});

test("two clients throwing the last knife: one has it, the other's use is held as a conflict and takes nothing", async ({ foundryPage: gm, fixtureLane, browser }) => {
  test.setTimeout(120_000);
  const ids = await setup(gm, fixtureLane, { knives: 1, grenades: 1 });
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    await gm.evaluate(async ({ actorId, userId }) => { await game.actors.get(actorId)!.update({ ownership: { [userId]: 3 } }); }, { actorId: ids.actorId, userId: player.userId });
    await player.reload();
    // Each opens the dialog with one left, and rolls while the other's dice
    // are still in the air: each die waits until both have thrown.
    for (const page of [gm, player.page]) {
      await use(page, ids, ids.knives, THROW);
      await expect(dialogOf(page)).toContainText("Remaining 1 → 0");
      await page.evaluate(() => {
        const holder = window as unknown as { __thrown?: boolean; __land?: () => void; __evaluate?: unknown };
        const landing = new Promise<void>((resolve) => (holder.__land = resolve));
        const roll = (globalThis as unknown as { Roll: { prototype: { evaluate: (...args: unknown[]) => Promise<unknown> } } }).Roll.prototype;
        const evaluate = roll.evaluate;
        holder.__evaluate = evaluate;
        roll.evaluate = async function (this: unknown, ...args: unknown[]) {
          holder.__thrown = true;
          await landing;
          return evaluate.apply(this, args);
        };
      });
      await dialogOf(page).locator("[data-use-roll]").click();
    }
    for (const page of [gm, player.page]) await page.waitForFunction(() => (window as unknown as { __thrown?: boolean }).__thrown === true);
    for (const page of [gm, player.page]) await page.evaluate(() => (window as unknown as { __land: () => void }).__land());

    const held = (page: Page) => dialogOf(page).locator("[data-spend-by-hand]").count();
    await expect.poll(async () => (await held(gm)) + (await held(player.page)), { timeout: 15_000 }).toBe(1);
    for (const page of [gm, player.page]) await expect.poll(() => quantity(page, ids, ids.knives)).toBe(0);
    // Only the one that had it is published.
    await expect.poll(() => cardCount(gm, ids.actorId)).toBe(1);
  } finally {
    for (const page of [gm, player.page]) {
      await page.evaluate(() => {
        const { __evaluate: evaluate } = window as unknown as { __evaluate?: unknown };
        if (evaluate) (globalThis as unknown as { Roll: { prototype: { evaluate: unknown } } }).Roll.prototype.evaluate = evaluate;
      }).catch(() => {});
    }
    await teardown(player.page, { ...ids, sceneId: "" }, -1);
    await player.close();
    await teardown(gm, ids, fixtureLane);
  }
});
