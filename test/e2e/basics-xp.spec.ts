// Record → Basics in a live world: purchases and refunds through the
// actual sheet and its dialog (one Actor update for the record and its
// ledger entry; cancel writes nothing; a decision made against state that
// changed meanwhile is refused), selection shared with the Dashboard, and
// two clients racing coordinated XP writes. Rendering is browser-tier
// (pc-sheet-basics.spec.ts); everything here needs Foundry to run.
import { expect, type Page } from "@playwright/test";
import { test } from "./support/diagnostics.js";
import { SYSTEM_ID } from "./support/constants.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { openTab } from "./support/item-sheet.js";
import { openPlayerClient } from "./support/second-client.js";

type Gate = { __arrived?: boolean; __release?: () => void; __plan?: unknown };

const LINEUP = { str: 30, tou: 30, agi: 30, wfr: 30, wfm: 30, int: 40, per: 30, crg: 30, cha: 30, ldr: null };

// A PC with two Races (the first selected, granting two STR advancements;
// Leadership intentionally absent), and one reward on its ledger.
async function basicsActor(page: Page, lane: number, owner: string | null = null): Promise<{ actorId: string; races: string[] }> {
  return page.evaluate(
    async ({ systemId, lane, owner, lineup }) => {
      for (const actor of game.actors.filter((a) => a.getFlag(systemId, "e2eLane") === lane && Boolean(a.getFlag(systemId, "e2eFixture")))) await actor.delete();
      const actor = await Actor.create({
        name: "[E2E] PC",
        type: "pc",
        ...(owner ? { ownership: { [owner]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER } } : {}),
        flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } },
        system: { xp: { ledger: [{ id: "reward0000000000", type: "reward", description: "Session 1", value: 5000, recordedBy: null, worldTime: null, realTime: 0 }] } },
      });
      const body = { bodyLocations: { torso: { type: "torso", label: "Torso", placement: "none", order: 0 } }, baseSize: "normal" };
      await actor!.createEmbeddedDocuments("Item", [
        { name: "[E2E] Spartan", type: "race", system: { active: true, baseCharacteristics: lineup, advances: { str: 2 }, ...body } },
        { name: "[E2E] Human", type: "race", system: { active: false, baseCharacteristics: { ...lineup, ldr: 30 }, ...body } },
      ]);
      // By name: the created Documents aren't returned in a guaranteed order.
      return { actorId: actor!.id, races: [actor!.items.getName("[E2E] Spartan")!.id, actor!.items.getName("[E2E] Human")!.id] };
    },
    { systemId: SYSTEM_ID, lane, owner, lineup: LINEUP },
  );
}

async function system(page: Page, actorId: string) {
  return page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    const source = actor.toObject().system as {
      characteristics: Record<string, { advances: number }>;
      wounds: { value: number; upgrades: number };
      luck: { value: number; purchased: number };
      languages: Record<string, { name: string; xpCost: number }>;
      xp: { ledger: { type: string; description: string; value: number; recordedBy: string | null }[] };
    };
    return {
      strAdvances: source.characteristics.str!.advances,
      wounds: source.wounds,
      luck: source.luck,
      languages: Object.values(source.languages),
      ledger: source.xp.ledger.map(({ type, description, value }) => ({ type, description, value })),
      recordedBy: source.xp.ledger.at(-1)?.recordedBy ?? null,
    };
  }, actorId);
}

test("Basics purchases and refunds through the sheet: one write each with its ledger entry, cancel writes nothing, a stale decision is refused", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId, races } = await basicsActor(page, fixtureLane);
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  await openTab(sheet, "record");
  const basics = sheet.locator('[data-tab="basics"]');
  const dialog = page.locator(".ability-acquisition-dialog");
  const strPlus = basics.locator('[data-advance-control="characteristic-str"] [data-xp-direction="purchase"]');
  const strMinus = basics.locator('[data-advance-control="characteristic-str"] [data-xp-direction="refund"]');
  // A closing dialog lingers through its transition: wait it out of the
  // DOM so the next one's locator matches only itself.
  const confirm = async () => {
    await dialog.locator('button[data-action="confirm"]').click();
    await expect(dialog).toHaveCount(0);
  };

  // Leadership is absent: no row. Two STR advancements are granted.
  await expect(basics.locator('[data-basics-row="ordinary-ldr"]')).toHaveCount(0);
  await expect(basics.locator('[data-advance-control="characteristic-str"] .dos100-pip.filled')).toHaveCount(2);
  await expect(strMinus).toBeDisabled();

  // Cancel writes nothing.
  await strPlus.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("800");
  await expect(dialog).not.toContainText("Standard cost");
  await dialog.locator('button[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  expect((await system(page, actorId)).ledger).toHaveLength(1);

  // The third tier (two granted), at an edited amount: count and entry together.
  await strPlus.click();
  await dialog.locator('input[name="amount"]').fill("750");
  await confirm();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await system(page, actorId)).strAdvances).toBe(1);
  let state = await system(page, actorId);
  expect(state.ledger).toEqual([
    { type: "reward", description: "Session 1", value: 5000 },
    { type: "purchase", description: "Strength: advancement 3 (Intermediate)", value: 750 },
  ]);
  expect(state.recordedBy).toBe(await page.evaluate(() => game.user!.id));
  await expect(basics.locator('[data-basics-row="ordinary-str"] td').nth(3)).toHaveText("45");

  // A refund defaults to the removed tier's cost.
  await strMinus.click();
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("800");
  await expect(dialog).not.toContainText("Standard refund");
  await confirm();
  await expect.poll(async () => (await system(page, actorId)).strAdvances).toBe(0);
  expect((await system(page, actorId)).ledger.at(-1)).toEqual({ type: "refund", description: "Strength: advancement 3 (Intermediate)", value: 800 });

  // A decision made while the Actor changed underneath it is refused.
  await strPlus.click();
  await expect(dialog).toBeVisible();
  await page.evaluate((actorId) => game.actors.get(actorId)!.update({ "system.characteristics.str.advances": 2 }), actorId);
  await confirm();
  await expect(page.locator("#notifications")).toContainText("changed while you decided");
  state = await system(page, actorId);
  expect(state.strAdvances).toBe(2);
  expect(state.ledger).toHaveLength(3);
  await page.evaluate((actorId) => game.actors.get(actorId)!.update({ "system.characteristics.str.advances": 0 }), actorId);

  // Upgrades raise maxima only: current Wounds and Luck are untouched.
  const before = await system(page, actorId);
  await basics.locator('[data-advance-control="wounds"] [data-xp-direction="purchase"]').click();
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("500");
  await confirm();
  await basics.locator('[data-advance-control="luck"] [data-xp-direction="purchase"]').click();
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("1500");
  await confirm();
  await expect.poll(async () => (await system(page, actorId)).luck.purchased).toBe(1);
  state = await system(page, actorId);
  expect(state.wounds).toEqual({ ...before.wounds, upgrades: 1 });
  expect(state.luck.value).toBe(before.luck.value);
  expect(state.ledger.slice(-2).map((e) => e.description)).toEqual(["Wound Upgrade: Iron", "Luck Upgrade 1"]);

  // Languages: a zero-cost starting Language, a duplicate refused in the
  // dialog, and a removal refunding what was paid.
  await basics.locator('[data-action="acquireLanguage"]').click();
  await dialog.locator('input[name="name"]').fill("Sangheili");
  await dialog.locator('input[name="amount"]').fill("0");
  await confirm();
  await expect(basics.locator("[data-basics-languages] li")).toHaveText(["Sangheili"]);
  await basics.locator('[data-action="acquireLanguage"]').click();
  await dialog.locator('input[name="name"]').fill("  sangheili ");
  await dialog.locator('button[data-action="confirm"]').click({ noWaitAfter: true });
  await expect(page.locator("#notifications")).toContainText("already knows");
  await expect(dialog).toBeVisible();
  await dialog.locator('button[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  // The limit is the INT modifier (4); the free Language takes a slot.
  await expect(basics.getByLabel("Language Limit")).toHaveText("4");
  await basics.getByRole("button", { name: "Remove Sangheili" }).click();
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("0");
  await confirm();
  await expect(basics.locator("[data-basics-languages] li")).toHaveCount(0);
  state = await system(page, actorId);
  expect(state.languages).toEqual([]);
  expect(state.ledger.slice(-2)).toEqual([
    { type: "purchase", description: "Language: Sangheili", value: 0 },
    { type: "refund", description: "Language: Sangheili", value: 0 },
  ]);

  // Selecting from Basics is the Dashboard's selection: Human has Leadership.
  await basics.getByRole("radio", { name: "Select [E2E] Human as the Race" }).check();
  await expect(basics.locator('[data-basics-row="ordinary-ldr"]')).toHaveCount(1);
  await openTab(sheet, "dashboard");
  await expect(sheet.locator('select[data-composition-select="race"]')).toHaveValue(races[1]!);
  await sheet.locator('select[data-composition-select="race"]').selectOption("");
  await openTab(sheet, "record");
  await expect(basics.locator('[data-basics-composition="race"] input[value=""]')).toBeChecked();
  // No selection is not an acquisition: the ledger didn't move.
  expect((await system(page, actorId)).ledger).toHaveLength(state.ledger.length);
  await page.evaluate((sheetId) => foundry.applications.instances.get(sheetId)?.close(), sheetId);
});

test("two clients' XP writes: the executor serializes them, a stale purchase is refused, and concurrent entries are both kept", async ({ foundryPage: gm, fixtureLane, browser }) => {
  test.setTimeout(120_000);
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const { actorId } = await basicsActor(gm, fixtureLane, player.userId);
    await player.page.waitForFunction((actorId) => Boolean(game.actors.get(actorId)?.items.getName("[E2E] Spartan")), actorId);
    const plan = (page: Page, op: object, description: string) =>
      page.evaluate(
        ({ actorId, op, description }) => {
          const result = game.dos100.xp.plan(game.actors.get(actorId)!, op, 800, description);
          if (!result.ok) throw new Error(result.error?.reason);
          (window as unknown as Gate).__plan = result.value;
        },
        { actorId, op, description },
      );
    const submit = (page: Page) => page.evaluate((actorId) => game.dos100.xp.submit(game.actors.get(actorId)!, (window as unknown as Gate).__plan), actorId);

    // Both decide to buy STR's third tier from the same state: one lands,
    // the other is stale, and the count rises once.
    const str = { kind: "characteristic", id: "str", direction: "purchase" };
    await plan(gm, str, "GM's purchase");
    await plan(player.page, str, "Player's purchase");
    const results = await Promise.all([submit(gm), submit(player.page)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)?.error?.reason).toBe("stale");
    await expect.poll(async () => (await system(player.page, actorId)).strAdvances).toBe(1);
    expect((await system(gm, actorId)).ledger).toHaveLength(2);

    // Different records at once, with the GM's write held at the executor
    // until the player's has queued behind it: both land, and the ledger
    // keeps both entries (each is appended to the ledger as it then is).
    await gm.evaluate(() => {
      const gate = window as unknown as Gate;
      gate.__arrived = false;
      const held = new Promise<void>((resolve) => (gate.__release = resolve));
      game.dos100.xp.testing.setCommitBarrier(async () => {
        if (gate.__arrived) return;
        gate.__arrived = true;
        await held;
      });
    });
    await plan(gm, { kind: "wounds", direction: "purchase" }, "Wounds");
    await plan(player.page, { kind: "luck", direction: "purchase" }, "Luck");
    const gmWrite = submit(gm);
    await gm.waitForFunction(() => (window as unknown as Gate).__arrived === true);
    const playerWrite = submit(player.page);
    await gm.evaluate(() => (window as unknown as Gate).__release!());
    expect((await Promise.all([gmWrite, playerWrite])).map((r) => r.ok)).toEqual([true, true]);
    await expect.poll(async () => (await system(gm, actorId)).ledger.map((e) => e.description).slice(-2)).toEqual(["Wounds", "Luck"]);
    const final = await system(gm, actorId);
    expect([final.wounds.upgrades, final.luck.purchased]).toEqual([1, 1]);

    // The sheet's other XP writers go through the same queue: with a
    // Basics purchase held at the executor, the player records a manual
    // reward and a paid Skill training change through their dialogs. Both
    // queue behind it (counted as they reach the GM's handler), and every
    // entry and record survives the release.
    await gm.evaluate(
      ({ actorId, skill }) => game.actors.get(actorId)!.update({ "system.skills.survival": skill }),
      { actorId, skill: { name: "Survival", difficulty: "basic", type: [], training: "trained", characteristic: "per", characteristics: ["per"], pinned: false, description: "", cost: { trained: 0, plus10: 100, plus20: 200 } } },
    );
    await gm.evaluate(() => {
      const gate = window as unknown as Gate & { __queued?: number };
      gate.__arrived = false;
      gate.__queued = 0;
      const held = new Promise<void>((resolve) => (gate.__release = resolve));
      game.dos100.xp.testing.setCommitBarrier(async () => {
        if (gate.__arrived) return;
        gate.__arrived = true;
        await held;
      });
      const queries = (globalThis as unknown as { CONFIG: { queries: Record<string, (data: unknown, context: unknown) => unknown> } }).CONFIG.queries;
      const original = queries["dos100.commitXpOperation"]!;
      queries["dos100.commitXpOperation"] = (data, context) => {
        gate.__queued = (gate.__queued ?? 0) + 1;
        return original(data, context);
      };
      (gate as unknown as { __restore: () => void }).__restore = () => (queries["dos100.commitXpOperation"] = original);
    });
    await plan(gm, { kind: "characteristic", id: "str", direction: "purchase" }, "Held purchase");
    const heldWrite = submit(gm);
    await gm.waitForFunction(() => (window as unknown as Gate).__arrived === true);

    const playerSheet = player.page.locator(`#${await openPcSheet(player.page, actorId)}`);
    await playerSheet.locator('[role="tab"][data-group="primary"][data-tab="record"]').click();
    await playerSheet.locator('[role="tab"][data-group="record"][data-tab="xp"]').click();
    await playerSheet.locator('.tab[data-group="record"][data-tab="xp"] [data-action="addLedgerTransaction"]').click();
    const ledgerDialog = player.page.locator(".application.ability-acquisition-dialog").last();
    await ledgerDialog.locator('select[name="type"]').selectOption("reward");
    await ledgerDialog.locator('input[name="description"]').fill("Manual reward");
    await ledgerDialog.locator('input[name="value"]').fill("300");
    await ledgerDialog.locator('[data-action="record"]').click();
    await expect(ledgerDialog).toHaveCount(0);
    await playerSheet.locator('[role="tab"][data-group="primary"][data-tab="skills"]').click();
    await playerSheet.locator('select[name="system.skills.survival.training"]').selectOption("plus10");
    const trainingDialog = player.page.locator(".ability-acquisition-dialog");
    await trainingDialog.locator('input[name="xpAmount"]').fill("100");
    await trainingDialog.locator('button[data-action="record"]').click();
    await expect(trainingDialog).toHaveCount(0);

    // Neither has landed while the purchase is held; both are queued.
    await gm.waitForFunction(() => (window as unknown as { __queued?: number }).__queued === 2);
    expect((await system(gm, actorId)).ledger.map((e) => e.description)).not.toContain("Manual reward");
    await gm.evaluate(() => (window as unknown as Gate).__release!());
    expect((await heldWrite).ok).toBe(true);
    await expect
      .poll(async () => (await system(gm, actorId)).ledger.map((e) => e.description).slice(-3))
      .toEqual(["Held purchase", "Manual reward", "Survival: Trained → +10"]);
    const skill = await gm.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system as { skills: Record<string, { training: string }> }).skills.survival!.training, actorId);
    expect(skill).toBe("plus10");
    expect((await system(gm, actorId)).strAdvances).toBe(2);

    // Ledger rows (Phase 18-R review) share that queue and apply to the
    // ledger as it is at their turn. With the GM's next purchase held at
    // the executor, the player deletes two different XP rows (one twice)
    // and a Finance row, and the GM records income: all queue behind the
    // purchase, and on release no entry is lost and none deleted returns.
    const ids = (page: Page) =>
      page.evaluate((actorId) => {
        const source = game.actors.get(actorId)!.toObject().system as { xp: { ledger: { id: string; description: string }[] }; finances: { ledger: { id: string; description: string }[] } };
        return { xp: source.xp.ledger.map((e) => e.description), finances: source.finances.ledger.map((e) => e.description), xpIds: Object.fromEntries(source.xp.ledger.map((e) => [e.description, e.id])) };
      }, actorId);
    const row = (id: string, type: string, description: string, value: number) => ({ id, type, description, value, recordedBy: null, worldTime: null, realTime: 0 });
    await gm.evaluate(({ actorId, rows }) => game.actors.get(actorId)!.update({ "system.finances.ledger": rows }), {
      actorId,
      rows: [row("finance000000001", "income", "Pay", 100), row("finance000000002", "purchase", "Rifle", 30)],
    });
    await player.page.waitForFunction((actorId) => (game.actors.get(actorId)!.system as unknown as { finances: { ledger: unknown[] } }).finances.ledger.length === 2, actorId);
    const { xpIds, xp: before } = await ids(gm);
    await gm.evaluate(() => {
      const gate = window as unknown as Gate & { __ledgerQueued?: number; __restoreLedger?: () => void };
      gate.__arrived = false;
      gate.__ledgerQueued = 0;
      const held = new Promise<void>((resolve) => (gate.__release = resolve));
      game.dos100.xp.testing.setCommitBarrier(async () => {
        if (gate.__arrived) return;
        gate.__arrived = true;
        await held;
      });
      const queries = (globalThis as unknown as { CONFIG: { queries: Record<string, (data: unknown, context: unknown) => unknown> } }).CONFIG.queries;
      const original = queries["dos100.commitLedgerOperation"]!;
      queries["dos100.commitLedgerOperation"] = (data, context) => {
        gate.__ledgerQueued = (gate.__ledgerQueued ?? 0) + 1;
        return original(data, context);
      };
      gate.__restoreLedger = () => (queries["dos100.commitLedgerOperation"] = original);
    });
    await plan(gm, { kind: "characteristic", id: "str", direction: "purchase" }, "Racing purchase");
    const racing = submit(gm);
    await gm.waitForFunction(() => (window as unknown as Gate).__arrived === true);
    const deletions = player.page.evaluate(
      ({ actorId, wounds, luck }) => {
        const actor = game.actors.get(actorId)!;
        return Promise.all([
          game.dos100.ledger.submit(actor, { op: "delete", kind: "xp", id: wounds }),
          game.dos100.ledger.submit(actor, { op: "delete", kind: "xp", id: luck }),
          game.dos100.ledger.submit(actor, { op: "delete", kind: "xp", id: luck }),
          game.dos100.ledger.submit(actor, { op: "delete", kind: "finances", id: "finance000000001" }),
        ]);
      },
      { actorId, wounds: xpIds["Wounds"]!, luck: xpIds["Luck"]! },
    );
    await gm.waitForFunction(() => (window as unknown as { __ledgerQueued?: number }).__ledgerQueued === 4);
    const income = gm.evaluate(
      ({ actorId, entry }) => game.dos100.ledger.submit(game.actors.get(actorId)!, { op: "append", kind: "finances", entry }),
      { actorId, entry: row("finance000000003", "income", "Bonus", 50) },
    );
    // Nothing has landed yet: every write waits on the held purchase.
    expect(await ids(gm)).toMatchObject({ finances: ["Pay", "Rifle"] });
    await gm.evaluate(() => (window as unknown as Gate).__release!());
    expect((await racing).ok).toBe(true);
    expect((await deletions).map((r) => r.ok)).toEqual([true, true, true, true]);
    expect((await income).ok).toBe(true);
    const expected = { xp: [...before.filter((d) => d !== "Wounds" && d !== "Luck"), "Racing purchase"], finances: ["Rifle", "Bonus"] };
    expect(expected.xp).toHaveLength(before.length - 1);
    await expect.poll(async () => (await ids(gm)).xp).toEqual(expected.xp);
    expect((await ids(gm)).finances).toEqual(expected.finances);
    // Persisted: the player's client reads the same stored ledgers.
    await expect.poll(async () => {
      const seen = await ids(player.page);
      return { xp: seen.xp, finances: seen.finances };
    }).toEqual(expected);
    expect((await system(gm, actorId)).strAdvances).toBe(3);

    // The other order: a player's deletion held at the executor, with the
    // GM's purchase queued behind it. The deleted row stays deleted and the
    // purchase's entry is appended to the ledger as it then is.
    await gm.evaluate(() => {
      const gate = window as unknown as Gate;
      gate.__arrived = false;
      game.dos100.xp.testing.setCommitBarrier(null);
      const held = new Promise<void>((resolve) => (gate.__release = resolve));
      game.dos100.ledger.testing.setCommitBarrier(async () => {
        if (gate.__arrived) return;
        gate.__arrived = true;
        await held;
      });
    });
    const heldDeletion = player.page.evaluate(
      ({ actorId, id }) => game.dos100.ledger.submit(game.actors.get(actorId)!, { op: "delete", kind: "xp", id }),
      { actorId, id: xpIds["Session 1"]! },
    );
    await gm.waitForFunction(() => (window as unknown as Gate).__arrived === true);
    await plan(gm, { kind: "wounds", direction: "purchase" }, "Queued purchase");
    const queued = submit(gm);
    await gm.evaluate(() => (window as unknown as Gate).__release!());
    expect([(await heldDeletion).ok, (await queued).ok]).toEqual([true, true]);
    await expect.poll(async () => (await ids(gm)).xp).toEqual([...expected.xp.filter((d) => d !== "Session 1"), "Queued purchase"]);
  } finally {
    await gm.evaluate(() => (window as unknown as { __restore?: () => void }).__restore?.()).catch(() => {});
    await gm.evaluate(() => (window as unknown as { __restoreLedger?: () => void }).__restoreLedger?.()).catch(() => {});
    await gm.evaluate(() => game.dos100.ledger.testing.setCommitBarrier(null)).catch(() => {});
    await gm.evaluate(() => game.dos100.xp.testing.setCommitBarrier(null)).catch(() => {});
    await player.close();
  }
});
