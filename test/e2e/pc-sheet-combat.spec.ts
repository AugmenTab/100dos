import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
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
  const ids = await page.evaluate(async ({ actorId, physical, body }) => {
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, 40]));
    const rifle = (name: string, equipped: boolean) => ({ name, type: "weapon", system: { ...physical, equipped, ammunition: { type: "detachable", families: ["stanag"], caliber: "9mm", magazineId: null } } });
    const box = (name: string) => ({ name, type: "magazine", system: { ...physical, family: "STANAG", caliber: "9mm", capacity: 10 } });
    await actor.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: body } },
      { name: "Elite", type: "race", system: { active: false, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: body } },
      rifle("Rifle", true),
      rifle("Carbine", false),
      box("Box A"),
      box("Box B"),
      { name: "Rounds", type: "ammunition", system: { ...physical, caliber: "9mm", abbreviation: "FMJ", quantity: 30, weight: { actual: { base: 0.01 }, felt: { base: 0.01 } }, price: { base: 1 } } },
      {
        name: "Plate",
        type: "armor",
        system: { equipped: true, protection: { chest: { location: body.torso, rating: { piercing: 8, slashing: 8, bludgeoning: 8 }, permutationHardpoints: 0 } } },
      },
    ]);
    const id = (name: string) => actor.items.getName(name)!.id;
    const api = game.dos100.inventory;
    const plan = api.planners.planRefill(api.view(actor), id("Box A"), [{ snapshot: api.snapshot(actor.items.get(id("Rounds"))), quantity: 1 }]);
    if (!plan.ok) throw new Error(JSON.stringify(plan));
    await api.submit(actor, plan.value, "[E2E] setup");
    await actor.items.get(id("Rifle"))!.update({ "system.ammunition.magazineId": id("Box A") });
    return { human: id("Human"), elite: id("Elite"), rifle: id("Rifle"), boxA: id("Box A"), boxB: id("Box B"), plate: id("Plate") };
  }, { actorId, physical, body: BODY });

  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "combat");
  const tab = combatTab(sheet);

  // ── Magazines: Swap In, Eject, Load; the Weapon stays expanded ──────
  await tab.locator(`[data-weapon="${ids.rifle}"] [data-action="toggleCombatExpanded"]`).click();
  const detail = tab.locator(`[data-weapon-detail="${ids.rifle}"]`);
  await expect(detail.locator("[data-loaded-sequence] li")).toHaveText(["FMJ ×10"]);
  await detail.locator(`[data-magazine="${ids.boxB}"] button`).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxB);
  await expect(detail.locator(`[data-magazine="${ids.boxB}"] button`)).toHaveText("Eject");
  await expect(detail.locator(`[data-magazine="${ids.boxA}"] button`)).toHaveText("Swap In");
  await detail.locator(`[data-magazine="${ids.boxB}"] button`).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBeNull();
  await expect(detail.locator(`[data-magazine="${ids.boxA}"] button`)).toHaveText("Load");
  await detail.locator(`[data-magazine="${ids.boxA}"] button`).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Rifle")).magazineId).toBe(ids.boxA);
  await expect(detail.locator("[data-loaded-sequence] li")).toHaveText(["FMJ ×10"]);

  // ── Equipping from the compact list ────────────────────────────────
  await tab.locator('[data-action="toggleCombatExpanded"][data-expand-key="unequipped"]').click();
  await tab.getByRole("button", { name: "Equip Carbine" }).click();
  await expect.poll(async () => (await weaponState(page, actorId, "Carbine")).equipped).toBe(true);
  await expect(tab.locator("[data-weapon]", { hasText: "Carbine" })).toHaveCount(1);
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

  // ── Armor Fitting: explicit, back to automatic, and stale ──────────
  const assignments = () => page.evaluate((actorId) => JSON.parse(JSON.stringify(game.actors.get(actorId)!.toObject().system["armorAssignments"])) as Record<string, unknown>, actorId);
  const fitting = page.locator(".application", { has: page.locator("[data-fitting-region]") });
  const region = fitting.locator(`select[data-fitting-region="${ids.plate}.chest"]`);
  await tab.getByRole("button", { name: "Armor Fitting" }).click();
  await expect(region).toHaveValue("");
  await expect(region.locator("option:checked")).toHaveText("Automatic (Torso)");
  await region.selectOption("head");
  await answer(fitting, "saveAndClose");
  await expect.poll(assignments).toEqual({ [ids.human]: { [ids.plate]: { chest: "head" } } });
  await expect(tab.locator('[data-dr-location="head"] [data-dr-track]').first()).toHaveText(/\d+/);

  await tab.getByRole("button", { name: "Armor Fitting" }).click();
  await expect(region).toHaveValue("head");
  await region.selectOption("");
  await answer(fitting, "saveAndClose");
  await expect.poll(assignments).toEqual({ [ids.human]: { [ids.plate]: {} } });

  // The Race changes while the dialog is open: Save writes nothing.
  await tab.getByRole("button", { name: "Armor Fitting" }).click();
  await region.selectOption("head");
  await page.evaluate(async ({ actorId, human, elite }) => {
    const actor = game.actors.get(actorId)!;
    await actor.items.get(human)!.update({ "system.active": false });
    await actor.items.get(elite)!.update({ "system.active": true });
  }, { actorId, human: ids.human, elite: ids.elite });
  await answer(fitting, "saveAndClose");
  await expect(page.locator("#notifications")).toContainText("The anatomy changed while Armor Fitting was open; nothing was saved.");
  expect(await assignments()).toEqual({ [ids.human]: { [ids.plate]: {} } });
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

  // Weapon Training: the chosen group's standard cost fills in, editable.
  await tab.getByRole("button", { name: "Purchase Weapon Training" }).click();
  await dialog.locator('select[name="choice"]').selectOption("melee");
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("150");
  await dialog.locator('input[name="amount"]').fill("120");
  await answer(dialog, "confirm");
  await expect.poll(async () => (await trainings()).weapon).toEqual({ melee: { xpCost: 120 } });
  await expect(tab.locator("[data-combat-weapon-training] li")).toHaveText(["Melee"]);

  // Faction Training by hand, then refunded.
  await tab.getByRole("button", { name: "Purchase Faction Training" }).click();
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
  // Purchase, purchase, refund, Stamp.
  expect((await trainings()).ledger).toBe(4);
});
