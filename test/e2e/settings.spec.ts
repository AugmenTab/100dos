// The Settings tab in a live world: statistic formula overrides written
// through the sheet and prepared, the Validate Actor dialog (read-only,
// opening the originating Item), the Movement dialog's writes and mode
// correction, and the Prototype Token (Foundry's header control, the
// sheet having no duplicate) with its vision override.
// Rendering is browser-tier (pc-sheet-settings.spec.ts); token vision
// precedence is senses.spec.ts.
import { expect, type Page } from "@playwright/test";
import { test } from "./support/diagnostics.js";
import { SYSTEM_ID } from "./support/constants.js";
import { openPcSheet, openPrototypeTokenFromHeader } from "./support/pc-sheet.js";
import { openTab } from "./support/item-sheet.js";

const LINEUP = { str: 30, tou: 30, agi: 30, wfr: 30, wfm: 30, int: 40, per: 30, crg: 30, cha: 30, ldr: 30 };

type Prepared = {
  wounds: { value: number; max: number | null; contributions: { label: string; value: number }[] };
  luck: { max: number | null };
  movement: {
    mode: string;
    base: { jump: { formula: string; value: number | null }; leap: { formula: string } };
    fly: { half: { formula: string; value: number | null }; full: { formula: string } } | null;
  };
};

// The prepared fields, copied out of the data model (whose own JSON is its source).
const prepared = (page: Page, actorId: string) =>
  page.evaluate((actorId) => {
    const system = game.actors.get(actorId)!.system as Record<string, unknown>;
    return JSON.parse(JSON.stringify({ wounds: system.wounds, luck: system.luck, movement: system.movement })) as Prepared;
  }, actorId);
const stored = (page: Page, actorId: string) => page.evaluate((actorId) => JSON.stringify(game.actors.get(actorId)!.toObject()), actorId);

test("Settings: formula overrides, validation, movement configuration and the Prototype Token", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId, traitId } = await page.evaluate(
    async ({ systemId, lane, lineup }) => {
      for (const actor of game.actors.filter((a) => a.getFlag(systemId, "e2eLane") === lane && Boolean(a.getFlag(systemId, "e2eFixture")))) await actor.delete();
      const actor = await Actor.create({ name: "[E2E] PC", type: "pc", system: { wounds: { value: 12, upgrades: 1 } }, flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } });
      const body = { bodyLocations: { torso: { type: "torso", label: "Torso", placement: "none", order: 0 } }, baseSize: "normal" };
      const source = { id: "x", name: "[E2E] Plating" };
      await actor!.createEmbeddedDocuments("Item", [
        { name: "[E2E] Spartan", type: "race", system: { active: true, baseCharacteristics: lineup, ...body } },
        { name: "[E2E] Plating", type: "trait", system: { active: true, changes: { computed: [{ id: "c1", enabled: true, source, target: "wounds", mode: "add", formula: "5" }], conditional: [] } } },
      ]);
      // By name: created Items don't come back in the order given.
      return { actorId: actor!.id, traitId: actor!.items.getName("[E2E] Plating")!.id };
    },
    { systemId: SYSTEM_ID, lane: fixtureLane, lineup: LINEUP },
  );
  // TOU mod 3: 40 + 6, +10 upgrade, +5 Plating.
  expect((await prepared(page, actorId)).wounds.max).toBe(61);

  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "settings");
  const panel = sheet.locator('[data-tab="settings"]');

  // A custom Wounds baseline on INT keeps the upgrade and the Change; current Wounds stays as it was.
  const wounds = panel.getByRole("textbox", { name: "Baseline formula override for Wounds" });
  await wounds.fill("40 + 2 * @int.mod");
  await wounds.press("Tab");
  await expect.poll(async () => (await prepared(page, actorId)).wounds.max).toBe(63);
  const w = (await prepared(page, actorId)).wounds;
  expect(w.value).toBe(12);
  expect(w.contributions.map((c) => [c.label, c.value])).toEqual([["Custom Baseline", 48], ["Wound upgrades", 10], ["[E2E] Plating", 5]]);

  // A formula that can't be calculated: Luck is unavailable, never the default, and flagged.
  const luck = panel.getByRole("textbox", { name: "Baseline formula override for Luck" });
  await luck.fill("@int.mod +");
  await luck.press("Tab");
  await expect.poll(async () => (await prepared(page, actorId)).luck.max).toBeNull();
  await expect(panel.locator('[data-formula-row="luck"] [data-formula-problem]')).toBeVisible();

  // Validate Actor lists it, opens an originating Item, and writes nothing.
  await page.evaluate(({ actorId, traitId }) => game.actors.get(actorId)!.items.get(traitId)!.update({ "system.changes.computed": [{ id: "c1", enabled: true, source: { id: "x", name: "[E2E] Plating" }, target: "wounds", mode: "add", formula: "@nope" }] }), { actorId, traitId });
  const before = await stored(page, actorId);
  await panel.getByRole("button", { name: "Validate Actor" }).click();
  const validation = page.locator("[data-actor-validation]");
  const changes = validation.locator('[data-validation-category="changes"]');
  await expect(changes.locator("[data-validation-entry]")).toHaveCount(2);
  await expect(changes).toContainText("The custom Luck formula can't be calculated");
  await changes.getByRole("button", { name: "Open [E2E] Plating" }).click();
  await expect.poll(() => page.evaluate(({ actorId, traitId }) => game.actors.get(actorId)!.items.get(traitId)!.sheet.rendered, { actorId, traitId })).toBe(true);
  expect(await stored(page, actorId)).toBe(before);
  await page.evaluate(({ actorId, traitId }) => game.actors.get(actorId)!.items.get(traitId)!.sheet.close(), { actorId, traitId });
  // Fixed elsewhere, the open dialog follows: clearing the override restores the default.
  await luck.fill("");
  await luck.press("Tab");
  await expect.poll(async () => (await prepared(page, actorId)).luck.max).toBe(6);
  await expect(changes.locator("[data-validation-entry]")).toHaveCount(1);
  await validation.getByRole("button", { name: "Close" }).click();
  await expect(validation).toHaveCount(0);

  // Movement: a Land traversal formula, and its restoration.
  await panel.getByRole("button", { name: "Edit Land movement" }).click();
  let dialog = page.locator('[data-movement-config="land"]');
  await dialog.getByRole("textbox", { name: "Formula for Jump" }).fill("3");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await prepared(page, actorId)).movement.base.jump).toEqual(expect.objectContaining({ formula: "3", value: 3 }));
  await panel.getByRole("button", { name: "Edit Land movement" }).click();
  dialog = page.locator('[data-movement-config="land"]');
  await dialog.getByRole("textbox", { name: "Formula for Jump" }).fill("");
  await dialog.getByRole("button", { name: "Save" }).click();
  // STR mod 3 ÷ 4.
  await expect.poll(async () => (await prepared(page, actorId)).movement.base.jump.value).toBe(0.75);

  // Flight authored, chosen as the current mode, then removed: back to Land in the same write.
  await panel.getByRole("button", { name: "Edit Fly movement" }).click();
  dialog = page.locator('[data-movement-config="fly"]');
  await dialog.getByRole("checkbox", { name: "Available" }).check();
  await dialog.getByRole("textbox", { name: "Formula for Half" }).fill("5");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await prepared(page, actorId)).movement.fly?.half).toEqual(expect.objectContaining({ formula: "5", value: 5 }));
  await expect(panel.locator('[data-movement-row="fly"] td').first()).toHaveText("Available");
  // With Flight available, both tabs offer the selector, and a choice on
  // either one moves the other (Phase 18-R.2 verification).
  await openTab(sheet, "dashboard");
  const dashboardMode = sheet.locator('[data-tab="dashboard"] select[data-movement-mode]');
  await expect(dashboardMode).toHaveValue("land");
  await dashboardMode.selectOption("fly");
  await expect.poll(async () => (await prepared(page, actorId)).movement.mode).toBe("fly");
  await openTab(sheet, "combat");
  const combatMode = sheet.locator('[data-tab="combat"] select[data-movement-mode]');
  await expect(combatMode).toHaveValue("fly");
  await combatMode.selectOption("land");
  await expect.poll(async () => (await prepared(page, actorId)).movement.mode).toBe("land");
  await openTab(sheet, "dashboard");
  await expect(dashboardMode).toHaveValue("land");
  await openTab(sheet, "settings");
  await page.evaluate((actorId) => game.actors.get(actorId)!.update({ "system.movement.mode": "fly" }), actorId);
  await expect(panel.locator('[data-movement-row="fly"] td').first()).toHaveText("Current mode");
  await panel.getByRole("button", { name: "Edit Fly movement" }).click();
  dialog = page.locator('[data-movement-config="fly"]');
  await dialog.getByRole("checkbox", { name: "Available" }).uncheck();
  await expect(dialog.getByRole("textbox", { name: "Formula for Half" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => {
    const movement = (await prepared(page, actorId)).movement;
    return [movement.mode, movement.fly];
  }).toEqual(["land", null]);
  // The Dashboard reflects it: no mode to choose.
  await openTab(sheet, "dashboard");
  await expect(sheet.locator('[data-tab="dashboard"] select[data-movement-mode]')).toHaveCount(0);
  await openTab(sheet, "settings");

  // A dialog opened on unavailable Flight, while Flight is enabled and
  // configured elsewhere: its save would overwrite that, so nothing is written.
  await panel.getByRole("button", { name: "Edit Fly movement" }).click();
  dialog = page.locator('[data-movement-config="fly"]');
  await page.evaluate((actorId) => game.actors.get(actorId)!.update({ "system.movement.fly": { half: { formula: "9" }, full: { formula: "18" }, charge: { formula: "" }, run: { formula: "" }, sprint: null } }), actorId);
  await dialog.getByRole("checkbox", { name: "Available" }).check();
  await dialog.getByRole("textbox", { name: "Formula for Half" }).fill("5");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#notifications")).toContainText("This movement changed while the dialog was open");
  const fly = (await prepared(page, actorId)).movement.fly;
  expect([fly?.half.formula, fly?.full.formula]).toEqual(["9", "18"]);
  // An edit elsewhere in the group is kept: the save writes only its own formula.
  await panel.getByRole("button", { name: "Edit Land movement" }).click();
  dialog = page.locator('[data-movement-config="land"]');
  await page.evaluate((actorId) => game.actors.get(actorId)!.update({ "system.movement.base.leap.formula": "6" }), actorId);
  await dialog.getByRole("textbox", { name: "Formula for Jump" }).fill("3");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => {
    const base = (await prepared(page, actorId)).movement.base;
    return [base.jump.formula, base.leap.formula];
  }).toEqual(["3", "6"]);

  // Prototype Token: no utility of the sheet's own; Foundry's header
  // control opens its configuration, with the system's vision override on
  // its Vision tab.
  await expect(panel.getByRole("button", { name: "Prototype Token" })).toHaveCount(0);
  await openPrototypeTokenFromHeader(page, sheet);
  const config = page.locator(".prototype-token-config");
  await expect(config).toBeVisible();
  await config.locator('nav [data-tab="vision"]').click();
  const override = config.getByRole("combobox", { name: "Vision Automation" });
  await expect(override).toHaveValue("inherit");
  await override.selectOption("custom");
  await config.locator('button[type="submit"]').click();
  await expect.poll(() => page.evaluate(({ actorId, systemId }) => game.actors.get(actorId)!.prototypeToken.flags[systemId]?.visionAutomation, { actorId, systemId: SYSTEM_ID })).toBe("custom");
});
