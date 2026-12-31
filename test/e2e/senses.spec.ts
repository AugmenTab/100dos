// Senses in a live world: authoring one through the Item sheet's Sense
// Builder, choosing it as the sensory mode on the Dashboard, the prepared token
// following it (no canvas needed: the TokenDocument prepares its own sight
// and detection), and a selection that stops being available cleared at
// the end of the Item operation. Rendering is browser-tier
// (item-sheet-senses.spec.ts, pc-sheet-basics.spec.ts,
// pc-sheet-dashboard.spec.ts).
import { expect, type Page } from "@playwright/test";
import { test } from "./support/diagnostics.js";
import { SYSTEM_ID } from "./support/constants.js";
import { openPcSheet, openPrototypeTokenFromHeader } from "./support/pc-sheet.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";
import { openPlayerClient } from "./support/second-client.js";

const LINEUP = { str: 30, tou: 30, agi: 30, wfr: 30, wfm: 30, int: 30, per: 40, crg: 30, cha: 30, ldr: 30 };

// One at a time: the vision automation test turns the world setting off
// for a moment, which would change what the other tests' tokens prepare.
// No other spec reads a token's prepared vision.
test.describe.configure({ mode: "serial" });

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

test("a Sense authored in the Builder is selected on the Dashboard, drives the token, and a stale selection is cleared", async ({ foundryPage: page, fixtureLane }) => {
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

  // A placed, linked token in a Scene no one is viewing, whose own
  // configuration disables senseAll: it follows the selection below, and
  // its disabled mode stays disabled.
  const placed = await page.evaluate(async ({ actorId, systemId, lane }) => {
    for (const scene of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await scene.delete();
    const scene = await Scene.create({ name: "[E2E] Senses", flags: { [systemId]: { e2eLane: lane } } });
    const [token] = await scene!.createEmbeddedDocuments("Token", [{ name: "PC", actorId, actorLink: true, x: 100, y: 100, sight: { range: 7 }, detectionModes: { senseAll: { enabled: false, range: 5 } } }]);
    return { sceneId: scene!.id, tokenId: token!.id };
  }, { actorId, systemId: SYSTEM_ID, lane: fixtureLane });
  // The placed token as prepared, and as stored.
  const placedState = () =>
    page.evaluate(({ sceneId, tokenId }) => {
      const token = game.scenes.get(sceneId)!.tokens.get(tokenId)!;
      const stored = token.toObject() as { sight: { visionMode: string; range: number }; detectionModes: Record<string, unknown> };
      return {
        prepared: { visionMode: token.sight.visionMode, visionRange: token.sight.range, detectionModes: JSON.parse(JSON.stringify(token.detectionModes)) as Record<string, unknown> },
        stored: { visionMode: stored.sight.visionMode, visionRange: stored.sight.range, detectionModes: stored.detectionModes },
      };
    }, placed);
  const original = await placedState();
  expect(original.prepared).toMatchObject({ visionMode: "basic", visionRange: 7, detectionModes: { senseAll: { enabled: false, range: 5 } } });

  // Select it on the Dashboard, by keyboard: the token's prepared vision
  // and detection follow, and Basics shows it in effect.
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  const senses = sheet.locator('[data-tab="basics"] [data-basics-senses]');
  const mode = sheet.locator('[data-tab="dashboard"]').getByRole("combobox", { name: "Sensory Mode" });
  await expect(sheet.getByRole("combobox", { name: "Sensory Mode" })).toHaveCount(1);
  await mode.focus();
  await page.keyboard.press("ArrowDown");
  await expect(mode.locator("option:checked")).toHaveText("VISR ([E2E] Spartan)");
  await expect.poll(async () => (await state(page, actorId)).selected?.itemId).toBe(raceId);
  await expect(mode).toBeFocused();
  // PER 40 → mod 4 → 20 m.
  expect(await state(page, actorId)).toMatchObject({ visionMode: "lightAmplification", visionRange: 20, senseAll: 12 });
  await expect(senses.locator("li")).not.toHaveClass(/depleted/);
  await expect.poll(async () => (await placedState()).prepared).toMatchObject({ visionMode: "lightAmplification", visionRange: 20, detectionModes: { senseAll: { enabled: false, range: 12 } } });

  // The Sense's range changes: the placed token follows.
  const setDetectionRange = (range: string) =>
    page.evaluate(async ({ actorId, raceId, range }) => {
      const item = game.actors.get(actorId)!.items.get(raceId)!;
      const senses = (item.toObject().system as { senses: { detection: Record<string, unknown>[] }[] }).senses;
      await item.update({ "system.senses": senses.map((sense) => ({ ...sense, detection: sense.detection.map((d) => ({ ...d, range })) })) });
    }, { actorId, raceId, range });
  await setDetectionRange("8");
  await expect.poll(async () => (await placedState()).prepared.detectionModes).toMatchObject({ senseAll: { enabled: false, range: 8 } });

  // Withdrawn (ordinary vision again): the token's own configuration is
  // back, prepared exactly as before, and its stored data never changed.
  await mode.selectOption({ label: "Ordinary Vision" });
  await expect.poll(async () => (await state(page, actorId)).selected).toBeNull();
  await expect.poll(placedState).toEqual(original);

  // Chosen again, at its original range, for what follows.
  await setDetectionRange("12");
  await mode.selectOption({ label: "VISR ([E2E] Spartan)" });
  await expect.poll(async () => (await placedState()).prepared.detectionModes).toMatchObject({ senseAll: { enabled: false, range: 12 } });
  expect((await placedState()).stored).toEqual(original.stored);
  await page.evaluate((sceneId) => game.scenes.get(sceneId)!.delete(), placed.sceneId);

  // Made passive by an Item operation: the selection is stale and cleared; the Sense now works passively.
  await page.evaluate(async ({ actorId, raceId }) => {
    const item = game.actors.get(actorId)!.items.get(raceId)!;
    const senses = (item.toObject().system as { senses: Record<string, unknown>[] }).senses;
    await item.update({ "system.senses": senses.map((sense) => ({ ...sense, activation: "passive" })) });
  }, { actorId, raceId });
  await expect.poll(async () => (await state(page, actorId)).selected).toBeNull();
  expect(await state(page, actorId)).toMatchObject({ visionMode: "lightAmplification", senseAll: 12 });
  await expect(mode).toHaveCount(0);
});

test("system-managed vision follows the world, Actor and token settings, and switching it off restores each token's own", async ({ foundryPage: page, fixtureLane }) => {
  // A passive Sense: darkvision 30 m and full-detail sensing through walls
  // at 12 m, with a Perceptive Range Change and a Conditional Note.
  const { actorId, sceneId, tokens } = await page.evaluate(
    async ({ systemId, lane, lineup }) => {
      for (const actor of game.actors.filter((a) => a.getFlag(systemId, "e2eLane") === lane && Boolean(a.getFlag(systemId, "e2eFixture")))) await actor.delete();
      for (const scene of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await scene.delete();
      const actor = await Actor.create({ name: "[E2E] PC", type: "pc", flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } });
      const body = { bodyLocations: { torso: { type: "torso", label: "Torso", placement: "none", order: 0 } }, baseSize: "normal" };
      const source = { id: "eyes", name: "[E2E] Eyes" };
      const sense = {
        id: "dark",
        name: "Darkvision",
        description: "",
        activation: "passive",
        vision: { mode: "darkvision", range: "30" },
        detection: [{ id: "d1", mode: "general", obstruction: "ignoreWalls", resolution: "full", range: "12" }],
        changes: {
          computed: [{ id: "c1", enabled: true, source, target: "perceptiveRange", mode: "add", formula: "5" }],
          conditional: [{ id: "n1", enabled: true, source, target: "perTests", value: "+10 in darkness" }],
        },
      };
      await actor!.createEmbeddedDocuments("Item", [
        { name: "[E2E] Spartan", type: "race", system: { active: true, baseCharacteristics: lineup, ...body } },
        { name: "[E2E] Eyes", type: "trait", system: { active: true, senses: [sense] } },
      ]);
      const scene = await Scene.create({ name: "[E2E] Vision", flags: { [systemId]: { e2eLane: lane } } });
      const own = { actorId: actor!.id, actorLink: true, x: 100, y: 100, sight: { range: 7 } };
      const placed = await scene!.createEmbeddedDocuments("Token", [
        { ...own, name: "Inherit" },
        { ...own, name: "Custom", flags: { [systemId]: { visionAutomation: "custom" } } },
        { ...own, name: "System", flags: { [systemId]: { visionAutomation: "system" } } },
      ]);
      const id = (name: string) => placed.find((t) => t.name === name)!.id;
      return { actorId: actor!.id, sceneId: scene!.id, tokens: [id("Inherit"), id("Custom"), id("System")] };
    },
    { systemId: SYSTEM_ID, lane: fixtureLane, lineup: LINEUP },
  );
  // Each placed token's prepared vision; stored data never changes.
  const vision = () =>
    page.evaluate(({ sceneId, tokens }) => {
      const scene = game.scenes.get(sceneId)!;
      return tokens.map((id) => {
        const token = scene.tokens.get(id)!;
        return `${token.sight.visionMode} ${token.sight.range} ${token.detectionModes.senseAll?.range ?? "-"}`;
      });
    }, { sceneId, tokens });
  const stored = () => page.evaluate(({ sceneId, tokens }) => tokens.map((id) => JSON.stringify(game.scenes.get(sceneId)!.tokens.get(id)!.toObject())), { sceneId, tokens });
  const managed = "darkvision 30 12";
  const own = "basic 7 -";
  const setWorld = (value: boolean) => page.evaluate(({ systemId, value }) => game.settings.set(systemId, "tokenVisionAutomation", value), { systemId: SYSTEM_ID, value });

  try {
    // Default (Phase 15 behaviour) for an inheriting token; each override as chosen.
    await expect.poll(vision).toEqual([managed, own, managed]);
    const before = await stored();

    // The Actor turns it off: its inheriting token is back to its own configuration; the explicit System token isn't.
    const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
    await openTab(sheet, "settings");
    await sheet.getByRole("checkbox", { name: "System-Managed Token Vision" }).uncheck();
    await expect.poll(() => page.evaluate((actorId) => (game.actors.get(actorId)!.system as { automation: { tokenVision: boolean } }).automation.tokenVision, actorId)).toBe(false);
    await expect.poll(vision).toEqual([own, own, managed]);
    // The character keeps its Senses' Changes and Conditional Notes.
    const mechanics = await page.evaluate((actorId) => {
      const actor = game.actors.get(actorId)!;
      const system = actor.system as { perceptiveRange: { value: number }; conditionalNotes: Record<string, { value: string }[]> };
      return { range: system.perceptiveRange.value, notes: (system.conditionalNotes.perTests ?? []).map((note) => note.value) };
    }, actorId);
    expect(mechanics).toEqual({ range: 85, notes: ["+10 in darkness"] });

    // A token override to System Managed: that token follows its Senses again.
    await page.evaluate(({ sceneId, id, systemId }) => game.scenes.get(sceneId)!.tokens.get(id)!.update({ [`flags.${systemId}.visionAutomation`]: "system" }), { sceneId, id: tokens[0]!, systemId: SYSTEM_ID });
    await expect.poll(vision).toEqual([managed, own, managed]);

    // The world turns it off: every token uses its own configuration; on again, the effective Senses return.
    await setWorld(false);
    await expect.poll(vision).toEqual([own, own, own]);
    await setWorld(true);
    await expect.poll(vision).toEqual([managed, own, managed]);

    // Back to inheriting the Actor (still off), then the Actor on again.
    await page.evaluate(({ sceneId, id, systemId }) => game.scenes.get(sceneId)!.tokens.get(id)!.update({ [`flags.${systemId}.visionAutomation`]: "inherit" }), { sceneId, id: tokens[0]!, systemId: SYSTEM_ID });
    await expect.poll(vision).toEqual([own, own, managed]);
    await sheet.getByRole("checkbox", { name: "System-Managed Token Vision" }).check();
    await expect.poll(vision).toEqual([managed, own, managed]);
    // Only flags changed in storage; vision and detection never did.
    const after = await stored();
    const strip = (json: string) => {
      const { flags: _flags, _stats: _s, ...rest } = JSON.parse(json) as Record<string, unknown>;
      return rest;
    };
    expect(after.map(strip)).toEqual(before.map(strip));

    // Foundry's own Token configuration of a managed token, whose prepared
    // vision (darkvision 30) differs from its stored (basic 7): saving
    // Custom Vision there stores the flag and nothing derived, and the
    // token is back to its own configuration.
    const tokenSheet = page.locator(`#${await page.evaluate(async ({ sceneId, id }) => {
      const token = game.scenes.get(sceneId)!.tokens.get(id)!;
      await token.sheet.render(true);
      return token.sheet.id;
    }, { sceneId, id: tokens[0]! })}`);
    await tokenSheet.locator('nav [data-tab="vision"]').click();
    const tokenOverride = tokenSheet.getByRole("combobox", { name: "Vision Automation" });
    await expect(tokenOverride).toHaveValue("inherit");
    await tokenOverride.selectOption("custom");
    await tokenSheet.locator('button[type="submit"]').click();
    await expect(tokenSheet).toHaveCount(0);
    await expect.poll(vision).toEqual([own, own, managed]);
    // Foundry's form rewrites unrelated fields of its own on any save (the
    // dynamic ring's effects), so only vision and detection are compared.
    const storedVision = async () =>
      (await stored()).map((json) => {
        const { sight, detectionModes } = JSON.parse(json) as Record<string, unknown>;
        return { sight, detectionModes };
      });
    const visionBefore = before.map((json) => {
      const { sight, detectionModes } = JSON.parse(json) as Record<string, unknown>;
      return { sight, detectionModes };
    });
    expect(await storedVision()).toEqual(visionBefore);
    // Reopened, it shows the stored choice and the token's own vision.
    await page.evaluate(({ sceneId, id }) => game.scenes.get(sceneId)!.tokens.get(id)!.sheet.render(true), { sceneId, id: tokens[0]! });
    await tokenSheet.locator('nav [data-tab="vision"]').click();
    await expect(tokenOverride).toHaveValue("custom");
    await expect(tokenSheet.locator('input[name="sight.range"]')).toHaveValue("7");
    // Saved back to System Managed through the same form: managed again, still nothing derived stored.
    await tokenOverride.selectOption("system");
    await tokenSheet.locator('button[type="submit"]').click();
    await expect(tokenSheet).toHaveCount(0);
    await expect.poll(vision).toEqual([managed, own, managed]);
    expect(await storedVision()).toEqual(visionBefore);

    // The Prototype Token through its own form, with effective Senses: a
    // newly placed token follows its override; the prototype's stored
    // vision is never the derived one.
    const fresh = () =>
      page.evaluate(async (actorId) => {
        const token = await game.actors.get(actorId)!.getTokenDocument();
        return token.sight.visionMode;
      }, actorId);
    const prototypeSight = () => page.evaluate((actorId) => JSON.stringify((game.actors.get(actorId)!.toObject() as unknown as { prototypeToken: { sight: unknown; detectionModes: unknown } }).prototypeToken), actorId);
    expect(await fresh()).toBe("darkvision");
    const prototypeBefore = JSON.parse(await prototypeSight()) as { sight: unknown; detectionModes: unknown };
    const savePrototype = async (choice: string) => {
      await openPrototypeTokenFromHeader(page, sheet);
      const config = page.locator(".prototype-token-config");
      await config.locator('nav [data-tab="vision"]').click();
      await config.getByRole("combobox", { name: "Vision Automation" }).selectOption(choice);
      await config.locator('button[type="submit"]').click();
      await expect(config).toHaveCount(0);
    };
    await savePrototype("custom");
    expect(await fresh()).toBe("basic");
    await savePrototype("inherit");
    expect(await fresh()).toBe("darkvision");
    const prototypeAfter = JSON.parse(await prototypeSight()) as { sight: unknown; detectionModes: unknown };
    expect([prototypeAfter.sight, prototypeAfter.detectionModes]).toEqual([prototypeBefore.sight, prototypeBefore.detectionModes]);
    // Canvas rendering isn't exercised: the harness runs without a canvas,
    // so the refreshed sources are checked on the documents only.
  } finally {
    await setWorld(true);
    await page.evaluate((sceneId) => game.scenes.get(sceneId)?.delete(), sceneId);
  }
});

type Gate = {
  __arrived?: boolean;
  __release?: () => void;
  __queued?: number;
  __restore?: () => void;
  __deactivated?: boolean;
  __cycle?: Promise<void>;
  __submitted?: { expected: E2ESenseSelection; next: E2ESenseSelection }[];
};

// Holds the executor's queue for the Actor: an XP purchase stopped at the
// commit barrier. Counts Sense selection requests reaching the GM from
// other clients, and records the plans the GM's client submits itself.
// The held write is returned wrapped: an async function would adopt a
// bare promise and wait for the write it holds.
async function holdQueue(gm: Page, actorId: string): Promise<{ blocker: Promise<unknown> }> {
  await gm.evaluate(() => {
    const gate = window as unknown as Gate;
    gate.__arrived = false;
    gate.__queued = 0;
    gate.__submitted = [];
    game.dos100.senses.testing.setSubmitObserver((plan) => gate.__submitted!.push(plan));
    const held = new Promise<void>((resolve) => (gate.__release = resolve));
    game.dos100.xp.testing.setCommitBarrier(async () => {
      if (gate.__arrived) return;
      gate.__arrived = true;
      await held;
    });
    const queries = (globalThis as unknown as { CONFIG: { queries: Record<string, (data: unknown, context: unknown) => unknown> } }).CONFIG.queries;
    const original = queries["dos100.commitSenseSelection"]!;
    queries["dos100.commitSenseSelection"] = (data, context) => {
      gate.__queued = (gate.__queued ?? 0) + 1;
      return original(data, context);
    };
    gate.__restore = () => (queries["dos100.commitSenseSelection"] = original);
  });
  const blocker = gm.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    const plan = game.dos100.xp.plan(actor, { kind: "wounds", direction: "purchase" }, 0, "Blocker");
    if (!plan.ok) throw new Error(plan.error?.reason);
    return game.dos100.xp.submit(actor, plan.value);
  }, actorId);
  await gm.waitForFunction(() => (window as unknown as Gate).__arrived === true);
  return { blocker };
}

async function releaseQueue(gm: Page): Promise<void> {
  await gm.evaluate(() => {
    const gate = window as unknown as Gate;
    gate.__release!();
    gate.__restore?.();
    game.dos100.xp.testing.setCommitBarrier(null);
    game.dos100.senses.testing.setSubmitObserver(null);
  });
}

// The plans the GM's client has submitted since the queue was held.
const submitted = (gm: Page) => gm.evaluate(() => (window as unknown as Gate).__submitted ?? []);

test("a lost selection stays lost through an immediate return, and the cleanup never clears a newer choice from another client", async ({ foundryPage: gm, fixtureLane, browser }) => {
  test.setTimeout(120_000);
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const { actorId, helmet, tracker } = await gm.evaluate(
      async ({ systemId, lane, lineup, owner }) => {
        for (const actor of game.actors.filter((a) => a.getFlag(systemId, "e2eLane") === lane && Boolean(a.getFlag(systemId, "e2eFixture")))) await actor.delete();
        const actor = await Actor.create({ name: "[E2E] PC", type: "pc", ownership: { [owner]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER }, flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } });
        const body = { bodyLocations: { torso: { type: "torso", label: "Torso", placement: "none", order: 0 } }, baseSize: "normal" };
        const sense = (id: string, name: string, extra: object) => ({ id, name, description: "", activation: "selectable", vision: null, detection: [], changes: { computed: [], conditional: [] }, ...extra });
        await actor!.createEmbeddedDocuments("Item", [
          { name: "[E2E] Spartan", type: "race", system: { active: true, baseCharacteristics: lineup, ...body } },
          { name: "[E2E] Helmet", type: "trait", system: { active: true, senses: [sense("visr", "VISR", { vision: { mode: "lightAmplification", range: "20" } })] } },
          { name: "[E2E] Tracker", type: "trait", system: { active: true, senses: [sense("motion", "Motion Tracker", { detection: [{ id: "d1", mode: "general", obstruction: "ignoreWalls", resolution: "position", range: "25" }] })] } },
        ]);
        const helmet = actor!.items.getName("[E2E] Helmet")!.id;
        await actor!.update({ "system.senses.selected": { itemId: helmet, senseId: "visr", choice: "first" } });
        return { actorId: actor!.id, helmet, tracker: actor!.items.getName("[E2E] Tracker")!.id };
      },
      { systemId: SYSTEM_ID, lane: fixtureLane, lineup: LINEUP, owner: player.userId },
    );
    const selected = (page: Page) => page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system as { senses: { selected: { itemId: string; senseId: string; choice: string } | null } }).senses.selected, actorId);

    const helmetActive = () => gm.evaluate(({ actorId, helmet }) => (game.actors.get(actorId)!.items.get(helmet)!.toObject().system as { active: boolean }).active, { actorId, helmet });

    // Deactivated and at once reactivated by awaited writes, while the
    // cleanup has to queue behind another write: the deactivation doesn't
    // return until its cleanup has landed, so the returning Sense comes
    // back unselected and never effective from the old selection.
    const { blocker } = await holdQueue(gm, actorId);
    await gm.evaluate(({ actorId, helmet }) => {
      const gate = window as unknown as Gate;
      gate.__deactivated = false;
      const item = game.actors.get(actorId)!.items.get(helmet)!;
      gate.__cycle = (async () => {
        await item.update({ "system.active": false });
        gate.__deactivated = true;
        await item.update({ "system.active": true });
      })();
    }, { actorId, helmet });
    // Observed, not timed: the deactivation is stored and its cleanup, the
    // clear of exactly the lost choice, has been submitted to the held
    // queue, while the awaited write still hasn't returned.
    await gm.waitForFunction(() => ((window as unknown as Gate).__submitted ?? []).length === 1);
    expect(await submitted(gm)).toEqual([{ expected: { itemId: helmet, senseId: "visr", choice: "first" }, next: null }]);
    expect(await helmetActive()).toBe(false);
    expect(await gm.evaluate(() => (window as unknown as Gate).__deactivated)).toBe(false);
    expect((await selected(gm))?.choice).toBe("first");
    await releaseQueue(gm);
    expect((await blocker as { ok: boolean }).ok).toBe(true);
    await gm.evaluate(() => (window as unknown as Gate).__cycle);
    expect(await selected(gm)).toBeNull();
    const visr = await gm.evaluate((actorId) => (game.actors.get(actorId) as unknown as { derivation: { senses: { senses: { id: string; effective: boolean }[] } } }).derivation.senses.senses.find((s) => s.id === "visr"), actorId);
    expect(visr?.effective).toBe(false);

    // The player chooses the Tracker while the GM's deactivation of the
    // Helmet (selected) is about to be cleaned up: the player's choice
    // lands first, and the cleanup, decided against the Helmet selection,
    // leaves it alone.
    await gm.evaluate(({ actorId, helmet }) => game.actors.get(actorId)!.update({ "system.senses.selected": { itemId: helmet, senseId: "visr", choice: "second" } }), { actorId, helmet });
    await player.page.waitForFunction((actorId) => (game.actors.get(actorId)!.toObject().system as { senses: { selected: { choice: string } | null } }).senses.selected?.choice === "second", actorId);
    const playerSheet = player.page.locator(`#${await openPcSheet(player.page, actorId)}`);
    const { blocker: held } = await holdQueue(gm, actorId);
    await playerSheet.locator('[data-tab="dashboard"]').getByRole("combobox", { name: "Sensory Mode" }).selectOption({ label: "Motion Tracker ([E2E] Tracker)" });
    await gm.waitForFunction(() => (window as unknown as Gate).__queued === 1);
    await gm.evaluate(({ actorId, helmet }) => {
      const gate = window as unknown as Gate;
      gate.__deactivated = false;
      gate.__cycle = game.actors.get(actorId)!.items.get(helmet)!.update({ "system.active": false }).then(() => {
        gate.__deactivated = true;
      });
    }, { actorId, helmet });
    // The stale clear, decided against the Helmet selection the GM still
    // holds, is submitted behind the player's choice before anything is
    // released.
    await gm.waitForFunction(() => ((window as unknown as Gate).__submitted ?? []).length === 1);
    expect(await submitted(gm)).toEqual([{ expected: { itemId: helmet, senseId: "visr", choice: "second" }, next: null }]);
    expect(await helmetActive()).toBe(false);
    expect(await gm.evaluate(() => (window as unknown as Gate).__deactivated)).toBe(false);
    await releaseQueue(gm);
    await held;
    await gm.evaluate(() => (window as unknown as Gate).__cycle);
    const final = await selected(gm);
    expect(final).toMatchObject({ itemId: tracker, senseId: "motion" });
    expect(final?.choice).not.toBe("");
  } finally {
    await gm.evaluate(() => {
      (window as unknown as Gate).__restore?.();
      game.dos100.xp.testing.setCommitBarrier(null);
      game.dos100.senses.testing.setSubmitObserver(null);
    }).catch(() => {});
    await player.close();
  }
});
