// Regression: what the Sable combat cases need a drawn Scene for
// (docs/regression-sable-127.md): placing a Frag with the windows out of the
// way, a scattered landing shown while it is reviewed, its Blast and Kill
// Regions left drawn and removed with Foundry's own controls, and a card's
// recipients highlighted on hover. The suite's shared client has no canvas,
// so this opens its own; one test, since each drawn client is slow.
import { type Page, devices } from "@playwright/test";
import { e2eGmUserLabel } from "../e2e/support/e2e-users.js";
import { expect } from "../e2e/support/diagnostics.js";
import { ensureGameView } from "../e2e/support/foundry-session.js";
import { test } from "../e2e/support/session.js";
import { ACTORS, IDS, NAMES, SCENE, cardsOf, clear, fixDice, onCard, openUse, setTheTable, target, useWindow } from "./support/combat.js";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } });

type Token = { name: string; center: { x: number; y: number }; hover: boolean };
type Region = { document: { flags: Record<string, { area: { zone: string } }>; color: unknown }; visible: boolean; controlled: boolean; control(o: object): void };
type Canvas = { ready: boolean; scene: { id: string }; tokens: { placeables: Token[] }; regions: { placeables: Region[] }; clientCoordinatesFromCanvas(p: { x: number; y: number }): { x: number; y: number }; animatePan(o: object): Promise<unknown> };

const at = (page: Page, x: number, y: number) => page.evaluate(({ x, y }) => (globalThis as unknown as { canvas: Canvas }).canvas.clientCoordinatesFromCanvas({ x: 1050 + x * 100, y: 1050 + y * 100 }), { x, y });
const minimized = (page: Page) =>
  page.evaluate(() => [...foundry.applications.instances.values()].filter((a) => /dos100-(action-use-window|pc-sheet)|sheet/.test(a.element?.className ?? "") && a.element?.classList.contains("application")).map((a) => (a as unknown as { minimized: boolean }).minimized));

test("a Frag placed on a drawn Scene: windows make way and return, the scattered landing is shown, its zones stay drawn, and card recipients light their tokens", async ({ browser, fixtureLane }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ ...devices["Desktop Chrome"], viewport: { width: 1600, height: 1000 }, baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://foundry-test:30000" });
  await context.addInitScript(() => window.localStorage.setItem("core.noCanvas", "false"));
  const page = await context.newPage();
  try {
    await page.goto("/");
    await ensureGameView(page, e2eGmUserLabel(fixtureLane));
    await setTheTable(page, { where: { foe: [2, 4], other: [5, 4] } });
    await page.waitForFunction((id) => {
      const { canvas } = globalThis as unknown as { canvas?: Canvas };
      return canvas?.ready && canvas.scene?.id === id && canvas.tokens.placeables.length === 3;
    }, SCENE, { timeout: 60_000 });
    await page.evaluate(async () => {
      ui.notifications.clear();
      ui.sidebar.expand();
      await (globalThis as unknown as { canvas: Canvas }).canvas.animatePan({ x: 1650, y: 1500, scale: 0.6, duration: 0 });
    });
    await target(page, []);

    // Placing hides the sheet and the dialog; accepting brings both back.
    await page.evaluate((id) => game.actors.get(id)!.sheet.render(true), ACTORS.shooter);
    const dialog = await openUse(page, "shooter", IDS.frag, IDS.throwFrag);
    await expect.poll(() => minimized(page)).toEqual([false, false]);
    await dialog.locator("[data-place]").click();
    await expect.poll(() => minimized(page)).toEqual([true, true]);
    const aim = await at(page, 12, 0);
    await page.mouse.move(aim.x - 40, aim.y);
    await page.mouse.move(aim.x, aim.y, { steps: 4 });
    await page.mouse.click(aim.x, aim.y);
    await expect.poll(() => minimized(page)).toEqual([false, false]);
    const range = dialog.locator("input[name='distance'][data-row='0']");
    await expect(range).toHaveValue("12");
    // The highlighted range says why it is highlighted.
    await expect(range).toHaveAttribute("data-tooltip", /aim/i);

    // The combat spec's miss: 14.5 m Back Right, to (1.747, 10.253). While
    // it is reviewed only the review's own window stays open.
    await fixDice(page, [[100, 97], [10, 7], [10, 7], [10, 7], [10, 5], [10, 1], [10, 10], [10, 6], [10, 4], [10, 8]]);
    await dialog.locator("[data-use-roll]").click();
    const landing = dialog.locator("[data-use-landing='0']");
    await expect(landing.locator("[data-use-landing-recipients] tr")).toHaveText([/\(B\)\s*Blast · 6.3 m · 30/, /\(C\)\s*Blast · 7 m · 30/]);
    await expect.poll(() => minimized(page)).toEqual([true, false]);
    // Moved on the canvas to (2, 6): 2 m from (2, 4) is Kill, 3.6 is
    // Blast, and she has caught herself at 6.3.
    await landing.locator("[data-move]").click();
    const moved = await at(page, 2, 6);
    await page.mouse.move(moved.x + 40, moved.y);
    await page.mouse.move(moved.x, moved.y, { steps: 4 });
    await page.mouse.click(moved.x, moved.y);
    await expect(landing.locator("[data-use-landing-recipients] tr")).toHaveText([/\(B\)\s*Kill ×2 · 2 m · 60/, /\(C\)\s*Blast · 3.6 m · 30/, /^Sable-127 \(A\)\s*Blast · 6.3 m · 30/]);
    await dialog.locator("[data-use-roll]").click();
    await expect(useWindow(page)).toHaveCount(0);
    await expect.poll(() => minimized(page)).toEqual([false]);
    await page.evaluate((id) => game.actors.get(id)!.sheet.close(), ACTORS.shooter);

    // Both zones are drawn with nothing selected, Kill the darker.
    const regions = () =>
      page.evaluate(() => (globalThis as unknown as { canvas: Canvas }).canvas.regions.placeables.map((r) => ({ zone: r.document.flags["100dos"]!.area.zone, color: String(r.document.color), visible: r.visible, controlled: r.controlled })).sort((a, b) => a.zone.localeCompare(b.zone)));
    await expect.poll(regions).toEqual([
      { zone: "blast", color: "#d9822b", visible: true, controlled: false },
      { zone: "kill", color: "#b0651a", visible: true, controlled: false },
    ]);

    // Hovering a recipient on the card lights that token alone.
    await expect.poll(async () => (await cardsOf(page, "actionCard")).length).toBe(1);
    const [card] = await cardsOf(page, "actionCard");
    const lines = onCard(page, card!).locator("[data-card-area-recipient]");
    await expect(lines.locator("img")).toHaveCount(3);
    const lit = () => page.evaluate(() => (globalThis as unknown as { canvas: Canvas }).canvas.tokens.placeables.filter((t) => t.hover).map((t) => t.name));
    for (const [i, name] of [[0, NAMES.foe], [1, NAMES.other]] as const) {
      await lines.nth(i).hover();
      await expect.poll(lit).toEqual([name]);
    }
    await page.mouse.move(800, 20);
    await expect.poll(lit).toEqual([]);

    // Foundry's own Region Controls remove them: Measured Template mode,
    // both selected, Delete.
    await page.evaluate(() => (ui as unknown as { controls: { activate(o: object): Promise<unknown> } }).controls.activate({ control: "regions" }));
    await page.locator("#scene-controls-tools [data-tool='templateMode']").click();
    await page.evaluate(() => {
      const { regions } = (globalThis as unknown as { canvas: Canvas }).canvas;
      for (const region of regions.placeables) region.control({ releaseOthers: false });
      (document.activeElement as HTMLElement | null)?.blur();
    });
    expect((await regions()).map((r) => r.controlled)).toEqual([true, true]);
    await page.keyboard.press("Delete");
    await expect.poll(regions).toEqual([]);
  } finally {
    await clear(page);
    await context.close();
  }
});
