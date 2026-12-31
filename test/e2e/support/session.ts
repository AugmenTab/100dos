import { devices, test as base, type Page } from "@playwright/test";
import { e2eGmUserLabel } from "./e2e-users.js";
import { ensureGameView, waitForGameReady } from "./foundry-session.js";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "http://foundry-test:30000";

const CLEAN_JOIN_ATTEMPTS = 5;

/** Pages in the middle of reloadGmPage. */
export const rejoining = new WeakSet<Page>();

/**
 * Foundry buffers socket events that arrive while the client is booting and
 * replays them once the world snapshot has loaded. Each replay is dispatched
 * without awaiting the previous one, so another worker's fixture reset
 * caught mid-boot (Actor create, then a separate embedded Item create) can
 * resolve the Item create against the snapshot's Actor instance just before
 * the replayed Actor create replaces that instance with an Item-less copy.
 * This client then permanently lacks those Items, and every later update to
 * them throws "Cannot read properties of undefined (reading '_source')" in
 * core's #handleUpdateDocuments — failing whichever unrelated test is
 * running on this page at the time.
 *
 * An update can be lost the same way, leaving the Item present but out of
 * date: a Magazine whose refill was missed rejects every later shot, whose
 * partial update names rounds this client never received.
 *
 * Every boot is checked for this damage, whatever its console said: an
 * Actor or Item the server has that this client lacks, or an Item whose
 * system data differs from the server's. (Gating
 * the check on seeing a replay message missed boots whose messages came
 * before a listener could attach, such as during a reload.) The server is
 * read directly (a non-broadcast "get"). Another worker can write between
 * that read and the comparison, so a difference counts only if the same
 * document still differs on a second look a moment later — genuine damage
 * persists for the life of the page. Damage means reload, and the reloaded
 * boot is checked the same way. `join` is called once per boot, after any
 * navigation, and waits for the game to be ready.
 */
export async function ensureCleanJoin(page: Page, join: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await join();
    const damaged = await documentsOutOfStep(page);
    if (damaged.length === 0) return;
    await page.waitForTimeout(1_000);
    const again = new Set(await documentsOutOfStep(page));
    const persistent = damaged.filter((key) => again.has(key));
    if (persistent.length === 0) return;
    if (attempt === CLEAN_JOIN_ATTEMPTS) {
      throw new Error(
        `After ${CLEAN_JOIN_ATTEMPTS} joins this client is still out of step with the server: ${persistent.join(", ")}`,
      );
    }
    await page.reload();
  }
}

/**
 * Reloads the worker's shared GM page and leaves it as `foundryPage` set it
 * up: joined cleanly, and executing its own lane's operations. That pin is
 * client memory, so a bare reload would hand them to another worker's GM.
 * Until the join is clean, core's own error for a replayed update isn't the
 * test's (diagnostics.ts): the damage it reports is what is checked here.
 */
export async function reloadGmPage(page: Page): Promise<void> {
  rejoining.add(page);
  try {
    await page.reload();
    await ensureCleanJoin(page, () => waitForGameReady(page));
  } finally {
    rejoining.delete(page);
  }
  await page.evaluate(() => game.dos100.inventory.testing.setExecutorUser(game.user!.id));
}

/** "actorId" or "actorId.itemId" for everything the server holds that this client lacks or holds out of date. */
async function documentsOutOfStep(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const backend = (globalThis as unknown as {
      CONFIG: { DatabaseBackend: { get(cls: unknown, op: object): Promise<Array<{ id: string; items: Iterable<{ id: string; toObject(): { system: unknown } }> }>> } };
    }).CONFIG.DatabaseBackend;
    const serverActors = await backend.get(Actor, { query: {} });
    // Key order is not part of the data.
    const text = (system: unknown) => JSON.stringify(system, (_key, value: unknown) =>
      value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value);
    const damaged: string[] = [];
    for (const serverActor of serverActors) {
      const local = game.actors.get(serverActor.id);
      if (!local) {
        damaged.push(serverActor.id);
        continue;
      }
      for (const item of serverActor.items) {
        const held = local.items.get(item.id);
        if (!held || text(held.toObject().system) !== text(item.toObject().system)) damaged.push(`${serverActor.id}.${item.id}`);
      }
    }
    return damaged;
  });
}

/**
 * The expensive Foundry client lifecycle (client boot, world connection,
 * websocket setup, system init, game.ready) is paid once per worker instead
 * of once per test. Test isolation still comes from resetFixtures() inside
 * each test body, not from re-navigating this page. baseURL is a test-scope
 * option in Playwright's fixture typing, so it isn't available to a
 * worker-scoped fixture — read the same env var the config itself does.
 */
export const test = base.extend<Record<never, never>, { foundryPage: Page; fixtureLane: number }>({
  // parallelIndex (not workerIndex) is the stable 0..N-1 concurrent-slot id
  // Playwright itself recommends for scoping a shared/exclusive resource —
  // it stays put even if a crashed worker process is restarted mid-run.
  fixtureLane: [
    async ({}, use, workerInfo) => {
      await use(workerInfo.parallelIndex);
    },
    { scope: "worker" },
  ],
  foundryPage: [
    async ({ browser, fixtureLane }, use, workerInfo) => {
      // No shared storageState: each worker joins as its own dedicated
      // [E2E] Gamemaster N user (provisioned once in global-setup.ts).
      // Concurrent workers sharing one authenticated session previously
      // collided on that single user's session slot on the /join screen.
      // This context is built by hand, so a project's own viewport (the
      // simulations project plays at a full-HD desk) has to be passed on.
      const context = await browser.newContext({
        ...devices["Desktop Chrome"],
        ...(workerInfo.project.use.viewport ? { viewport: workerInfo.project.use.viewport } : {}),
      });
      // Foundry's game canvas re-renders continuously, and with no GPU here
      // Chromium does that WebGL work in software: each idle client burned
      // over two cores, which, not Foundry's server, capped how many
      // workers could run at once. No test touches the canvas (the system
      // doesn't either), so turn it off with Foundry's own client setting
      // ("Disable Game Canvas", stored in localStorage) before the page boots.
      await context.addInitScript(() => {
        window.localStorage.setItem("core.noCanvas", "true");
      });
      const page = await context.newPage();
      let joined = false;
      await ensureCleanJoin(page, async () => {
        if (joined) {
          await waitForGameReady(page);
          return;
        }
        await page.goto(BASE_URL);
        await ensureGameView(page, e2eGmUserLabel(fixtureLane));
        joined = true;
      });
      // Every worker's GM is connected to the same world, and Foundry
      // designates one of them to execute inventory operations for all.
      // Keep each lane's operations on its own GM so workers stay
      // independent (a second client in the lane pins the same GM).
      await page.evaluate(() => game.dos100.inventory.testing.setExecutorUser(game.user!.id));

      // Foundry core sets `html:focus-within { scroll-behavior: smooth; }`
      // (foundry2.css), which is true throughout normal interactive test
      // use — every scrollIntoViewIfNeeded() then pays a real animation
      // duration instead of jumping. Not under test here, so disable it.
      //
      // Forcing animation/transition-duration to 0 was also tried, but
      // caused a real test failure/timeout: some Foundry core UI logic
      // (window/tab transitions) awaits a `transitionend` event that never
      // fires once the duration is zero, stalling until the outer test
      // timeout. scroll-behavior carries no such hazard, so only that is
      // overridden here.
      await page.addStyleTag({
        content: `
          html { scroll-behavior: auto !important; }
        `,
      });

      await use(page);

      await context.close();
    },
    { scope: "worker" },
  ],
});
