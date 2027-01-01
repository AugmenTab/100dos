// Editing a PC sheet that is redrawn under the user's hands: by the update
// their own last edit caused, or by another client's. What is typed, where
// the focus is and what anyone else has saved all survive (actor-sheet.ts).
import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { SYSTEM_ID } from "./support/constants.js";
import { openTab } from "./support/item-sheet.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { openPlayerClient } from "./support/second-client.js";

const IDS = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];

async function editedActor(page: Page, lane: number, ownership: Record<string, number> = {}): Promise<string> {
  return page.evaluate(
    async ({ systemId, lane, ids, ownership }) => {
      ui.notifications.clear();
      for (const actor of game.actors.filter((a) => a.getFlag(systemId, "e2eLane") === lane && Boolean(a.getFlag(systemId, "e2eFixture")))) await actor.delete();
      const actor = (await Actor.create({ name: "[E2E] PC", type: "pc", ownership, flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } }))!;
      const bodyLocations = { torso: { type: "torso", label: "Torso", placement: "none", order: 0 } };
      await actor.createEmbeddedDocuments("Item", [
        { name: "[E2E] Spartan", type: "race", system: { active: true, baseCharacteristics: Object.fromEntries(ids.map((id) => [id, 30])), bodyLocations, baseSize: "normal" } },
        { name: "[E2E] Marine", type: "race", system: { active: false } },
      ]);
      const [pack] = await actor.createEmbeddedDocuments("Item", [{ name: "[E2E] Pack", type: "container", system: { carried: true } }]);
      await actor.createEmbeddedDocuments("Item", [{ name: "[E2E] Rope", type: "gear", system: { containerId: pack!.id } }]);
      return actor.id;
    },
    { systemId: SYSTEM_ID, lane, ids: IDS, ownership },
  );
}

type Source = {
  basic: { height: string; age: number; gender: string };
  luck: { value: number; burnt: number };
  characteristics: Record<string, { creation: number; temp: number }>;
  formulas: Record<string, string | null>;
  notes: string;
};
const source = (page: Page, actorId: string) => page.evaluate((id) => game.actors.get(id)!.toObject().system as unknown, actorId) as Promise<Source>;

// What has the focus: a field's name, or a control's operation and target.
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLInputElement;
    const { action, xpId, xpDirection } = el.dataset;
    return el.name || [action, xpId, xpDirection].filter(Boolean).join(" ") || el.tagName;
  });

const creation = (sheet: Locator, id: string) => sheet.locator(`input[name="system.characteristics.${id}.creation"]`);

test("Creation Points are entered by keyboard alone, forward and back, whatever redraws the sheet, and purchase controls keep the focus", async ({ foundryPage: page, fixtureLane }) => {
  const actorId = await editedActor(page, fixtureLane);
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "record");
  const stored = async () => Object.fromEntries(Object.entries((await source(page, actorId)).characteristics).map(([id, c]) => [id, c.creation]));

  // In the table's own order: a field, then its row's Advancement controls.
  // Each edit's redraw is waited for, so the focus must outlive it.
  await creation(sheet, "str").selectText();
  for (const [i, id] of IDS.entries()) {
    await page.keyboard.type(String(i + 1));
    await page.keyboard.press("Tab");
    await expect.poll(async () => (await stored())[id]).toBe(i + 1);
    await expect(sheet.locator("[data-creation-total]")).toHaveText(String(((i + 1) * (i + 2)) / 2));
    expect(await focused(page)).toBe(`xpOperation ${id} purchase`);
    if (i < IDS.length - 1) {
      await page.keyboard.press("Tab");
      expect(await focused(page)).toBe(`system.characteristics.${IDS[i + 1]}.creation`);
    }
  }

  // Back up at full speed: nothing waits for a redraw.
  await creation(sheet, "ldr").selectText();
  const back = [...IDS].reverse();
  for (const [i, id] of back.entries()) {
    await page.keyboard.type(String(i + 11));
    await page.keyboard.press("Shift+Tab");
    if (i < back.length - 1) {
      expect(await focused(page), `after ${id}`).toBe(`xpOperation ${back[i + 1]} purchase`);
      await page.keyboard.press("Shift+Tab");
    }
  }
  await expect.poll(stored).toEqual(Object.fromEntries(back.map((id, i) => [id, i + 11])));
  await expect(sheet.locator("[data-creation-total]")).toHaveText("155");

  // Typing goes on through someone else's edit: neither it nor the caret is lost.
  await creation(sheet, "agi").selectText();
  await page.keyboard.type("4");
  await page.evaluate((id) => game.actors.get(id)!.update({ "system.basic.gender": "F" }), actorId);
  await expect(sheet.locator('input[name="system.basic.gender"]')).toHaveValue("F");
  await page.keyboard.type("2");
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await stored()).agi).toBe(42);

  // A radio's arrow keys go on from the one chosen.
  const races = sheet.locator('[data-tab="basics"] input[type="radio"][data-composition-select="race"]');
  await races.nth(1).focus();
  const active = () => page.evaluate((id) => game.actors.get(id)!.items.filter((i) => i.type === "race" && (i.system as unknown as { active: boolean }).active).map((i) => i.name), actorId);
  const names = await races.evaluateAll((radios) => radios.map((radio) => radio.getAttribute("aria-label")));
  await page.keyboard.press("ArrowUp");
  await expect.poll(active).toEqual([]);
  await expect(races.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await active()).length).toBe(1);
  await expect(races.nth(1)).toBeFocused();
  expect(names).toHaveLength(3);
});

test("two clients edit one PC: a stale sheet saves only its own edit, a refused one is put back, and a viewer can look around but change nothing", async ({ foundryPage: gm, fixtureLane, browser }) => {
  test.setTimeout(90_000);
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const actorId = await editedActor(gm, fixtureLane, { [player.userId]: 3 });
    await expect.poll(() => player.page.evaluate((id) => Boolean(game.actors.get(id)?.items.getName("[E2E] Rope")), actorId)).toBe(true);
    const sheet = player.page.locator(`#${await openPcSheet(player.page, actorId)}`);

    // The player's sheet stops drawing, as a slow client's is late: from
    // here every value it shows is the old one.
    await player.page.evaluate((id) => {
      const app = game.actors.get(id)!.sheet as unknown as { render: unknown };
      app.render = () => Promise.resolve(app);
    }, actorId);
    const theirs = {
      "system.basic.height": "2 m",
      "system.luck.value": 3,
      "system.luck.burnt": 1,
      "system.characteristics.str.temp": 7,
      "system.characteristics.tou.creation": 9,
      "system.formulas.initiative": "@agi.mod + 2",
      "system.notes": "<p>From the GM</p>",
    };
    await gm.evaluate(({ id, theirs }) => game.actors.get(id)!.update(theirs), { id: actorId, theirs });
    await expect.poll(async () => (await source(player.page, actorId)).luck.value).toBe(3);
    await expect(sheet.locator('input[name="system.luck.value"]')).toHaveValue("0");

    // Unrelated edits from the Dashboard, Basics and Settings. Every page
    // saves through the one form handler, the edited field alone.
    await sheet.locator('input[name="system.basic.age"]').fill("41");
    await sheet.locator('input[name="system.basic.age"]').press("Tab");
    await openTab(sheet, "record");
    await creation(sheet, "agi").fill("12");
    await creation(sheet, "agi").press("Tab");
    await openTab(sheet, "settings");
    await sheet.getByRole("checkbox", { name: "System-Managed Token Vision" }).uncheck();

    const both = {
      basic: { height: "2 m", age: 41 },
      luck: { value: 3, burnt: 1 },
      characteristics: { str: { temp: 7 }, tou: { creation: 9 }, agi: { creation: 12 } },
      formulas: { initiative: "@agi.mod + 2" },
      notes: "<p>From the GM</p>",
      automation: { tokenVision: false },
    };
    await expect.poll(() => source(gm, actorId)).toMatchObject(both);

    // Drawing again, then closed, reopened and reloaded.
    await player.page.evaluate(async (id) => {
      const app = game.actors.get(id)!.sheet as unknown as { render?: unknown; close(): Promise<void> };
      delete app.render;
      await app.close();
    }, actorId);
    await player.reload();
    expect(await source(player.page, actorId)).toMatchObject(both);
    await openPcSheet(player.page, actorId);
    await expect(sheet.locator('input[name="system.basic.age"]')).toHaveValue("41");
    await expect(sheet.locator('input[name="system.luck.value"]')).toHaveValue("3");

    // A refused edit isn't left on the sheet as if it were saved.
    await player.page.evaluate(() => void (Hooks as unknown as { once(hook: string, fn: () => boolean): number }).once("preUpdateActor", () => false));
    await sheet.locator('input[name="system.basic.age"]').fill("99");
    await sheet.locator('input[name="system.basic.age"]').press("Tab");
    await expect(sheet.locator('input[name="system.basic.age"]')).toHaveValue("41");
    expect((await source(gm, actorId)).basic.age).toBe(41);

    // A viewer: every tab and expander works, no control that writes does.
    await gm.evaluate(({ id, user }) => game.actors.get(id)!.update({ [`ownership.${user}`]: 2 }), { id: actorId, user: player.userId });
    await player.reload();
    await openPcSheet(player.page, actorId);
    for (const tab of ["combat", "medical", "features", "skills", "effects", "settings", "inventory"]) {
      await openTab(sheet, tab);
      await expect(sheet.locator(`.tab[data-group="primary"][data-tab="${tab}"]`)).toBeVisible();
    }
    const pack = sheet.getByRole("region", { name: "Containers" });
    await pack.locator('[data-action="toggleContainerExpanded"]').click();
    await expect(pack.locator('[data-action="toggleContainerExpanded"]')).toHaveAttribute("aria-expanded", "true");
    const usable = await sheet.evaluate((el) => {
      const controls = Array.from(el.querySelectorAll<HTMLButtonElement>(".window-content :is(button, input, select, textarea)"));
      return Array.from(new Set(controls.filter((control) => !control.disabled).map((control) => control.dataset.action ?? control.name))).sort();
    });
    expect(usable).toEqual(["editItem", "tab", "toggleCombatExpanded", "toggleContainerExpanded", "toggleLedgerOrder", "validateActor"]);
  } finally {
    await player.close();
  }
});
