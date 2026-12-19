import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { e2ePlayerUserLabel } from "./support/e2e-users.js";
import { openItemSheet } from "./support/item-sheet.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { raw } from "./support/raw-socket.js";
import { collectPageErrors, openPlayerClient } from "./support/second-client.js";

// The Combat tab in a live world: Magazine operations and equipping write
// through the inventory executor and keep a Weapon expanded across the
// re-render; the Movement Mode chosen here is the Dashboard's; Armor
// Fitting writes and clears explicit assignments, and writes nothing once
// the anatomy changed under it; Weapon and Faction Training are purchased
// by hand and by Stamp; an Attack is named by its Action, an older stored
// MA5C's included, from first load through a live rename. Figures and
// markup are the unit and browser tiers'.

const physical = { carried: true, equipped: false };
const SWIM = { half: { formula: "" }, full: { formula: "" }, charge: { formula: "" }, run: { formula: "" }, sprint: null };
const BODY = {
  head: { type: "head", label: "Head", placement: "none", order: 0 },
  torso: { type: "torso", label: "Torso", placement: "none", order: 0 },
};

// The fields every Action created through the sheet has (as in
// item-sheet-action.spec.ts).
const ACTION_STUB = {
  activation: { type: "full", cost: null },
  uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
};

type Stored = { magazineId: string | null; equipped: boolean };

async function weaponState(page: Page, actorId: string, name: string): Promise<Stored> {
  return page.evaluate(({ actorId, name }) => {
    const system = game.actors.get(actorId)!.items.getName(name)!.system as unknown as { ammunition: { magazineId: string | null }; equipped: boolean };
    return { magazineId: system.ammunition.magazineId, equipped: system.equipped };
  }, { actorId, name });
}

const combatTab = (sheet: Locator) => sheet.locator('[data-tab="combat"]').last();
const openTab = (sheet: Locator, tab: string) => sheet.locator(`[role="tab"][data-group="primary"][data-tab="${tab}"]`).click();

// Answers a dialog and waits for it to close, so the next one opened is
// the only one.
async function answer(dialog: Locator, action: string): Promise<void> {
  await dialog.locator(`[data-action="${action}"]`).click();
  await expect(dialog).toHaveCount(0);
}

test("Magazines install, swap and eject, and each one's contents are managed from its own row; equipping, Movement Mode and Armor Fitting write through", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async ({ actorId, physical, body, stub }) => {
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, 40]));
    const rifle = (name: string, equipped: boolean, actions: Record<string, unknown> = {}) => ({ name, type: "weapon", system: { ...physical, equipped, ammunition: { type: "detachable", families: ["stanag"], caliber: "9mm", magazineId: null }, actions: { items: actions } } });
    const burst = {
      id: "burst00000000000", name: "Burst", type: "rangedAttack", ...stub,
      range: { type: "weapon" },
      attack: { held: "default", characteristic: "wfr", bonus: "", critical: { success: 5, failure: 98 } },
      damage: { dice: { count: "2", die: "d10" }, base: "8", pierce: "6", types: ["piercing"], specialDamageBonus: "" },
    };
    const box = (name: string) => ({ name, type: "magazine", system: { ...physical, family: "STANAG", caliber: "9mm", capacity: 10 } });
    await actor.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: body } },
      { name: "Elite", type: "race", system: { active: false, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: body } },
      rifle("Rifle", true, { [burst.id]: burst }),
      rifle("Carbine", false),
      box("Box A"),
      box("Box B"),
      box("Box C"),
      { name: "Shotgun", type: "weapon", system: { ...physical, equipped: true, ammunition: { type: "internal", magazineId: null, magazine: { name: "", caliber: "9mm", capacity: 4, storageType: "tube" } } } },
      { name: "Rounds", type: "ammunition", system: { ...physical, caliber: "9mm", abbreviation: "FMJ", quantity: 30, weight: { actual: { base: 0.01 }, felt: { base: 0.01 } }, price: { base: 1 } } },
      {
        name: "Plate",
        type: "armor",
        system: {
          equipped: true,
          protection: {
            chest: { location: body.torso, rating: { piercing: 8, slashing: 8, bludgeoning: 8 }, permutationHardpoints: 0 },
            helm: { location: body.head, rating: { piercing: 4, slashing: 4, bludgeoning: 4 }, permutationHardpoints: 0 },
          },
        },
      },
    ]);
    const id = (name: string) => actor.items.getName(name)!.id;
    const api = game.dos100.inventory;
    // Box A and Box C hold 10 rounds each; 10 stay loose.
    for (const name of ["Box A", "Box C"]) {
      const plan = api.planners.planRefill(api.view(actor), id(name), [{ snapshot: api.snapshot(actor.items.get(id("Rounds"))), quantity: 1 }]);
      if (!plan.ok) throw new Error(JSON.stringify(plan));
      await api.submit(actor, plan.value, "[E2E] setup");
    }
    await actor.items.get(id("Rifle"))!.update({ "system.ammunition.magazineId": id("Box A") });
    // An assignment made for the other anatomy, which no save here touches.
    await actor.update({ [`system.armorAssignments.${id("Elite")}.${id("Plate")}.chest`]: "head" });
    return {
      human: id("Human"), elite: id("Elite"), rifle: id("Rifle"), carbine: id("Carbine"), shotgun: id("Shotgun"),
      boxA: id("Box A"), boxB: id("Box B"), boxC: id("Box C"), plate: id("Plate"), burst: burst.id,
    };
  }, { actorId, physical, body: BODY, stub: ACTION_STUB });

  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "combat");
  const tab = combatTab(sheet);

  // ── Magazines: Swap, Eject, Install; the Weapon stays expanded ──────
  await tab.locator(`[data-weapon="${ids.rifle}"] [data-action="toggleCombatExpanded"]`).click();
  const detail = tab.locator(`[data-weapon-detail="${ids.rifle}"]`);
  const row = (id: string) => detail.locator(`[data-magazine="${id}"]`);
  const installation = (id: string) => row(id).locator('[data-action$="Magazine"]').first();
  const control = (id: string, action: string) => row(id).locator(`[data-action="${action}"]`);
  const contents = () => row(ids.boxA).locator("td").nth(2);
  await expect(contents()).toHaveText("FMJ ×10");
  await installation(ids.boxB).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxB);
  await expect(installation(ids.boxB)).toHaveText("Eject");
  await expect(installation(ids.boxA)).toHaveText("Swap");
  await installation(ids.boxB).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBeNull();
  await expect(installation(ids.boxA)).toHaveText("Install");
  await installation(ids.boxA).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxA);
  await expect(contents()).toHaveText("FMJ ×10");

  // ── A stale control: Box B goes in elsewhere (no re-render here), so
  // the Eject still shown for Box A is refused, not applied to Box B. ──
  await page.evaluate(async ({ actorId, rifle, boxB }) => {
    await game.actors.get(actorId)!.items.get(rifle)!.update({ "system.ammunition.magazineId": boxB }, { render: false });
  }, { actorId, rifle: ids.rifle, boxB: ids.boxB });
  await expect(installation(ids.boxA)).toHaveText("Eject");
  await installation(ids.boxA).click();
  await expect(page.locator("#notifications")).toContainText("The inventory changed before this could be applied.");
  // Re-rendered to what is now installed; nothing was ejected.
  await expect(installation(ids.boxB)).toHaveText("Eject");
  expect((await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxB);
  await installation(ids.boxA).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxA);

  // ── Contents belong to each Magazine. With Box A installed and Box B,
  // Box C spares, Box C is managed from its own row: only it changes,
  // the link and the other Magazines don't, and every round is
  // accounted for (Undo restores it). ──
  const stock = () => page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    const count = (name: string) => ((actor.items.getName(name)!.system as unknown as { storage: { sequence: { quantity: number }[] } }).storage.sequence ?? []).reduce((sum, run) => sum + run.quantity, 0);
    const loose = actor.items.filter((i) => i.type === "ammunition").reduce((sum, i) => sum + (i.system as unknown as { quantity: number }).quantity, 0);
    return { a: count("Box A"), b: count("Box B"), c: count("Box C"), loose, link: (actor.items.getName("Rifle")!.system as unknown as { ammunition: { magazineId: string | null } }).ammunition.magazineId };
  }, actorId);
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 10, loose: 10, link: ids.boxA });
  // The installed Magazine's rounds are refused, saying why.
  for (const action of ["topUpMagazine", "unloadMagazine"]) {
    await expect(control(ids.boxA, action)).toBeDisabled();
    await expect(control(ids.boxA, action)).toHaveAttribute("data-tooltip", "This Magazine is installed in Rifle. Eject it before changing its rounds.");
  }
  await control(ids.boxC, "unloadMagazine").click();
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 0, loose: 20, link: ids.boxA });
  await expect(detail).toBeVisible();
  await control(ids.boxC, "topUpMagazine").click();
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 10, loose: 10, link: ids.boxA });
  await page.evaluate((actorId) => game.dos100.inventory.undoLast(game.actors.get(actorId)!), actorId);
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 0, loose: 20, link: ids.boxA });

  // Box C's Workbench is Box C's, not the Weapon's installed Box A.
  await control(ids.boxC, "openWorkbench").click();
  const bench = page.locator(".ammunition-workbench");
  await expect(bench.locator(`[data-workbench-magazine="${ids.boxC}"]`)).toHaveCount(1);
  await expect(bench.locator(`[data-workbench-magazine="${ids.boxA}"]`)).toHaveCount(0);
  await page.evaluate(async () => {
    for (const app of [...foundry.applications.instances.values()]) if (app.element?.classList.contains("ammunition-workbench")) await app.close();
  });

  // The Rifle's link changes unseen (Box A for Box B): Box C's Top-Up
  // still acts on Box C alone, never retargeted.
  await page.evaluate(async ({ actorId, rifle, boxB }) => {
    await game.actors.get(actorId)!.items.get(rifle)!.update({ "system.ammunition.magazineId": boxB }, { render: false });
  }, { actorId, rifle: ids.rifle, boxB: ids.boxB });
  await control(ids.boxC, "topUpMagazine").click();
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 10, loose: 10, link: ids.boxB });
  await installation(ids.boxA).click();
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 10, loose: 10, link: ids.boxA });

  // Box C goes into the Carbine unseen: its still-shown Unload is
  // refused, nothing changes, and the row now says why.
  await page.evaluate(async ({ actorId, carbine, boxC }) => {
    await game.actors.get(actorId)!.items.get(carbine)!.update({ "system.ammunition.magazineId": boxC }, { render: false });
  }, { actorId, carbine: ids.carbine, boxC: ids.boxC });
  await expect(control(ids.boxC, "unloadMagazine")).toBeEnabled();
  await control(ids.boxC, "unloadMagazine").click();
  await expect(page.locator("#notifications")).toContainText("This Magazine is installed in Carbine. Eject it before changing its rounds.");
  await expect(control(ids.boxC, "unloadMagazine")).toBeDisabled();
  expect(await stock()).toEqual({ a: 10, b: 0, c: 10, loose: 10, link: ids.boxA });
  // Refused from the Magazine's own sheet and the shared planners too.
  const boxSheet = page.locator(`#${await openItemSheet(page, actorId, ids.boxC)}`);
  await boxSheet.locator('[role="tab"][data-group="primary"][data-tab="details"]').click();
  for (const action of ["topUpMagazine", "refillMagazine", "unloadMagazine"]) await expect(boxSheet.locator(`[data-action="${action}"]`)).toBeDisabled();
  await expect(boxSheet.locator("[data-contents-locked]")).toHaveText("This Magazine is installed in Carbine. Eject it before changing its rounds.");
  await page.evaluate(async (id) => {
    for (const app of [...foundry.applications.instances.values()]) if ((app as unknown as { document?: { id: string } }).document?.id === id) await app.close();
  }, ids.boxC);
  expect(await page.evaluate(({ actorId, boxC }) => {
    const api = game.dos100.inventory;
    const view = api.view(game.actors.get(actorId)!);
    return [api.planners.planTopUp(view, boxC), api.planners.planUnload(view, boxC)].map((r) => (r.ok ? "ok" : r.error?.reason));
  }, { actorId, boxC: ids.boxC })).toEqual(["contentsInstalled", "contentsInstalled"]);
  await page.evaluate(async ({ actorId, carbine }) => {
    await game.actors.get(actorId)!.items.get(carbine)!.update({ "system.ammunition.magazineId": null });
  }, { actorId, carbine: ids.carbine });

  // Nothing installed: every Magazine is a spare, its contents its own.
  await installation(ids.boxA).click();
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 10, loose: 10, link: null });
  await control(ids.boxA, "unloadMagazine").click();
  await expect.poll(stock).toEqual({ a: 0, b: 0, c: 10, loose: 20, link: null });
  await control(ids.boxA, "topUpMagazine").click();
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 10, loose: 10, link: null });
  await installation(ids.boxA).click();
  await expect.poll(stock).toEqual({ a: 10, b: 0, c: 10, loose: 10, link: ids.boxA });

  // Internal storage is the Weapon's: always manageable, under it.
  await tab.locator(`[data-weapon="${ids.shotgun}"] [data-action="toggleCombatExpanded"]`).click();
  const tube = tab.locator(`[data-weapon-detail="${ids.shotgun}"] [data-storage-controls]`);
  const fillTube = () => page.evaluate(({ actorId, shotgun }) => {
    const actor = game.actors.get(actorId)!;
    const id = (actor.items.get(shotgun)!.system as unknown as { ammunition: { magazineId: string } }).ammunition.magazineId;
    const api = game.dos100.inventory;
    return api.submit(actor, api.planners.planRefill(api.view(actor), id, [{ snapshot: api.snapshot(actor.items.getName("Rounds")), quantity: 1 }]).value, "[E2E] setup");
  }, { actorId, shotgun: ids.shotgun });
  expect((await fillTube()).ok).toBe(true);
  await expect.poll(async () => (await stock()).loose).toBe(6);
  await tube.locator('[data-action="unloadMagazine"]').click();
  await expect.poll(async () => (await stock()).loose).toBe(10);
  await tab.locator(`[data-weapon="${ids.shotgun}"] [data-action="toggleCombatExpanded"]`).click();
  // The Attack's row is named by its Action (the MA5C test below covers
  // naming in full).
  await expect(tab.locator(`[data-attack="${ids.rifle}.${ids.burst}"] th`)).toHaveText("Burst");

  // ── Equipping from the compact list ────────────────────────────────
  await tab.locator('[data-action="toggleCombatExpanded"][data-expand-key="unequipped"]').click();
  await tab.getByRole("button", { name: "Equip Carbine" }).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Carbine")).equipped).toBe(true);
  await expect(tab.locator("[data-weapon]", { hasText: "Carbine" })).toHaveCount(1);

  // ── Layout in the real sheet, at a short window, both Weapons
  // expanded: the header tables keep their height and spacing, the page
  // scrolls instead, and the last section's control is reachable. ──
  const carbine = await page.evaluate((actorId) => game.actors.get(actorId)!.items.getName("Carbine")!.id, actorId);
  const content = sheet.locator(".primary-tab-content");
  const headers = () => tab.evaluate((el) => {
    const box = (s: string) => el.querySelector(s)!.getBoundingClientRect();
    return { statistics: box("[data-combat-statistics]").height, movement: box("[data-movement]").height, gap: box("[data-movement]").top - box("[data-combat-statistics]").bottom };
  });
  await page.evaluate((actorId) => game.actors.get(actorId)!.sheet.setPosition({ width: 640, height: 480 }), actorId);
  const before = await headers();
  await tab.locator(`[data-weapon="${carbine}"] [data-action="toggleCombatExpanded"]`).click();
  await expect(tab.locator("[data-weapon-detail]")).toHaveCount(2);
  const after = await headers();
  expect(after.statistics).toBeCloseTo(before.statistics, 0);
  expect(after.movement).toBeCloseTo(before.movement, 0);
  expect(after.gap).toBeCloseTo(8, 0);
  expect(await content.evaluate((el) => [el.scrollHeight > el.clientHeight, el.scrollWidth - el.clientWidth])).toEqual([true, 0]);
  await content.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(sheet.locator("nav.primary-tabs")).toBeInViewport();
  const purchase = tab.getByRole("button", { name: "Purchase Faction Training" });
  await expect(purchase).toBeInViewport();
  expect(await purchase.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })).toBe(true);
  await page.evaluate((actorId) => game.actors.get(actorId)!.sheet.setPosition({ width: 800, height: 800 }), actorId);

  await tab.getByRole("button", { name: "Unequip Carbine" }).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Carbine")).equipped).toBe(false);

  // ── Movement Mode: chosen here, shown on the Dashboard ─────────────
  await page.evaluate(async ({ actorId, swim }) => game.actors.get(actorId)!.update({ "system.movement.swim": swim }), { actorId, swim: SWIM });
  const mode = () => page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system["movement"] as { mode: string }).mode, actorId);
  await sheet.getByRole("combobox", { name: "Movement Mode" }).selectOption("swim");
  await expect.poll(mode).toBe("swim");
  await openTab(sheet, "dashboard");
  await expect(sheet.getByRole("combobox", { name: "Movement Mode" })).toHaveValue("swim");
  await openTab(sheet, "combat");

  // ── Armor Fitting: both regions of one Armor in one save, a mixed
  // save, back to automatic together, and stale saves ────────────────
  const assignments = () => page.evaluate((actorId) => JSON.parse(JSON.stringify(game.actors.get(actorId)!.toObject().system["armorAssignments"])) as Record<string, unknown>, actorId);
  const elsewhere = { [ids.elite]: { [ids.plate]: { chest: "head" } } };
  const fitting = page.locator(".application", { has: page.locator("[data-fitting-region]") });
  const chest = fitting.locator(`select[data-fitting-region="${ids.plate}.chest"]`);
  const helm = fitting.locator(`select[data-fitting-region="${ids.plate}.helm"]`);
  const fit = async (choices: [Locator, string][]) => {
    await tab.getByRole("button", { name: "Armor Fitting" }).click();
    for (const [select, value] of choices) await select.selectOption(value);
    await answer(fitting, "saveAndClose");
  };
  await tab.getByRole("button", { name: "Armor Fitting" }).click();
  await expect(chest).toHaveValue("");
  await expect(chest.locator("option:checked")).toHaveText("Automatic (Torso)");
  await answer(fitting, "cancelDialog");

  await fit([[chest, "head"], [helm, "torso"]]);
  await expect.poll(assignments).toEqual({ ...elsewhere, [ids.human]: { [ids.plate]: { chest: "head", helm: "torso" } } });
  await expect(tab.locator('[data-dr-location="head"] [data-dr-track]').first()).toHaveText(/\d+/);

  // Mixed: one back to automatic, the other moved.
  await fit([[chest, ""], [helm, "head"]]);
  await expect.poll(assignments).toEqual({ ...elsewhere, [ids.human]: { [ids.plate]: { helm: "head" } } });

  await fit([[chest, "torso"]]);
  await expect.poll(assignments).toEqual({ ...elsewhere, [ids.human]: { [ids.plate]: { chest: "torso", helm: "head" } } });
  // Both back to automatic in one save: both cleared.
  await fit([[chest, ""], [helm, ""]]);
  await expect.poll(assignments).toEqual({ ...elsewhere, [ids.human]: { [ids.plate]: {} } });

  // Stale within the same anatomy: the region changes while the dialog
  // is open; Save writes nothing.
  await tab.getByRole("button", { name: "Armor Fitting" }).click();
  await chest.selectOption("head");
  await page.evaluate(async ({ actorId, human, plate }) => {
    await game.actors.get(actorId)!.update({ [`system.armorAssignments.${human}.${plate}.chest`]: "torso" });
  }, { actorId, human: ids.human, plate: ids.plate });
  await answer(fitting, "saveAndClose");
  await expect(page.locator("#notifications")).toContainText("The anatomy or Armor changed while Armor Fitting was open; nothing was saved.");
  expect(await assignments()).toEqual({ ...elsewhere, [ids.human]: { [ids.plate]: { chest: "torso" } } });

  // The Race changes while the dialog is open: Save writes nothing.
  await tab.getByRole("button", { name: "Armor Fitting" }).click();
  await helm.selectOption("torso");
  await page.evaluate(async ({ actorId, human, elite }) => {
    const actor = game.actors.get(actorId)!;
    await actor.items.get(human)!.update({ "system.active": false });
    await actor.items.get(elite)!.update({ "system.active": true });
  }, { actorId, human: ids.human, elite: ids.elite });
  await answer(fitting, "saveAndClose");
  expect(await assignments()).toEqual({ ...elsewhere, [ids.human]: { [ids.plate]: { chest: "torso" } } });
});

// An MA5C from an older build, stored exactly as that build wrote it: its
// Action "Fire Weapon" still carries the retired attack-level name
// "Attack". No magazine, so its Attack isn't ready.
const MA5C = "legacyMa5c000001";
const FIRE = "fireWeapon000001";
const legacyMa5c = {
  _id: MA5C,
  name: "MA5C",
  type: "weapon",
  system: {
    ...physical,
    equipped: true,
    ammunition: { type: "detachable", families: ["ma5"], caliber: "7.62x51mm", magazineId: null },
    actions: {
      items: {
        [FIRE]: {
          id: FIRE, name: "Fire Weapon", identifier: "fireWeapon", type: "rangedAttack", ...ACTION_STUB,
          range: { type: "weapon" },
          attack: { name: "Attack", held: "twoHanded", characteristic: "wfr", bonus: "5", critical: { success: 5, failure: 98 } },
          damage: { dice: { count: "2", die: "d10" }, base: "8", pierce: "6", types: ["piercing"], specialDamageBonus: "" },
        },
      },
    },
  },
};

test("an existing MA5C's Attack is named by its Action from first load, through a live rename, and a new Action has no second name", async ({ foundryPage: page, fixtureLane, browser }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const playerId = await page.evaluate(async ({ actorId, name }) => {
    const player = game.users.find((u) => u.name === name)!;
    await game.actors.get(actorId)!.update({ ownership: { default: 0, [player.id]: 3 } });
    return player.id;
  }, { actorId, name: e2ePlayerUserLabel(fixtureLane) });
  expect(playerId).toBeTruthy();
  // Written past every client, so no system code touches it on the way in.
  await raw(page, { type: "Item", action: "create", operation: { parentUuid: `Actor.${actorId}`, data: [legacyMa5c], keepId: true, modifiedTime: Date.now(), render: false, renderSheet: false } });
  type StoredItem = { _id: string; system: { actions: { items: Record<string, { name: string; attack: Record<string, unknown> }> } } };
  const storedItem = async () => {
    const [actor] = await raw(page, { type: "Actor", action: "get", operation: { query: { _id: actorId } } });
    return (actor!["items"] as StoredItem[]).find((i) => i._id === MA5C)!;
  };
  const storedAction = async () => (await storedItem()).system.actions.items[FIRE]!;
  expect(await storedAction()).toMatchObject({ name: "Fire Weapon", attack: { name: "Attack", held: "twoHanded", bonus: "5" } });
  // A raw request's response isn't applied to the requesting client, so
  // this one takes the Item as world load would (constructed from the
  // stored source) and can follow the player's later writes.
  await page.evaluate(({ actorId, source }) => {
    const actor = game.actors.get(actorId)!;
    const ItemClass = (globalThis as unknown as { CONFIG: { Item: { documentClass: new (data: object, context: object) => object } } }).CONFIG.Item.documentClass;
    (actor.items as unknown as { set(id: string, doc: unknown): void }).set(source._id, new ItemClass(source, { parent: actor }));
    (actor as unknown as { reset(): void }).reset();
  }, { actorId, source: await storedItem() });

  // A fresh client loads the world: the MA5C is constructed from what is
  // stored, as on any first open.
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const client = player.page;
    // This test deletes nothing of its own (collectPageErrors).
    const errors = collectPageErrors(client);
    const names = () => client.evaluate(({ actorId, item, action }) => {
      const actor = game.actors.get(actorId)!;
      const stored = (actor.items.get(item)!.system as unknown as { actions: { items: Record<string, { name: string; attack: Record<string, unknown> }> } }).actions.items[action]!;
      const prepared = (actor as unknown as { derivation: { attacks: { itemId: string; actionId: string; name: string }[] } }).derivation.attacks.find((a) => a.itemId === item && a.actionId === action);
      return { action: stored.name, nested: "name" in stored.attack, held: stored.attack["held"], bonus: stored.attack["bonus"], prepared: prepared?.name };
    }, { actorId, item: MA5C, action: FIRE });
    const loaded = { action: "Fire Weapon", nested: false, held: "twoHanded", bonus: "5", prepared: "Fire Weapon" };

    // The expanded MA5C on Combat: the generic column heading, and the
    // Action's name in the row beside its figures, unclipped, not ready.
    const showCombat = async () => {
      const sheet = client.locator(`#${await openPcSheet(client, actorId)}`);
      await openTab(sheet, "combat");
      const tab = combatTab(sheet);
      const toggle = tab.locator(`[data-action="toggleCombatExpanded"][data-expand-key="weapon:${MA5C}"]`);
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      const detail = tab.locator(`[data-weapon-detail="${MA5C}"]`);
      await expect(detail).toBeVisible();
      const row = detail.locator(`[data-attack="${MA5C}.${FIRE}"]`);
      await expect(detail.locator("[data-attack-table] thead th").first()).toHaveText("Attack");
      await expect(row.locator("th")).toHaveText("Fire Weapon");
      await expect(row).toHaveAttribute("data-not-ready", "");
      await expect(row.locator("th span.depleted")).toBeVisible();
      expect(await row.locator("th").evaluate((th) => th.scrollWidth <= th.clientWidth)).toBe(true);
      await expect(row.locator("[data-attack-test]")).not.toBeEmpty();
      return { sheet, tab, detail, row };
    };
    const closeAll = () => client.evaluate(async () => {
      for (const app of [...foundry.applications.instances.values()]) if (app.element?.classList.contains("sheet") || app.element?.classList.contains("action-sheet")) await app.close();
    });

    // First open, closed and reopened, then after a reload: no edit between.
    expect(await names()).toEqual(loaded);
    await showCombat();
    await closeAll();
    await showCombat();
    await closeAll();
    expect(errors).toEqual([]);
    await player.reload();
    expect(await names()).toEqual(loaded);
    const { sheet, tab, detail, row } = await showCombat();
    // Nothing was written: the world still holds the older shape.
    expect(await storedAction()).toMatchObject({ name: "Fire Weapon", attack: { name: "Attack" } });

    // ── Renaming the Action with Combat expanded and its editor open: the
    // stored Action, the prepared Attack and the row follow at once, the
    // editor stays open with focus, and Combat keeps its expansion and
    // scroll. Nothing else authored changes. ──
    await client.evaluate((actorId) => game.actors.get(actorId)!.sheet.setPosition({ width: 800, height: 420 }), actorId);
    const content = sheet.locator(".primary-tab-content");
    await content.evaluate((el) => el.scrollTo(0, 120));
    const scrolled = await content.evaluate((el) => el.scrollTop);
    expect(scrolled).toBeGreaterThan(0);
    const weaponSheet = client.locator(`#${await openItemSheet(client, actorId, MA5C)}`);
    await weaponSheet.locator('[role="tab"][data-group="primary"][data-tab="details"]').click();
    await weaponSheet.locator(`button[data-action="editAction"][data-identifier="${FIRE}"]`).click();
    const editor = client.locator(".action-sheet");
    await editor.locator('[role="tab"][data-group="primary"][data-tab="action"]').click();
    // One name: the Action's. The Attack section has none of its own.
    const name = editor.locator('.dos100-item-header input[name="name"]');
    await expect(name).toHaveValue("Fire Weapon");
    await expect(editor.locator('[name="attack.name"]')).toHaveCount(0);
    await name.fill("Full Auto");
    await name.press("Tab");
    await expect.poll(names).toEqual({ ...loaded, action: "Full Auto", prepared: "Full Auto" });
    await expect(row.locator("th")).toHaveText("Full Auto");
    await expect(client.locator(".action-sheet")).toBeVisible();
    await expect(editor.locator(":focus")).toHaveCount(1);
    await expect(detail).toBeVisible();
    await expect(tab.locator(`[data-action="toggleCombatExpanded"][data-expand-key="weapon:${MA5C}"]`)).toHaveAttribute("aria-expanded", "true");
    expect(await content.evaluate((el) => el.scrollTop)).toBeCloseTo(scrolled, 0);
    await expect(row.locator("[data-attack-test]")).not.toBeEmpty();

    // ── A new Action has no attack-level name, stored or shown ──
    await closeAll();
    const reopened = client.locator(`#${await openItemSheet(client, actorId, MA5C)}`);
    await reopened.locator('[role="tab"][data-group="primary"][data-tab="details"]').click();
    const edits = reopened.locator('button[data-action="editAction"]');
    await expect(edits).toHaveCount(1);
    await reopened.locator('thead button[data-action="addAction"]').click();
    await expect(edits).toHaveCount(2);
    const added = await client.evaluate(({ actorId, item, existing }) => {
      const actions = (game.actors.get(actorId)!.items.get(item)!.toObject().system as { actions: { items: Record<string, { attack?: Record<string, unknown> }> } }).actions.items;
      const [id, action] = Object.entries(actions).find(([key]) => key !== existing)!;
      return { id, attack: action.attack ?? null };
    }, { actorId, item: MA5C, existing: FIRE });
    expect(added.attack).not.toBeNull();
    expect(added.attack).not.toHaveProperty("name");
    await reopened.locator(`button[data-action="editAction"][data-identifier="${added.id}"]`).click();
    await editor.locator('[role="tab"][data-group="primary"][data-tab="action"]').click();
    await editor.locator('select[name="type"]').selectOption("meleeAttack");
    await expect(editor.locator(".dos100-attack-section")).toBeVisible();
    await expect(editor.locator('[name="attack.name"]')).toHaveCount(0);
    await expect(editor.locator('.dos100-attack-section [name$=".name"], .dos100-attack-section [name="name"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await player.close();
  }
});

test("Weapon and Faction Training are purchased and refunded from Combat, and a Faction Training Stamp acquires the same record", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const stampUuid = await page.evaluate(async (lane) => {
    const name = `[E2E ${lane}] Covenant Stamp`;
    for (const stale of game.items.filter((i) => i.name === name)) await stale.delete();
    const stamp = await Item.create({ name, type: "factionTraining", system: { xpCost: 75 } });
    return stamp!.uuid;
  }, fixtureLane);
  const trainings = () => page.evaluate((actorId) => {
    const system = game.actors.get(actorId)!.toObject().system as { weaponTrainings: Record<string, { xpCost: number }>; factionTrainings: Record<string, { name: string; xpCost: number }>; xp: { ledger: unknown[] } };
    return { weapon: system.weaponTrainings, faction: Object.values(system.factionTrainings), ledger: system.xp.ledger.length };
  }, actorId);

  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "combat");
  const tab = combatTab(sheet);
  const dialog = page.locator(".application.ability-acquisition-dialog");

  // Weapon Training: the chosen group's standard cost fills in, editable,
  // with no cost line or subject repeating the title.
  await tab.getByRole("button", { name: "Purchase Weapon Training" }).click();
  await expect(dialog.locator(".ability-acquisition-buttons button")).toHaveText(["Purchase", "Cancel"]);
  await dialog.locator('select[name="choice"]').selectOption("melee");
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("150");
  await expect(dialog).not.toContainText("Standard cost");
  await expect(dialog.locator(".window-content .eyebrow-label")).toHaveCount(0);
  await dialog.locator('input[name="amount"]').fill("120");
  await answer(dialog, "confirm");
  await expect.poll(async () => (await trainings()).weapon).toEqual({ melee: { xpCost: 120 } });
  await expect(tab.locator("[data-combat-weapon-training] li")).toHaveText(["Melee"]);
  // Refunded from its pill's control, what was paid.
  await tab.getByRole("button", { name: "Refund Melee" }).click();
  await answer(dialog, "confirm");
  await expect.poll(async () => (await trainings()).weapon).toEqual({});
  await expect(tab.locator("[data-combat-weapon-training] li")).toHaveCount(0);

  // Faction Training by hand, then refunded.
  await tab.getByRole("button", { name: "Purchase Faction Training" }).click();
  // No standard price to state.
  await expect(dialog).not.toContainText("Standard cost");
  await expect(dialog.locator(".ability-acquisition-buttons button")).toHaveText(["Purchase", "Cancel"]);
  await dialog.locator('input[name="name"]').fill("Covenant");
  await dialog.locator('input[name="amount"]').fill("50");
  await answer(dialog, "confirm");
  await expect.poll(async () => (await trainings()).faction).toEqual([{ name: "Covenant", xpCost: 50 }]);
  await tab.getByRole("button", { name: "Refund Covenant" }).click();
  await answer(dialog, "confirm");
  await expect.poll(async () => (await trainings()).faction).toEqual([]);

  // A Stamp: its name and cost as the default; no Item is embedded.
  await page.evaluate(async ({ actorId, uuid }) => {
    void game.actors.get(actorId)!.sheet._onDrop({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid }) } });
  }, { actorId, uuid: stampUuid });
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("75");
  await answer(dialog, "confirm");
  await expect.poll(async () => (await trainings()).faction.map((t) => t.xpCost)).toEqual([75]);
  expect(await page.evaluate((actorId) => game.actors.get(actorId)!.items.filter((i) => i.type === "factionTraining").length, actorId)).toBe(0);
  // Purchase, refund, purchase, refund, Stamp.
  expect((await trainings()).ledger).toBe(5);
});
