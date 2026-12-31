import { type Locator, type Page, expect } from "@playwright/test";

// The Prototype Token through Foundry's own window header control: the
// controls menu, then its Prototype Token entry. The sheet has no button
// of its own for it.
export async function openPrototypeTokenFromHeader(page: Page, sheet: Locator): Promise<void> {
  await sheet.locator('.window-header [data-action="toggleControls"]').click();
  const entry = page.locator("#context-menu .context-item", { hasText: "Prototype Token" });
  await expect(entry).toBeVisible();
  await entry.click();
}

export async function openPcSheet(page: Page, actorId: string): Promise<string> {
  return page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId);
    if (!actor) throw new Error(`Fixture actor ${actorId} not found.`);
    await actor.sheet.render(true);
    return actor.sheet.id;
  }, actorId);
}

/** The names of the Actor's Items that count now (on, and not held off by an inactive parent), of one type if given. */
export async function contributingNames(page: Page, actorId: string, type?: string): Promise<string[]> {
  return page.evaluate(({ actorId, type }) => {
    const actor = game.actors.get(actorId)!;
    const { contributing } = actor.derivation!["collection"] as { contributing: Set<string> };
    return actor.items.map((item) => item).filter((item) => contributing.has(item.id) && (!type || item.type === type)).map((item) => item.name).sort();
  }, { actorId, type });
}

export async function rerenderPcSheet(page: Page, actorId: string): Promise<void> {
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId);
    if (!actor) throw new Error(`Fixture actor ${actorId} not found.`);
    await actor.sheet.render(true);
  }, actorId);
}

export async function resizePcSheet(page: Page, sheetId: string, width: number): Promise<void> {
  await page.evaluate(
    ({ sheetId, width }) => {
      const app = foundry.applications.instances.get(sheetId);
      if (!app) throw new Error(`Rendered application ${sheetId} not found.`);
      app.setPosition({ width });
    },
    { sheetId, width },
  );
}
