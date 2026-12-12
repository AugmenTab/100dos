// Senses in a live world: authoring one through the Item sheet's Sense
// Builder, choosing it as the sensory mode on Basics, the prepared token
// following it (no canvas needed: the TokenDocument prepares its own sight
// and detection), and a selection that stops being available cleared at
// the end of the Item operation. Rendering is browser-tier
// (item-sheet-senses.spec.ts, pc-sheet-basics.spec.ts).
import { expect, type Page } from "@playwright/test";
import { test } from "./support/diagnostics.js";
import { SYSTEM_ID } from "./support/constants.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";

const LINEUP = { str: 30, tou: 30, agi: 30, wfr: 30, wfm: 30, int: 30, per: 40, crg: 30, cha: 30, ldr: 30 };

async function senseActor(page: Page, lane: number): Promise<{ actorId: string; raceId: string }> {
  return page.evaluate(
    async ({ systemId, lane, lineup }) => {
      for (const actor of game.actors.filter((a) => a.getFlag(systemId, "e2eLane") === lane && Boolean(a.getFlag(systemId, "e2eFixture")))) await actor.delete();
      const actor = await Actor.create({ name: "[E2E] PC", type: "pc", flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } });
      const body = { bodyLocations: { torso: { type: "torso", label: "Torso", placement: "none", order: 0 } }, baseSize: "normal" };
      const [race] = await actor!.createEmbeddedDocuments("Item", [{ name: "[E2E] Spartan", type: "race", system: { active: true, baseCharacteristics: lineup, ...body } }]);
      return { actorId: actor!.id, raceId: race!.id };
    },
    { systemId: SYSTEM_ID, lane, lineup: LINEUP },
  );
}

async function state(page: Page, actorId: string) {
  return page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const token = (await (actor as unknown as { getTokenDocument(): Promise<{ sight: { visionMode: string; range: number }; detectionModes: Record<string, { range: number }> }> }).getTokenDocument());
    const source = actor.toObject().system as { senses: { selected: { itemId: string; senseId: string } | null } };
    const senses = (actor.items.find(() => true)!.toObject().system as { senses: { name: string; activation: string; vision: unknown; detection: { mode: string; range: string | null }[] }[] }).senses;
    return {
      selected: source.senses.selected,
      senses: senses.map(({ name, activation, vision, detection }) => ({ name, activation, vision, detection: detection.map(({ mode, range }) => ({ mode, range })) })),
      visionMode: token.sight.visionMode,
      visionRange: token.sight.range,
      senseAll: token.detectionModes.senseAll?.range ?? null,
    };
  }, actorId);
}

test("a Sense authored in the Builder is selected on Basics, drives the token, and a stale selection is cleared", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId, raceId } = await senseActor(page, fixtureLane);

  // Author: a selectable Light Amplification Sense that also senses creatures through walls.
  const itemSheet = page.locator(`#${await openItemSheet(page, actorId, raceId)}`);
  await openTab(itemSheet, "details");
  await itemSheet.locator('[data-item-senses] [data-action="addSense"]').click();
  const builder = page.locator(".sense-builder-dialog");
  await builder.getByLabel("Name").fill("VISR");
  await builder.getByLabel("Activation").selectOption("selectable");
  await builder.getByLabel("Environmental vision").check();
  await builder.getByLabel("Vision mode").selectOption("lightAmplification");
  await builder.locator('input[name="visionRange"]').fill("@per.mod * 5");
  await builder.locator('[data-action="addDetection"]').click();
  // The added row keeps what was typed above it.
  await expect(builder.getByLabel("Name")).toHaveValue("VISR");
  const row = builder.locator("[data-detection-id]");
  await row.locator('select[name$=".obstruction"]').selectOption("ignoreWalls");
  await row.locator('input[name$=".range"]').fill("12");
  await builder.locator('[data-action="saveAndClose"]').click();
  await expect(builder).toHaveCount(0);
  await expect(itemSheet.locator("[data-item-senses] tbody tr")).toHaveCount(1);
  await expect.poll(async () => (await state(page, actorId)).senses).toEqual([
    { name: "VISR", activation: "selectable", vision: { mode: "lightAmplification", range: "@per.mod * 5" }, detection: [{ mode: "general", range: "12" }] },
  ]);
  // Selectable and not selected: nothing reaches the token.
  expect(await state(page, actorId)).toMatchObject({ selected: null, visionMode: "basic", senseAll: null });

  // Select it on Basics: the token's prepared vision and detection follow.
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "record");
  const senses = sheet.locator('[data-tab="basics"] [data-basics-senses]');
  await senses.getByRole("combobox", { name: "Sensory mode" }).selectOption({ label: "VISR ([E2E] Spartan)" });
  await expect.poll(async () => (await state(page, actorId)).selected?.itemId).toBe(raceId);
  // PER 40 → mod 4 → 20 m.
  expect(await state(page, actorId)).toMatchObject({ visionMode: "lightAmplification", visionRange: 20, senseAll: 12 });
  await expect(senses.locator("li")).not.toHaveClass(/depleted/);

  // Made passive by an Item operation: the selection is stale and cleared; the Sense now works passively.
  await page.evaluate(async ({ actorId, raceId }) => {
    const item = game.actors.get(actorId)!.items.get(raceId)!;
    const senses = (item.toObject().system as { senses: Record<string, unknown>[] }).senses;
    await item.update({ "system.senses": senses.map((sense) => ({ ...sense, activation: "passive" })) });
  }, { actorId, raceId });
  await expect.poll(async () => (await state(page, actorId)).selected).toBeNull();
  expect(await state(page, actorId)).toMatchObject({ visionMode: "lightAmplification", senseAll: 12 });
  await expect(senses.locator("select")).toHaveCount(0);
});
