// Characteristic, Skill and Education Tests from the PC sheet (Phase 19.2):
// what only Foundry can show. The rules and their numbers are unit tested
// (test-resolution/*.test.ts), and the dialog's and card's markup, escaping
// and narrow layouts are browser tier (test-dialog.spec.ts,
// chat-test-card.spec.ts). Two tests share one setup: the handoff's
// character (INT 33, PER 59, AGI 74 with Mythic 3), dice fixed to known
// faces through core's own randomUniform.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet, rerenderPcSheet } from "./support/pc-sheet.js";
import { collectPageErrors, openPlayerClient } from "./support/second-client.js";

type Card = { id: string; content: string; speaker: { actor?: string | null; token?: string | null; scene?: string | null }; author: string; whisper: string[]; blind: boolean; rolls: number[]; flag: { entry: Record<string, unknown>; count: number } };

// Every Test card this lane's Actor (or a Token of it) posted, oldest first.
async function cards(page: Page, actorId: string): Promise<Card[]> {
  return page.evaluate(
    ({ actorId, systemId }) =>
      game.messages.contents
        .filter((m) => ((m.flags[systemId] as { testCard?: { actorUuid: string } } | undefined)?.testCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`))
        .map((m) => ({
          id: m.id,
          content: m.content,
          speaker: m.speaker,
          author: m.author.id,
          whisper: m.whisper,
          blind: m.blind,
          rolls: m.rolls.map((r) => r.total ?? NaN),
          flag: (m.flags[systemId] as { testCard: Card["flag"] }).testCard,
        })),
    { actorId, systemId: SYSTEM_ID },
  );
}

async function itemCardCount(page: Page, actorId: string): Promise<number> {
  return page.evaluate(
    ({ actorId, systemId }) => game.messages.contents.filter((m) => ((m.flags[systemId] as { itemCard?: { actorUuid: string } } | undefined)?.itemCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`)).length,
    { actorId, systemId: SYSTEM_ID },
  );
}

async function deleteCards(page: Page, actorId: string): Promise<void> {
  await page.evaluate(
    async ({ actorId, systemId }) => {
      const stale = game.messages.contents.filter((m) => {
        const flags = m.flags[systemId] as { testCard?: { actorUuid: string }; itemCard?: { actorUuid: string } } | undefined;
        const owner = flags?.testCard?.actorUuid ?? flags?.itemCard?.actorUuid;
        // Its own alone: a test running beside this one deletes its Actor
        // and still counts that Actor's cards.
        return owner !== undefined && owner.endsWith(`Actor.${actorId}`);
      });
      for (const message of stale) await message.delete();
    },
    { actorId, systemId: SYSTEM_ID },
  );
}

// What a Test must never touch: the Actor and its Items, as stored.
async function stored(page: Page, actorId: string): Promise<string> {
  return page.evaluate((actorId) => {
    const { _stats, ...actor } = game.actors.get(actorId)!.toObject() as Record<string, unknown>;
    const items = (actor["items"] as Record<string, unknown>[]).map(({ _stats, ...item }) => item);
    return JSON.stringify({ ...actor, items });
  }, actorId);
}

// The next 1d100s show these faces, in order: core maps a uniform u to
// ceil((1 - u) × 100). Anything rolled past the list is random again.
async function fixDice(page: Page, faces: number[]): Promise<void> {
  await page.evaluate((faces) => {
    const holder = window as unknown as { originalUniform?: () => number };
    holder.originalUniform ??= CONFIG.Dice.randomUniform;
    const queue = [...faces];
    CONFIG.Dice.randomUniform = () => {
      const face = queue.shift();
      return face === undefined ? holder.originalUniform!() : 1 - (face - 0.5) / 100;
    };
  }, faces);
}

async function restoreDice(page: Page): Promise<void> {
  await page.evaluate(() => {
    const holder = window as unknown as { originalUniform?: () => number };
    if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
  });
}

async function setMessageMode(page: Page, mode: string): Promise<void> {
  await page.evaluate((mode) => game.settings.set("core", "messageMode", mode), mode);
}

function tab(sheet: ReturnType<Page["locator"]>, id: string) {
  return sheet.locator(`[role="tab"][data-group="primary"][data-tab="${id}"]`);
}

function testControl(sheet: ReturnType<Page["locator"]>, kind: string, id: string) {
  return sheet.locator(`.tab.active[data-group="primary"] [data-action="rollTest"][data-test-kind="${kind}"][data-test-id="${id}"]`).first();
}

// A reminder whose text reads like a number, and a Modifier.
const EAGLE = [
  { id: "eagle", enabled: true, target: "perTests", value: "+10 when calm.", modifier: null, source: { id: "", name: "" } },
  { id: "visual", enabled: true, target: "perTests", value: "Visual", modifier: 10, source: { id: "", name: "" } },
];

async function setup(page: Page, lane: number) {
  const { actorId } = await resetFixtures(page, lane);
  await deleteCards(page, actorId);
  await page.evaluate(async ({ actorId, EAGLE }) => {
    const actor = game.actors.get(actorId)!;
    const values: Record<string, number> = { int: 33, per: 59, agi: 74, cha: 9, wfm: 53 };
    await actor.createEmbeddedDocuments("Item", [
      {
        name: "Human",
        type: "race",
        system: { active: true, baseCharacteristics: Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, values[id] ?? 40])), baseMythicCharacteristics: { str: null, tou: null, agi: 3 }, baseSize: "normal", bodyLocations: {} },
      },
      { name: "Eagle Eye", type: "trait", system: { changes: { computed: [], conditional: EAGLE } } },
    ]);
    const skill = (name: string, training: string, characteristics: string[]) => ({ name, difficulty: "basic", type: [], training, characteristic: characteristics[0], characteristics, pinned: false, description: "" });
    await actor.update({
      "system.skills.investigation": { ...skill("Investigation", "plus20", ["int", "per", "cha"]), description: "<p>Finding what's hidden.</p>" },
      "system.skills.evasion": skill("Evasion", "plus10", ["agi", "wfm"]),
      "system.educations.bartering": { name: "Bartering", difficulty: "basic", training: "plus5", selected: "investigation", characteristics: [], skills: [{ identifier: "investigation", name: "Investigation" }], cost: { plus5: 0, plus10: 0 }, pinned: false, description: "" },
    });
  }, { actorId, EAGLE });
  await page.evaluate(async () => {
    ui.sidebar.expand();
    await ui.sidebar.changeTab("chat", "primary");
  });
  return { actorId };
}

test("Click opens the Test dialog and Roll posts one card of native Rolls; Shift + Click rolls at once; nothing on the Actor changes", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await setup(page, fixtureLane);
  await setMessageMode(page, "public");
  const dialog = page.locator(".dos100-test-dialog-window");
  const expectCards = async (count: number) => expect.poll(async () => (await cards(page, actorId)).length).toBe(count);
  try {
    const before = await stored(page, actorId);
    const sheetId = await openPcSheet(page, actorId);
    const sheet = page.locator(`#${sheetId}`);
    await tab(sheet, "skills").click();

    // Investigation: INT 33 + 20 = 53, Situational focused; Enter rolls a
    // 32, once, and the dialog closes.
    await fixDice(page, [32]);
    await testControl(sheet, "skill", "investigation").click();
    await expect(dialog).toHaveCount(1);
    await expect(dialog.locator("output[data-test-target]")).toHaveText("53");
    expect(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name)).toBe("situational");
    // A second click raises the open dialog instead of opening another.
    await testControl(sheet, "skill", "investigation").click();
    await expect(dialog).toHaveCount(1);
    await dialog.locator("input[name='situational']").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expectCards(1);
    await expect(dialog).toHaveCount(0);
    await page.waitForTimeout(300);
    await expectCards(1);
    let posted = await cards(page, actorId);
    expect(posted[0]!.rolls).toEqual([32]);
    expect(posted[0]!.speaker.actor).toBe(actorId);
    expect(posted[0]!.whisper).toEqual([]);
    expect(posted[0]!.flag).toMatchObject({ entry: { kind: "skill", identifier: "investigation" }, count: 1 });
    // The flag is provenance only; the results are the card and its Rolls.
    // (An Actor's random id may hold any digits.)
    expect(JSON.stringify(posted[0]!.flag).replaceAll(actorId, "")).not.toContain("32");

    // Bartering defaults to its selected route: 53 + 5 = 58. Test Using
    // Intellect is 33 + 5 = 38. Cancel posts nothing.
    await testControl(sheet, "education", "bartering").click();
    await expect(dialog.locator("output[data-test-target]")).toHaveText("58");
    await dialog.getByLabel("Test Using").selectOption({ label: "Intellect" });
    await expect(dialog.locator("output[data-test-target]")).toHaveText("38");
    await expect(dialog.locator("[data-test-basis]")).toHaveText("INT + Bartering");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);

    // Nine Evasions: AGI 74 + 10, step -10 → 84 … 4. A rejected count or a
    // positive step disables Roll and Enter does nothing.
    await fixDice(page, [58, 76, 64, 1, 71, 32, 100, 9, 52]);
    await testControl(sheet, "skill", "evasion").click();
    await expect(dialog.locator("output[data-test-target]")).toHaveText("84");
    const count = dialog.getByLabel("Tests");
    await count.fill("0");
    await expect(dialog.locator("[data-test-roll]")).toBeDisabled();
    await expect(count).toHaveAttribute("aria-invalid", "true");
    await count.press("Enter");
    await count.fill("9");
    const step = dialog.getByLabel("Stacking Penalty");
    await step.fill("5");
    await expect(dialog.locator("[data-test-roll]")).toBeDisabled();
    // A lone sign mid-typing survives (the form isn't rerendered).
    await step.fill("");
    await step.pressSequentially("-");
    await expect(dialog.locator("[data-test-roll]")).toBeDisabled();
    await step.pressSequentially("10");
    await expect(step).toHaveValue("-10");
    await expect(dialog.locator("[data-test-caption]")).toHaveText("First Target");
    await expect(dialog.locator("[data-test-sequence]")).toHaveText("84 · 74 · 64 · 54 · 44 · 34 · 24 · 14 · 4");
    await expectCards(1);
    await dialog.getByRole("button", { name: "Roll 9 Tests" }).click();
    await expectCards(2);
    posted = await cards(page, actorId);
    expect(posted[1]!.rolls).toEqual([58, 76, 64, 1, 71, 32, 100, 9, 52]);
    expect(posted[1]!.flag.count).toBe(9);

    // Shift + Click: one Test at once, fresh defaults, no dialog.
    await fixDice(page, [53]);
    await testControl(sheet, "skill", "investigation").click({ modifiers: ["Shift"] });
    await expectCards(3);
    await expect(dialog).toHaveCount(0);
    expect((await cards(page, actorId))[2]!.rolls).toEqual([53]);

    // The Dashboard's Characteristic: AGI 74, Characteristic fixed. The
    // book on a Skill still posts its description (Phase 19.1).
    await tab(sheet, "dashboard").click();
    await testControl(sheet, "characteristic", "agi").click();
    await expect(dialog.locator("output[data-test-target]")).toHaveText("74");
    await expect(dialog.getByLabel("Characteristic")).toBeDisabled();
    await expect(dialog.getByLabel("Apply Mythic AGI (3)")).toBeVisible();
    // The Target's breakdown on focus; the first Escape dismisses it, the
    // next closes the dialog. From a field, one Escape closes it.
    await dialog.locator("output[data-test-target]").focus();
    await expect(page.locator("#tooltip")).toContainText("Agility");
    await page.keyboard.press("Escape");
    await expect(page.locator("#tooltip")).toBeHidden();
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await testControl(sheet, "characteristic", "agi").click();
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await tab(sheet, "skills").click();
    const books = await itemCardCount(page, actorId);
    await sheet.getByRole("button", { name: "Post Investigation to Chat" }).click();
    await expect.poll(() => itemCardCount(page, actorId)).toBe(books + 1);

    // Conditionals: PER 59. The keyboard toggles one in place; the breakdown
    // names its source alone; an edit behind the dialog re-prices it with a
    // notice, and one that removes it leaves it off when it comes back.
    const eagle = (conditional: object[]) =>
      page.evaluate(async ({ actorId, conditional }) => void (await game.actors.get(actorId)!.items.getName("Eagle Eye")!.update({ "system.changes.conditional": conditional })), { actorId, conditional });
    const target = dialog.locator("output[data-test-target]");
    const visual = dialog.getByRole("checkbox", { name: "Eagle Eye · Visual" });
    await tab(sheet, "dashboard").click();
    await testControl(sheet, "characteristic", "per").click();
    await expect(target).toHaveText("59");
    await expect(dialog.locator("[data-test-notes] li")).toHaveCount(2);
    await visual.focus();
    await page.keyboard.press("Space");
    await expect(target).toHaveText("69");
    await expect(visual).toBeFocused();
    expect(await target.getAttribute("data-tooltip-html")).toMatch(/Eagle Eye.*\+10/);
    expect(await target.getAttribute("data-tooltip-html")).not.toContain("Visual");
    await eagle(EAGLE.map((row) => (row.id === "visual" ? { ...row, modifier: 15 } : row)));
    await expect(target).toHaveText("74");
    await expect(dialog.locator("[data-test-notice]")).toBeVisible();
    await eagle(EAGLE.slice(0, 1));
    await expect(target).toHaveText("59");
    await eagle(EAGLE);
    await expect(visual).not.toBeChecked();
    await expect(target).toHaveText("59");
    // Rolled with it, by its text: 46 against 69. The next opening and
    // Shift + Click start with none.
    await fixDice(page, [46, 46]);
    await dialog.locator("[data-test-notes] label").click();
    await expect(target).toHaveText("69");
    await dialog.getByRole("button", { name: "Roll Test" }).click();
    await expectCards(4);
    await testControl(sheet, "characteristic", "per").click();
    await expect(visual).not.toBeChecked();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await testControl(sheet, "characteristic", "per").click({ modifiers: ["Shift"] });
    await expectCards(5);
    const [chosen, quick] = (await cards(page, actorId)).slice(3);
    const posted3 = (id: string) => page.locator(`#chat [data-message-id="${id}"] details.dos100-test-card`);
    await expect(posted3(chosen!.id).locator(".dos100-test-card-score")).toContainText("69");
    await expect(posted3(chosen!.id).locator("[data-conditional]")).toHaveText("Eagle Eye · Visual +10");
    await expect(posted3(quick!.id).locator(".dos100-test-card-score")).toContainText("59");
    await expect(posted3(quick!.id).locator("[data-conditional]")).toHaveCount(0);
    expect(JSON.stringify(chosen!.flag)).not.toContain("eagle");
    await tab(sheet, "skills").click();

    // Live changes reach an open dialog: retraining refreshes the target
    // with a notice; a removed Education is cleared, never swapped; a
    // removed Skill closes its dialog.
    await testControl(sheet, "skill", "investigation").click();
    await dialog.getByLabel("Education").selectOption({ label: "Bartering (+5)" });
    await expect(dialog.locator("output[data-test-target]")).toHaveText("58");
    await page.evaluate((actorId) => game.actors.get(actorId)!.update({ "system.skills.investigation.training": "plus10" }), actorId);
    await expect(dialog.locator("output[data-test-target]")).toHaveText("48");
    await expect(dialog.locator("[data-test-notice]")).toBeVisible();
    await page.evaluate((actorId) => game.actors.get(actorId)!.update({ "system.educations": { bartering: new foundry.data.operators.ForcedDeletion() } }), actorId);
    await expect(dialog.getByLabel("Education")).toHaveValue("");
    await expect(dialog.locator("output[data-test-target]")).toHaveText("43");
    await page.evaluate((actorId) => game.actors.get(actorId)!.update({ "system.skills": { investigation: new foundry.data.operators.ForcedDeletion() } }), actorId);
    await expect(dialog).toHaveCount(0);
    await expectCards(5);

    // Each control rolls once after rerenders (one delegated handler).
    await rerenderPcSheet(page, actorId);
    await rerenderPcSheet(page, actorId);
    await testControl(sheet, "skill", "evasion").click({ modifiers: ["Shift"] });
    await expectCards(6);
    await page.waitForTimeout(300);
    await expectCards(6);
    await page.evaluate((sheetId) => foundry.applications.instances.get(sheetId)?.close(), sheetId);

    // In the log: the nine-row card; a Roll's breakdown on focus and on
    // tap, closed by Escape; the header collapses it.
    const card = page.locator(`#chat [data-message-id="${posted[1]!.id}"] details.dos100-test-card`);
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator("tbody tr")).toHaveCount(9);
    await expect(card.locator("[data-test-row='4'] td").nth(3)).toHaveText("Critical Success");
    await expect(card.locator("[data-test-row='4'] td").nth(4)).toHaveText("7 DoS");
    await expect(card.locator(".dos100-test-card-totals")).toContainText("5 Successes");
    await expect(card.locator(".dos100-test-card-totals")).toContainText("4 Failures");
    await expect(card.locator(".inline-roll, .dice-roll")).toHaveCount(0);
    const tooltip = page.locator("#tooltip");
    const target9 = card.locator("[data-test-row='9'] [aria-label='Target 4']");
    // Off the card: a pointer resting on another row shows that row's.
    await page.mouse.move(0, 0);
    await target9.focus();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("-80");
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await card.locator("[data-test-row='4'] [aria-label='Roll 01']").click();
    await expect(tooltip).toContainText("01 always succeeds critically");
    await card.locator("> summary").click();
    await expect(card).not.toHaveAttribute("open", "");
    await card.locator("> summary").click();
    await expect(card).toHaveAttribute("open", "");

    // A snapshot: the Skill changed and is gone, yet a fresh render of the
    // single card shows what was rolled.
    await page.evaluate((id) => ui.chat.updateMessage(game.messages.get(id)!), posted[0]!.id);
    const first = page.locator(`#chat [data-message-id="${posted[0]!.id}"] details.dos100-test-card`);
    await expect(first.locator("> summary strong")).toHaveText("Investigation Test");
    await expect(first.locator(".dos100-test-card-score")).toContainText("53");
    await expect(first.locator("[data-test-outcome]")).toContainText("2 DoS");

    // Nothing was written but the edits this test made itself.
    const after = JSON.parse(await stored(page, actorId)) as { system: Record<string, unknown> };
    const expected = JSON.parse(before) as { system: { skills: Record<string, unknown>; educations: Record<string, unknown> } };
    delete expected.system.skills["investigation"];
    delete expected.system.educations["bartering"];
    expect(after).toEqual(expected);

    // Its Item gone, the card still explains what was applied.
    await page.evaluate(async ({ actorId, id }) => {
      await game.actors.get(actorId)!.items.getName("Eagle Eye")!.delete();
      await ui.chat.updateMessage(game.messages.get(id)!);
    }, { actorId, id: chosen!.id });
    expect(await posted3(chosen!.id).getByRole("button", { name: "Target 69" }).getAttribute("data-tooltip-html")).toMatch(/Eagle Eye.*\+10/);
  } finally {
    await restoreDice(page);
    await deleteCards(page, actorId);
  }
});

test("a dialog whose Actor or Token is gone rolls nothing, and closing it while a Roll is pending never contradicts what posts", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await setup(page, fixtureLane);
  await setMessageMode(page, "public");
  const dialog = page.locator(".dos100-test-dialog-window");
  const notifications = page.locator("#notifications");
  const expectCards = async (count: number) => expect.poll(async () => (await cards(page, actorId)).length).toBe(count);
  // Counts every die face drawn, and lets the test hold the dice or the
  // message open until it releases them, or make the message fail.
  await page.evaluate(() => {
    type Gate = { promise: Promise<void>; release: () => void } | null;
    const state = window as unknown as { faces: number; diceGate: Gate; createGate: Gate; failCreate: boolean; uniform?: () => number; evaluate?: unknown; create?: unknown };
    const gate = (): NonNullable<Gate> => {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => (release = resolve));
      return { promise, release };
    };
    (window as unknown as { makeGate: typeof gate }).makeGate = gate;
    state.faces = 0;
    state.diceGate = null;
    state.createGate = null;
    state.failCreate = false;
    state.uniform = CONFIG.Dice.randomUniform;
    CONFIG.Dice.randomUniform = () => {
      state.faces += 1;
      return state.uniform!();
    };
    const roll = (globalThis as unknown as { Roll: { prototype: { evaluate: (...args: unknown[]) => Promise<unknown> } } }).Roll.prototype;
    const original = roll.evaluate;
    state.evaluate = original;
    roll.evaluate = async function (this: unknown, ...args: unknown[]) {
      if (state.diceGate) await state.diceGate.promise;
      return original.apply(this, args);
    };
    const messages = (globalThis as unknown as { ChatMessage: { implementation: { create: (...args: unknown[]) => Promise<unknown> } } }).ChatMessage.implementation;
    const create = messages.create;
    state.create = create;
    messages.create = async function (this: unknown, ...args: unknown[]) {
      if (state.createGate) await state.createGate.promise;
      if (state.failCreate) {
        state.failCreate = false;
        throw new Error("E2E: message creation refused");
      }
      return create.apply(this, args);
    };
  });
  const faces = () => page.evaluate(() => (window as unknown as { faces: number }).faces);
  const hold = (which: "diceGate" | "createGate") =>
    page.evaluate((which) => {
      const state = window as unknown as Record<string, unknown> & { makeGate: () => unknown };
      state[which] = state.makeGate();
    }, which);
  const release = (which: "diceGate" | "createGate") =>
    page.evaluate((which) => {
      const state = window as unknown as Record<string, { release: () => void } | null>;
      state[which]?.release();
      state[which] = null;
    }, which);
  // A Scene per Token: without a canvas (session.ts) core can't delete a
  // single Token, so the doomed one goes with its Scene.
  const scenes = await page.evaluate(
    async ({ actorId, systemId, lane }) => {
      for (const scene of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await scene.delete();
      const ids: Record<string, string> = {};
      for (const name of ["Doomed", "Swapped"]) {
        const scene = (await Scene.create({ name: `[E2E] ${name}`, flags: { [systemId]: { e2eLane: lane } } }))!;
        await scene.createEmbeddedDocuments("Token", [{ name, actorId, actorLink: false, x: 100, y: 100 }]);
        ids[name] = scene.id;
      }
      return ids as { Doomed: string; Swapped: string };
    },
    { actorId, systemId: SYSTEM_ID, lane: fixtureLane },
  );
  try {
    const sheetId = await openPcSheet(page, actorId);
    const sheet = page.locator(`#${sheetId}`);
    await tab(sheet, "skills").click();

    // Cancel while the dice are held: the prompt answers false and,
    // released, nothing posts.
    await hold("diceGate");
    await testControl(sheet, "skill", "investigation").click();
    await dialog.locator("[data-test-roll]").click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    // The entry opens afresh meanwhile.
    await testControl(sheet, "skill", "investigation").click();
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await release("diceGate");
    await page.waitForTimeout(400);
    await expectCards(0);

    // Close requests while the message is being written are held: it
    // posts once, then the dialog closes as rolled.
    await hold("createGate");
    await testControl(sheet, "skill", "investigation").click();
    await dialog.locator("[data-test-roll]").click();
    await expect.poll(faces).toBeGreaterThan(0);
    await page.waitForTimeout(200);
    await dialog.getByLabel("Situational Modifier").focus();
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(1);
    await release("createGate");
    await expectCards(1);
    await expect(dialog).toHaveCount(0);

    // A failed post keeps the dialog and its inputs, posts nothing, and
    // the next Roll works. (The failure it logs is this test's own,
    // dropped here so only an unexpected error fails the run.)
    await page.evaluate(() => {
      const state = window as unknown as { failCreate: boolean; consoleError?: typeof console.error };
      state.failCreate = true;
      state.consoleError = console.error;
      console.error = (...args: unknown[]) => {
        if (String(args[1] ?? "").includes("E2E: message creation refused")) return;
        state.consoleError!(...args);
      };
    });
    await testControl(sheet, "skill", "investigation").click();
    await dialog.getByLabel("Situational Modifier").fill("-5");
    await dialog.locator("[data-test-roll]").click();
    await expect(notifications).toContainText("The Test couldn't be posted.");
    await expect(dialog).toHaveCount(1);
    await expect(dialog.getByLabel("Situational Modifier")).toHaveValue("-5");
    await expect(dialog.locator("[data-test-roll]")).toBeEnabled();
    await expectCards(1);
    await page.evaluate(() => {
      const state = window as unknown as { consoleError?: typeof console.error };
      if (state.consoleError) console.error = state.consoleError;
    });
    await dialog.locator("[data-test-roll]").click();
    await expectCards(2);
    await expect(dialog).toHaveCount(0);
    await page.evaluate((id) => foundry.applications.instances.get(id)?.close(), sheetId);
    await page.evaluate(() => ui.notifications.clear());

    // Each source gone with its dialog open: a warning, the dialog
    // closes, no dice, no message. A Token's sheet; the Token deleted.
    const tokenSheet = async (name: "Doomed" | "Swapped") => {
      const ids = await page.evaluate(
        async ({ sceneId, name }) => {
          const token = game.scenes.get(sceneId)!.tokens.find((t) => t.name === name)!;
          await token.actor!.sheet.render(true);
          return { tokenId: token.id, sheetId: token.actor!.sheet.id };
        },
        { sceneId: scenes[name], name },
      );
      const located = page.locator(`#${ids.sheetId}`);
      await tab(located, "skills").click();
      return { ...ids, sheet: located };
    };
    const before = await faces();
    const doomed = await tokenSheet("Doomed");
    await testControl(doomed.sheet, "skill", "evasion").click();
    await expect(dialog).toHaveCount(1);
    await page.evaluate((sceneId) => game.scenes.get(sceneId)!.delete(), scenes.Doomed);
    await expect(dialog).toHaveCount(0);
    await expect(notifications).toContainText("no longer exists");
    await page.evaluate((id) => foundry.applications.instances.get(id)?.close(), doomed.sheetId);

    // The Token given another Actor.
    const swapped = await tokenSheet("Swapped");
    await testControl(swapped.sheet, "skill", "evasion").click();
    await expect(dialog).toHaveCount(1);
    const otherId = await page.evaluate(
      async ({ sceneId, tokenId, systemId, lane }) => {
        const other = (await Actor.create({ name: "[E2E] Other", type: "pc", flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } }))!;
        await game.scenes.get(sceneId)!.tokens.get(tokenId)!.update({ actorId: other.id });
        return other.id;
      },
      { sceneId: scenes.Swapped, tokenId: swapped.tokenId, systemId: SYSTEM_ID, lane: fixtureLane },
    );
    await expect(dialog).toHaveCount(0);
    await page.evaluate((id) => foundry.applications.instances.get(id)?.close(), swapped.sheetId);

    // The world Actor deleted, from its own sheet's dialog.
    const sheet2 = page.locator(`#${await openPcSheet(page, actorId)}`);
    await tab(sheet2, "skills").click();
    await testControl(sheet2, "skill", "evasion").click();
    await expect(dialog).toHaveCount(1);
    await page.evaluate(async ({ actorId, otherId }) => {
      await game.actors.get(otherId)?.delete();
      await game.actors.get(actorId)!.delete();
    }, { actorId, otherId });
    await expect(dialog).toHaveCount(0);
    expect(await faces()).toBe(before);
    await expectCards(2);
  } finally {
    await page.evaluate(() => {
      const state = window as unknown as { uniform?: () => number; evaluate?: unknown; create?: unknown };
      if (state.uniform) CONFIG.Dice.randomUniform = state.uniform;
      const g = globalThis as unknown as { Roll: { prototype: { evaluate: unknown } }; ChatMessage: { implementation: { create: unknown } } };
      if (state.evaluate) g.Roll.prototype.evaluate = state.evaluate;
      if (state.create) g.ChatMessage.implementation.create = state.create;
    });
    await deleteCards(page, actorId);
    await page.evaluate(async (ids) => {
      for (const id of ids) await game.scenes.get(id)?.delete();
    }, Object.values(scenes));
  }
});

test("each visibility reaches the right people, from the dialog's choice or the current mode, and speaks as the Token", async ({ foundryPage: page, fixtureLane, browser }) => {
  const { actorId } = await setup(page, fixtureLane);
  const sceneId = await page.evaluate(
    async ({ actorId, systemId, lane }) => {
      for (const scene of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await scene.delete();
      const scene = (await Scene.create({ name: "[E2E] Tests", flags: { [systemId]: { e2eLane: lane } } }))!;
      await scene.createEmbeddedDocuments("Token", [{ name: "PC", actorId, actorLink: false, x: 100, y: 100 }]);
      return scene.id;
    },
    { actorId, systemId: SYSTEM_ID, lane: fixtureLane },
  );
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const errors = collectPageErrors(player.page);
    const gmId = await page.evaluate(() => game.user!.id);
    const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
    await tab(sheet, "skills").click();
    const dialog = page.locator(".dos100-test-dialog-window");

    // The GM rolls in each mode: Visibility opens on the current mode, and
    // the dialog's choice is what's applied.
    await setMessageMode(page, "gm");
    await testControl(sheet, "skill", "evasion").click();
    await expect(dialog.getByLabel("Visibility")).toHaveValue("gm");
    await dialog.getByLabel("Visibility").selectOption("blind");
    await dialog.locator("[data-test-roll]").click();
    await expect.poll(async () => (await cards(page, actorId)).length).toBe(1);
    for (const mode of ["gm", "self", "public"]) {
      await setMessageMode(page, mode);
      await testControl(sheet, "skill", "evasion").click({ modifiers: ["Shift"] });
    }
    await expect.poll(async () => (await cards(page, actorId)).length).toBe(4);
    const [blind, gm, self, open] = await cards(page, actorId);
    expect(blind!.blind).toBe(true);
    expect(blind!.whisper).toContain(gmId);
    expect(gm!.whisper).toContain(gmId);
    expect(gm!.blind).toBe(false);
    expect(self!.whisper).toEqual([gmId]);
    expect(open!.whisper).toEqual([]);
    expect([blind, gm, self, open].every((c) => c!.rolls.length === 1)).toBe(true);

    // An unrelated Player sees the public card and neither the result nor
    // the card of any other: core renders its private-roll stand-in.
    const seen = (client: Page, ids: string[]) =>
      client.evaluate(
        (ids) => ids.map((id) => {
          const m = game.messages.get(id)!;
          return { visible: m.visible, content: m.isContentVisible };
        }),
        ids,
      );
    await expect.poll(() => player.page.evaluate((id) => Boolean(game.messages.get(id)), open!.id)).toBe(true);
    // (A whispered roll is listed for everyone as a private roll; only its
    // content is withheld, as for any native roll.)
    expect(await seen(player.page, [blind!.id, gm!.id, self!.id, open!.id])).toEqual([
      { visible: true, content: false },
      { visible: true, content: false },
      { visible: true, content: false },
      { visible: true, content: true },
    ]);
    await player.page.evaluate(async () => {
      ui.sidebar.expand();
      await ui.sidebar.changeTab("chat", "primary");
    });
    await expect(player.page.locator(`#chat [data-message-id="${open!.id}"] .dos100-test-card`)).toHaveCount(1);
    for (const hidden of [blind!, gm!, self!]) {
      const entry = player.page.locator(`#chat [data-message-id="${hidden.id}"]`);
      await expect(entry).toHaveCount(1);
      await expect(entry.locator(".dos100-test-card")).toHaveCount(0);
      await expect(entry).not.toContainText("Evasion");
    }

    // The Player as roller: owning the Actor, they roll GM and Blind from
    // their own sheet. GM: they and the GM see it. Blind: only the GM sees
    // the result; the roller sees that a roll was made.
    await page.evaluate(async ({ actorId, userId }) => { await game.actors.get(actorId)!.update({ ownership: { [userId]: 3 } }); }, { actorId, userId: player.userId });
    await player.reload();
    const playerSheet = player.page.locator(`#${await openPcSheet(player.page, actorId)}`);
    await tab(playerSheet, "skills").click();
    for (const mode of ["gm", "blind"]) {
      await setMessageMode(player.page, mode);
      await testControl(playerSheet, "skill", "evasion").click({ modifiers: ["Shift"] });
      await expect.poll(async () => (await cards(page, actorId)).length).toBe(mode === "gm" ? 5 : 6);
    }
    const mine = (await cards(page, actorId)).slice(4);
    expect(mine.map((c) => c.author)).toEqual([player.userId, player.userId]);
    expect(mine[1]!.blind).toBe(true);
    const ids = mine.map((c) => c.id);
    // The GM's log can list them before the Player's client has both.
    await expect.poll(() => player.page.evaluate((ids) => ids.every((id) => Boolean(game.messages.get(id))), ids)).toBe(true);
    expect(await seen(player.page, ids)).toEqual([
      { visible: true, content: true },
      { visible: true, content: false },
    ]);
    expect(await seen(page, ids)).toEqual([
      { visible: true, content: true },
      { visible: true, content: true },
    ]);
    // The roller's log shows no result for the blind one.
    await player.page.evaluate(async () => {
      ui.sidebar.expand();
      await ui.sidebar.changeTab("chat", "primary");
    });
    await expect(player.page.locator(`#chat [data-message-id="${ids[1]}"]`)).toHaveCount(1);
    await expect(player.page.locator(`#chat [data-message-id="${ids[0]}"] .dos100-test-card`)).toHaveCount(1);
    await expect(player.page.locator(`#chat [data-message-id="${ids[1]}"] .dos100-test-card`)).toHaveCount(0);
    await setMessageMode(player.page, "public");

    // The unlinked Token's own sheet speaks as that Token.
    const token = await page.evaluate(async (sceneId) => {
      const token = game.scenes.get(sceneId)!.tokens.find((t) => t.name === "PC")!;
      await token.actor!.sheet.render(true);
      return { id: token.id, sheetId: token.actor!.sheet.id };
    }, sceneId);
    const tokenSheet = page.locator(`#${token.sheetId}`);
    await tab(tokenSheet, "skills").click();
    await setMessageMode(page, "public");
    await testControl(tokenSheet, "skill", "evasion").click({ modifiers: ["Shift"] });
    await expect.poll(async () => (await cards(page, actorId)).length).toBe(7);
    expect((await cards(page, actorId))[6]!.speaker).toMatchObject({ token: token.id, scene: sceneId, actor: actorId });
    await page.evaluate((sheetId) => foundry.applications.instances.get(sheetId)?.close(), token.sheetId);
    expect(errors).toEqual([]);
  } finally {
    await player.close();
    await setMessageMode(page, "public");
    await deleteCards(page, actorId);
    await page.evaluate((sceneId) => game.scenes.get(sceneId)?.delete(), sceneId);
  }
});
