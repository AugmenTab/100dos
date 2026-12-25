import { readFileSync } from "node:fs";
import { expect, test } from "./support/diagnostics.js";
import { deleteFixtureAbility, resetFixtures } from "./support/fixtures.js";
import { getActorSnapshot, getItemSnapshot } from "./support/state.js";
import { type Page } from "@playwright/test";

async function openActorSheet(page: Page, actorId: string): Promise<string> {
  await page.locator('[data-action="tab"][data-tab="actors"]').click();
  await page
    .locator(
      `#actors li[data-entry-id="${actorId}"] a[data-action="activateEntry"]`,
    )
    .click();
  const sheetId = await page.evaluate((actorId) => {
    const actor = game.actors.get(actorId);
    if (!actor) throw new Error(`Fixture actor ${actorId} not found.`);
    return actor.sheet.id;
  }, actorId);
  await page.locator(`#${sheetId}`).waitFor();
  return sheetId;
}

async function closeActorSheet(page: Page, sheetId: string): Promise<void> {
  const sheet = page.locator(`#${sheetId}`);
  await sheet.locator('[data-action="close"]').click();
  await sheet.waitFor({ state: "detached" });
}

async function renderAbilitySheet(
  page: Page,
  actorId: string,
  itemId: string,
): Promise<string> {
  return page.evaluate(
    async ({ actorId, itemId }) => {
      const actor = game.actors.get(actorId);
      const item = actor?.items.get(itemId);
      if (!item)
        throw new Error(
          `Fixture Ability ${itemId} not found on actor ${actorId}.`,
        );
      await item.sheet.render(true);
      return item.sheet.id;
    },
    { actorId, itemId },
  );
}

test("Foundry accepts the built manifest whole, at the package's version", async ({ foundryPage: page }) => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  const manifest = JSON.parse(readFileSync("static/system.json", "utf8")) as { version: string; documentTypes: Record<string, object> };
  const served = await page.evaluate(async () => {
    const source = (await (await fetch("systems/100dos/system.json")).json()) as { version: string };
    // Strict: an invalid field throws, and nothing falls back. Blank URLs
    // aren't set until there is a release, and read as absent.
    const { BaseSystem } = (foundry as unknown as { packages: { BaseSystem: new (data: object, options: object) => { version: string; toObject(): Record<string, unknown> } } }).packages;
    const read = new BaseSystem(source, { strict: true });
    const system = (game as unknown as { system: { version: string; documentTypes: Record<string, object> } }).system;
    return { source: source.version, read: read.version, running: system.version, types: Object.fromEntries(Object.entries(system.documentTypes).map(([name, types]) => [name, Object.keys(types).filter((type) => type !== "base")])) };
  });
  expect([manifest.version, served.source, served.read, served.running]).toEqual(Array(4).fill(version));
  for (const [name, types] of Object.entries(manifest.documentTypes)) expect([...served.types[name]!].sort()).toEqual(Object.keys(types).sort());
});

test("a new Scene starts with one-metre squares", async ({ foundryPage: page }) => {
  // From the manifest alone: nothing here names a grid.
  expect(await page.evaluate(async () => {
    const scene = (await Scene.create({ name: "[E2E] New Scene" }))!;
    const { distance, units } = (scene as unknown as { grid: { distance: number; units: string } }).grid;
    await scene.delete();
    return { distance, units };
  })).toEqual({ distance: 1, units: "m" });
});

test("PC name persists through the sheet", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);

  let sheetId = await openActorSheet(page, actorId);
  const nameInput = page.locator(`#${sheetId} input[name="name"]`);
  await nameInput.fill("[E2E] PC Renamed");
  await nameInput.blur();

  await expect
    .poll(async () => (await getActorSnapshot(page, actorId)).name)
    .toBe("[E2E] PC Renamed");

  await closeActorSheet(page, sheetId);
  sheetId = await openActorSheet(page, actorId);

  await expect(
    page.locator(`#${sheetId} input[name="name"]`),
  ).toHaveValue("[E2E] PC Renamed");

  const snapshot = await getActorSnapshot(page, actorId);
  expect(snapshot.name).toBe("[E2E] PC Renamed");

  await closeActorSheet(page, sheetId);
});

test("embedded Ability sheet persists and cleans up", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId, itemId } = await resetFixtures(page, fixtureLane);

  let sheetId = await renderAbilitySheet(page, actorId, itemId);
  const nameInput = page.locator(`#${sheetId} input[name="name"]`);
  await nameInput.fill("[E2E] Ability Renamed");
  await nameInput.blur();

  await expect
    .poll(async () => (await getItemSnapshot(page, actorId, itemId)).name)
    .toBe("[E2E] Ability Renamed");

  await page.locator(`#${sheetId} [data-action="close"]`).click();
  await page.locator(`#${sheetId}`).waitFor({ state: "detached" });

  sheetId = await renderAbilitySheet(page, actorId, itemId);
  await expect(page.locator(`#${sheetId} input[name="name"]`)).toHaveValue(
    "[E2E] Ability Renamed",
  );

  const actorSnapshot = await getActorSnapshot(page, actorId);
  expect(actorSnapshot.items).toHaveLength(1);
  expect(actorSnapshot.items[0]).toMatchObject({
    id: itemId,
    name: "[E2E] Ability Renamed",
    type: "ability",
  });

  await page.locator(`#${sheetId} [data-action="close"]`).click();
  await page.locator(`#${sheetId}`).waitFor({ state: "detached" });

  await deleteFixtureAbility(page, actorId, itemId);

  const afterDelete = await getActorSnapshot(page, actorId);
  expect(afterDelete.items).toHaveLength(0);
});
