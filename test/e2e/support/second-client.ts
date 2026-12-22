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
 * The page errors a test's own actions could cause on a second client.
 * Foundry sends every world Actor to every client, so a Player client holds
 * the other lanes' fixtures too. Those lanes reset them by updating and then
 * deleting, and Foundry handles the two broadcasts without ordering them:
 * the update can look up its target after the deletion removed it, and core
 * throws "reading '_source'" in #handleUpdateDocuments on every client
 * watching. A test that deletes none of its own documents can't cause that
 * race, so it can ignore exactly that signature.
 *
 * The same race with a creation: another lane's Token (or any other
 * embedded document with no world collection of its own) reaches a client
 * that doesn't hold its Scene, deleted meanwhile or newer than the snapshot
 * a reload just read. Core then finds no collection and throws "reading
 * 'createDocument'" in #handleCreateDocuments, with only its own frames on
 * the stack. A test whose own documents could do that sees them missing.
 *
 * Likewise a lane that gives its Player ownership of its own fixture: on
 * every Player client, core's Actor#_onUpdate answers an ownership change
 * by cycling the canvas's tokens, and this suite runs with no canvas, so
 * it throws "reading 'cycleTokens'". A test changing ownership on its own
 * reloads its Player client after (as the canvas-less ownership handler
 * requires), so that error is ignored too, but only when it is thrown by
 * core's own _onUpdate (the top frame, outside the system's code): the same
 * message from anywhere else counts. Anything else counts.
 */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    const stack = error.stack ?? "";
    const top = stack.split("\n").find((line) => line.trim().startsWith("at ")) ?? "";
    const foreignRace = error.message.includes("reading '_source'") && stack.includes("#handleUpdateDocuments");
    const foreignOwnership = error.message.includes("reading 'cycleTokens'") && top.includes("_onUpdate") && !top.includes("/systems/");
    const foreignCreation = error.message.includes("reading 'createDocument'") && stack.includes("#handleCreateDocuments") && !stack.includes("/systems/");
    if (!foreignRace && !foreignCreation && !foreignOwnership) errors.push(error.message);
  });
  return errors;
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
