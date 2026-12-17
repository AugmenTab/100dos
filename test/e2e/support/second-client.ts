import { devices, type Browser, type Page } from "@playwright/test";
import { SYSTEM_ID } from "./constants.js";
import { e2eGmUserLabel, e2ePlayerUserLabel } from "./e2e-users.js";
import { joinAsUser } from "./foundry-session.js";
import { ensureCleanJoin } from "./session.js";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "http://foundry-test:30000";

async function waitForPlayerReady(page: Page): Promise<void> {
  await page.waitForFunction((systemId) => typeof game !== "undefined" && game.ready === true && game.system.id === systemId, SYSTEM_ID, {
    timeout: 60_000,
  });
}

// What a fresh boot needs before a test uses the client.
async function prepare(page: Page, lane: number): Promise<void> {
  // As for the GM (foundry-session.ts): Foundry's permanent notices about
  // this headless environment would otherwise cover sheet controls.
  await page.evaluate(() => ui.notifications.clear());
  // The lane's own GM executes this client's inventory operations, not
  // whichever worker's GM Foundry designates (see session.ts).
  await page.evaluate((gmName) => {
    const gm = game.users.find((u) => u.name === gmName);
    game.dos100.inventory.testing.setExecutorUser(gm?.id ?? null);
  }, e2eGmUserLabel(lane));
}

/**
 * A second Foundry client in the same test, joined as the lane's Player
 * User — for behavior that only exists between two clients (concurrent
 * inventory or Energy Shield operations) or that needs a world load of its
 * own. It costs a full client boot, so use it only where a second client is
 * the point of the test, and close it after. Each boot, the first and any
 * `reload()`, is checked as the GM's is (session.ts): a boot that lost
 * Items to replayed socket events is booted again.
 */
export async function openPlayerClient(browser: Browser, lane: number): Promise<{ page: Page; userId: string; reload(): Promise<void>; close(): Promise<void> }> {
  const context = await browser.newContext({ ...devices["Desktop Chrome"] });
  // As in session.ts: no software-rendered game canvas.
  await context.addInitScript(() => {
    window.localStorage.setItem("core.noCanvas", "true");
  });
  const page = await context.newPage();
  let joined = false;
  await ensureCleanJoin(page, async () => {
    if (!joined) {
      await page.goto(`${BASE_URL}/join`);
      await joinAsUser(page, e2ePlayerUserLabel(lane));
      joined = true;
    }
    await waitForPlayerReady(page);
  });
  await prepare(page, lane);
  const userId = await page.evaluate(() => game.user!.id);
  const reload = async () => {
    await page.reload();
    await ensureCleanJoin(page, () => waitForPlayerReady(page));
    await prepare(page, lane);
  };
  return { page, userId, reload, close: () => context.close() };
}
