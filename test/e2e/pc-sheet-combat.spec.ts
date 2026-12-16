import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openItemSheet } from "./support/item-sheet.js";
import { openPcSheet } from "./support/pc-sheet.js";

// The Combat tab in a live world: Magazine operations and equipping write
// through the inventory executor and keep a Weapon expanded across the
// re-render; the Movement Mode chosen here is the Dashboard's; Armor
// Fitting writes and clears explicit assignments, and writes nothing once
// the anatomy changed under it; Weapon and Faction Training are purchased
// by hand and by Stamp. Figures and markup are the unit and browser tiers'.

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

test("Magazines swap, eject and load from an expanded Weapon that stays expanded; equipping, Movement Mode and Armor Fitting write through", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async ({ actorId, physical, body, stub }) => {
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, 40]));
    const rifle = (name: string, equipped: boolean, actions: Record<string, unknown> = {}) => ({ name, type: "weapon", system: { ...physical, equipped, ammunition: { type: "detachable", families: ["stanag"], caliber: "9mm", magazineId: null }, actions: { items: actions } } });
    const burst = {
      id: "burst00000000000", name: "Burst", type: "rangedAttack", ...stub,
      range: { type: "weapon" },
      attack: { name: "", held: "default", characteristic: "wfr", bonus: "", critical: { success: 5, failure: 98 } },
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
    const plan = api.planners.planRefill(api.view(actor), id("Box A"), [{ snapshot: api.snapshot(actor.items.get(id("Rounds"))), quantity: 1 }]);
    if (!plan.ok) throw new Error(JSON.stringify(plan));
    await api.submit(actor, plan.value, "[E2E] setup");
    await actor.items.get(id("Rifle"))!.update({ "system.ammunition.magazineId": id("Box A") });
    // An assignment made for the other anatomy, which no save here touches.
    await actor.update({ [`system.armorAssignments.${id("Elite")}.${id("Plate")}.chest`]: "head" });
    return { human: id("Human"), elite: id("Elite"), rifle: id("Rifle"), boxA: id("Box A"), boxB: id("Box B"), plate: id("Plate"), burst: burst.id };
  }, { actorId, physical, body: BODY, stub: ACTION_STUB });

  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "combat");
  const tab = combatTab(sheet);

  // ── Magazines: Swap In, Eject, Load; the Weapon stays expanded ──────
  await tab.locator(`[data-weapon="${ids.rifle}"] [data-action="toggleCombatExpanded"]`).click();
  const detail = tab.locator(`[data-weapon-detail="${ids.rifle}"]`);
  const contents = () => detail.locator(`[data-magazine="${ids.boxA}"] td`).nth(2);
  await expect(contents()).toHaveText("FMJ ×10");
  await detail.locator(`[data-magazine="${ids.boxB}"] button`).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxB);
  await expect(detail.locator(`[data-magazine="${ids.boxB}"] button`)).toHaveText("Eject");
  await expect(detail.locator(`[data-magazine="${ids.boxA}"] button`)).toHaveText("Swap In");
  await detail.locator(`[data-magazine="${ids.boxB}"] button`).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBeNull();
  await expect(detail.locator(`[data-magazine="${ids.boxA}"] button`)).toHaveText("Load");
  await detail.locator(`[data-magazine="${ids.boxA}"] button`).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxA);
  await expect(contents()).toHaveText("FMJ ×10");

  // ── A stale control: Box B goes in elsewhere (no re-render here), so
  // the Eject still shown for Box A is refused, not applied to Box B. ──
  await page.evaluate(async ({ actorId, rifle, boxB }) => {
    await game.actors.get(actorId)!.items.get(rifle)!.update({ "system.ammunition.magazineId": boxB }, { render: false });
  }, { actorId, rifle: ids.rifle, boxB: ids.boxB });
  await expect(detail.locator(`[data-magazine="${ids.boxA}"] button`)).toHaveText("Eject");
  await detail.locator(`[data-magazine="${ids.boxA}"] button`).click();
  await expect(page.locator("#notifications")).toContainText("The inventory changed before this could be applied.");
  // Re-rendered to what is now installed; nothing was ejected.
  await expect(detail.locator(`[data-magazine="${ids.boxB}"] button`)).toHaveText("Eject");
  expect((await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxB);
  await detail.locator(`[data-magazine="${ids.boxA}"] button`).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxA);

  // ── Renaming the Attack with its editor open: each commit reaches the
  // stored Action, the prepared Attack and the Combat row without closing
  // the editor, which keeps the user's focus; the Weapon stays expanded
  // and Combat keeps its scroll. A blank override falls back to the
  // Action's name, which then follows the Action. ──
  const attackName = tab.locator(`[data-attack="${ids.rifle}.${ids.burst}"] th`);
  await expect(attackName).toHaveText("Burst");
  const weaponSheet = page.locator(`#${await openItemSheet(page, actorId, ids.rifle)}`);
  await weaponSheet.locator('[role="tab"][data-group="primary"][data-tab="details"]').click();
  await weaponSheet.locator(`button[data-action="editAction"][data-identifier="${ids.burst}"]`).click();
  const editor = page.locator(".action-sheet");
  await editor.locator('[role="tab"][data-group="primary"][data-tab="action"]').click();
  await page.evaluate((actorId) => game.actors.get(actorId)!.sheet.setPosition({ width: 800, height: 480 }), actorId);
  const content = sheet.locator(".primary-tab-content");
  await content.evaluate((el) => el.scrollTo(0, 120));
  const scrolled = await content.evaluate((el) => el.scrollTop);
  expect(scrolled).toBeGreaterThan(0);
  const names = () => page.evaluate(({ actorId, rifle, burst }) => {
    const actor = game.actors.get(actorId)!;
    const action = (actor.items.get(rifle)!.system as unknown as { actions: { items: Record<string, { name: string; attack?: { name: string } }> } }).actions.items[burst]!;
    const prepared = (actor as unknown as { derivation: { attacks: { itemId: string; actionId: string; name: string }[] } }).derivation.attacks.find((a) => a.itemId === rifle && a.actionId === burst)!;
    return { action: action.name, attack: action.attack?.name ?? "", prepared: prepared.name };
  }, { actorId, rifle: ids.rifle, burst: ids.burst });
  const commit = async (field: string, value: string) => {
    await editor.locator(`input[name="${field}"]`).fill(value);
    await editor.locator(`input[name="${field}"]`).press("Tab");
  };
  await commit("attack.name", "Volley");
  await expect.poll(names).toEqual({ action: "Burst", attack: "Volley", prepared: "Volley" });
  await expect(attackName).toHaveText("Volley");
  await expect(editor).toBeVisible();
  // Tab moved focus within the editor; no re-render took it away.
  await expect(editor.locator(":focus")).toHaveCount(1);
  await expect(detail).toBeVisible();
  expect(await content.evaluate((el) => el.scrollTop)).toBeCloseTo(scrolled, 0);
  await commit("attack.name", "");
  await expect.poll(names).toEqual({ action: "Burst", attack: "", prepared: "Burst" });
  await expect(attackName).toHaveText("Burst");
  await commit("name", "Spray");
  await expect.poll(names).toEqual({ action: "Spray", attack: "", prepared: "Spray" });
  await expect(attackName).toHaveText("Spray");
  await expect(weaponSheet.locator(`[data-identifier="${ids.burst}"]`).first()).toBeVisible();
  await expect(detail).toBeVisible();
  await page.evaluate(async (rifle) => {
    for (const app of [...foundry.applications.instances.values()]) {
      if (app.element?.classList.contains("action-sheet") || (app as unknown as { document?: { id: string } }).document?.id === rifle) await app.close();
    }
  }, ids.rifle);
  await page.evaluate((actorId) => game.actors.get(actorId)!.sheet.setPosition({ width: 800, height: 800 }), actorId);

  // ── Equipping from the compact list ────────────────────────────────
  await tab.locator('[data-action="toggleCombatExpanded"][data-expand-key="unequipped"]').click();
  await tab.getByRole("button", { name: "Equip Carbine" }).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Carbine")).equipped).toBe(true);
  await expect(tab.locator("[data-weapon]", { hasText: "Carbine" })).toHaveCount(1);

  // ── Layout in the real sheet, at a short window, both Weapons
  // expanded: the header tables keep their height and spacing, the page
  // scrolls instead, and the last section's control is reachable. ──
  const carbine = await page.evaluate((actorId) => game.actors.get(actorId)!.items.getName("Carbine")!.id, actorId);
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
  await sheet.getByRole("combobox", { name: "Movement mode" }).selectOption("swim");
  await expect.poll(mode).toBe("swim");
  await openTab(sheet, "dashboard");
  await expect(sheet.getByRole("combobox", { name: "Movement mode" })).toHaveValue("swim");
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
