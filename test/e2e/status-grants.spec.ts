import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { e2ePlayerUserLabel } from "./support/e2e-users.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { collectPageErrors, openPlayerClient } from "./support/second-client.js";

// Phase 18B in a live world: a Status is on while any source supplies it
// (a manual toggle, a Medical control, an effectively active Effect that
// grants it), and every surface (the Actor's statuses, the Token HUD's
// palette, the sheet's palette and the Dashboard) shows the same union.
// The game canvas is off in this suite, so the HUD is read through its own
// choice method and clicked through its own contract
// (toggleStatusEffect with active: !isActive).

type Snapshot = {
  statuses: string[];
  hud: string[];
  sources: Record<string, string[]>;
  trackers: number;
};

// What the Actor, the HUD and the source lists say, on one client.
function snapshot(page: Page, actorId: string, tokenId?: string, sceneId?: string): Promise<Snapshot> {
  return page.evaluate(({ actorId, tokenId, sceneId }) => {
    const actor = (tokenId ? game.scenes.get(sceneId!)!.tokens.get(tokenId)!.actor : game.actors.get(actorId))!;
    const document = tokenId ? game.scenes.get(sceneId!)!.tokens.get(tokenId)! : { actor };
    const hud = new CONFIG.Token.hudClass();
    Object.defineProperty(hud, "document", { value: document });
    const choices = (hud as unknown as { _getStatusEffectChoices(): Record<string, { isActive: boolean; cssClass: string }> })._getStatusEffectChoices();
    const sources: Record<string, string[]> = {};
    for (const [id, list] of actor.statusSources()) sources[id] = list.map((source) => (source.kind === "item" ? `item:${source.label}` : source.kind));
    let trackers = 0;
    for (const item of actor.items) for (const effect of item.effects) if (effect.flags["100dos"]?.["statusTracker"]) trackers++;
    return {
      statuses: [...actor.statuses].sort(),
      hud: Object.entries(choices).filter(([, choice]) => choice.isActive && choice.cssClass.includes("active")).map(([id]) => id).sort(),
      sources,
      trackers,
    };
  }, { actorId, tokenId, sceneId });
}

// The HUD's own click: active is the opposite of what the choice shows.
function hudClick(page: Page, actorId: string, statusId: string): Promise<void> {
  return page.evaluate(async ({ actorId, statusId }) => {
    const actor = game.actors.get(actorId)!;
    const hud = new CONFIG.Token.hudClass();
    Object.defineProperty(hud, "document", { value: { actor } });
    const choices = (hud as unknown as { _getStatusEffectChoices(): Record<string, { isActive: boolean }> })._getStatusEffectChoices();
    await actor.toggleStatusEffect(statusId, { active: !choices[statusId]!.isActive });
  }, { actorId, statusId });
}

const effect = (name: string, statuses: string[], duration: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  name,
  type: "effect",
  system: { active: true, statuses, duration: { kind: "counted", formula: "", value: 3, unit: "round", expiration: null, event: null, remaining: null, ...duration }, ...extra },
});

test("Status membership is the union of manual, control and Item sources on the Actor, the HUD, the palette and the Dashboard", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async ({ actorId, a, b }) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [a, b]);
    await actor.toggleStatusEffect("blinded", { active: true });
    return { a: actor.items.getName("Flashbang A")!.id, b: actor.items.getName("Smoke B")!.id };
  }, { actorId, a: effect("Flashbang A", ["blinded", "deafened"]), b: effect("Smoke B", ["blinded"], { kind: "indefinite", value: null }) });

  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  const dashboardRows = sheet.locator(".pc-dashboard-effects-list > li[data-status-id]");
  const palette = (id: string) => sheet.locator(`.pc-status-palette button[data-status-id="${id}"]`);
  const pressed = () => sheet.locator('.pc-status-palette button[data-status-id][aria-pressed="true"]').evaluateAll((buttons) => buttons.map((b) => (b as HTMLElement).dataset.statusId).sort());

  // 1. A grants Blinded and Deafened, B Blinded, and Blinded is manual too.
  let state = await snapshot(page, actorId);
  expect(state).toEqual({
    statuses: ["blinded", "deafened"],
    hud: ["blinded", "deafened"],
    sources: { blinded: ["manual", "item:Flashbang A", "item:Smoke B"], deafened: ["item:Flashbang A"] },
    trackers: 2,
  });
  await expect(dashboardRows).toHaveCount(4);
  await expect(dashboardRows.nth(0)).toHaveAttribute("data-status-source", "manual");
  await expect(dashboardRows.nth(1)).toContainText("Flashbang A");
  await expect(dashboardRows.nth(1)).toContainText("3 rds");
  await expect(dashboardRows.nth(2)).toContainText("Indefinite");
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="effects"]').click();
  expect(await pressed()).toEqual(["blinded", "deafened"]);

  // 2. Clearing Blinded from the palette removes only the manual
  // contribution: A and B keep it, and say so.
  await palette("blinded").click();
  await expect(page.locator("#notifications")).toContainText("Blinded remains: granted by Flashbang A and Smoke B.");
  await expect.poll(async () => (await snapshot(page, actorId)).sources["blinded"]).toEqual(["item:Flashbang A", "item:Smoke B"]);
  state = await snapshot(page, actorId);
  expect([state.statuses, state.hud]).toEqual([["blinded", "deafened"], ["blinded", "deafened"]]);
  expect(await pressed()).toEqual(["blinded", "deafened"]);
  // Clearing it again changes nothing and still names the sources.
  await page.evaluate(() => ui.notifications.clear());
  await hudClick(page, actorId, "blinded");
  await expect(page.locator("#notifications")).toContainText("Blinded remains: granted by Flashbang A and Smoke B.");
  expect((await snapshot(page, actorId)).statuses).toEqual(["blinded", "deafened"]);

  // 3. A deactivated: B alone keeps Blinded; Deafened goes.
  await page.evaluate(async ({ actorId, a }) => game.actors.get(actorId)!.items.get(a)!.update({ "system.active": false }), { actorId, a: ids.a });
  await expect.poll(async () => (await snapshot(page, actorId)).statuses).toEqual(["blinded"]);
  state = await snapshot(page, actorId);
  expect([state.hud, state.sources]).toEqual([["blinded"], { blinded: ["item:Smoke B"] }]);
  await expect.poll(pressed).toEqual(["blinded"]);

  // 4. B deleted: nothing remains, and A's tracker stays inert.
  await page.evaluate(async ({ actorId, b }) => game.actors.get(actorId)!.items.get(b)!.delete(), { actorId, b: ids.b });
  await expect.poll(async () => (await snapshot(page, actorId)).statuses).toEqual([]);
  state = await snapshot(page, actorId);
  expect([state.hud, state.sources, state.trackers]).toEqual([[], {}, 1]);
  await expect.poll(pressed).toEqual([]);

  // 5. Grant edits while active, with no second tracker: A back on, its
  // grants changed to Stunned; then a grant-free Effect given its first.
  await page.evaluate(async ({ actorId, a }) => {
    const actor = game.actors.get(actorId)!;
    await actor.items.get(a)!.update({ "system.active": true });
    await actor.items.get(a)!.update({ "system.statuses": ["stunned"] });
    await actor.createEmbeddedDocuments("Item", [{ name: "Plain", type: "effect", system: { active: true } }]);
  }, { actorId, a: ids.a });
  await expect.poll(async () => (await snapshot(page, actorId)).statuses).toEqual(["stunned"]);
  expect((await snapshot(page, actorId)).trackers).toBe(1);
  await page.evaluate(async (actorId) => game.actors.get(actorId)!.items.getName("Plain")!.update({ "system.statuses": ["slowed"] }), actorId);
  await expect.poll(async () => (await snapshot(page, actorId)).statuses).toEqual(["slowed", "stunned"]);
  expect((await snapshot(page, actorId)).trackers).toBe(2);

  // 6. A tracker can't be edited or deleted on its own, and is never shown
  // as an editable Actor effect.
  const refused = await page.evaluate(async ({ actorId, a }) => {
    const tracker = game.actors.get(actorId)!.items.get(a)!.effects.contents[0]!;
    const updated = await tracker.update({ disabled: true });
    const deleted = await tracker.delete();
    return { updated: updated ?? null, deleted: deleted ?? null, still: game.actors.get(actorId)!.items.get(a)!.effects.size, disabled: tracker.disabled };
  }, { actorId, a: ids.a });
  expect(refused).toEqual({ updated: null, deleted: null, still: 1, disabled: false });
  await expect(page.locator("#notifications")).toContainText("follows its source and can't be changed or removed on its own");

  // 7. Nothing in a tracker expires with world time.
  await page.evaluate(() => (game as unknown as { time: { advance(seconds: number): Promise<unknown> } }).time.advance(86400 * 30));
  expect((await snapshot(page, actorId)).statuses).toEqual(["slowed", "stunned"]);
  await page.evaluate(async (actorId) => game.actors.get(actorId)!.delete(), actorId);
});

test("mapped Statuses drive the Medical controls: enabling enters the state, clearing rests it, Comatose survives a redundant enable, Item grants stay", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const read = () => page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    const medical = (actor.system as unknown as { medical: { bleedout: { state: string }; consciousness: { state: string }; respiration: { state: string; turns: number | null } } }).medical;
    return {
      statuses: [...actor.statuses].sort(),
      bleedout: medical.bleedout.state,
      consciousness: medical.consciousness.state,
      respiration: medical.respiration.state,
      ownEffects: actor.effects.size,
    };
  }, actorId);

  await hudClick(page, actorId, "bleedingOut");
  await hudClick(page, actorId, "unconscious");
  await hudClick(page, actorId, "choking");
  await expect.poll(read).toMatchObject({ statuses: ["bleedingOut", "choking", "unconscious"], bleedout: "active", consciousness: "unconscious", respiration: "choking", ownEffects: 3 });

  // Clearing each returns to its resting state; the trackers stay, inert.
  await hudClick(page, actorId, "bleedingOut");
  await hudClick(page, actorId, "choking");
  await expect.poll(read).toMatchObject({ statuses: ["unconscious"], bleedout: "inactive", respiration: "normal", ownEffects: 3 });

  // Stabilized is a Medical choice, not Bleeding Out; clearing Bleeding Out
  // never touches it, and an unrelated toggle touches nothing else.
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    await actor.setMedicalState("bleedout", "stabilized");
    await actor.setMedicalState("consciousness", "comatose");
    await actor.toggleStatusEffect("bleedingOut", { active: false });
    await actor.toggleStatusEffect("blinded", { active: true });
    await actor.toggleStatusEffect("blinded", { active: false });
  }, actorId);
  await expect.poll(read).toMatchObject({ statuses: ["unconscious"], bleedout: "stabilized", consciousness: "comatose" });

  // Manual Comatose with an Item granting Unconscious: a redundant enable
  // keeps Comatose; clearing returns to Conscious and the Item keeps the
  // Status, named.
  await page.evaluate(async ({ actorId, sedative }) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [sedative]);
    await actor.toggleStatusEffect("unconscious", { active: true });
  }, { actorId, sedative: effect("Sedative", ["unconscious"], { kind: "treatment", value: null }) });
  await expect.poll(read).toMatchObject({ statuses: ["unconscious"], consciousness: "comatose" });
  await hudClick(page, actorId, "unconscious");
  await expect.poll(read).toMatchObject({ statuses: ["unconscious"], consciousness: "conscious" });
  await expect(page.locator("#notifications")).toContainText("Unconscious remains: granted by Sedative.");

  // The Dashboard shows the Item's own end, and a control's source time.
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  const rows = sheet.locator(".pc-dashboard-effects-list > li[data-status-id='unconscious']");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Sedative");
  await expect(rows).toContainText("Until treated");
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    await actor.setMedicalState("consciousness", "unconscious");
    await actor.update({ "system.medical.consciousness.remaining": 0, "system.medical.consciousness.unit": "hour" });
  }, actorId);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute("data-status-source", "control");
  await expect(rows.nth(0)).toContainText("0 hrs");
  await page.evaluate(async (actorId) => game.actors.get(actorId)!.delete(), actorId);
});

test("grants follow eligibility, copies, reloads, synthetic tokens and a second client, without duplicates or a read-only viewer's writes", async ({ foundryPage: page, fixtureLane, browser }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const setup = await page.evaluate(async ({ actorId, playerName, systemId, lane, twins }) => {
    const actor = game.actors.get(actorId)!;
    const player = game.users.find((u) => u.name === playerName)!;
    await actor.update({ ownership: { default: 0, [player.id]: 3 } });
    // A linked Effect, granted by an Ability, and two Effects sharing a name.
    const grant = { id: "grant00000000018", kind: "child", type: "effect", name: "Haze", img: "", system: { active: true, statuses: ["slowed"] } };
    await actor.createEmbeddedDocuments("Item", [{ name: "Smoke Gland", type: "ability", system: { active: true, grants: [grant] } }, ...twins]);
    for (const scene of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await scene.delete();
    const scene = await Scene.create({ name: "[E2E] Statuses", flags: { [systemId]: { e2eLane: lane } } });
    const [token] = await scene!.createEmbeddedDocuments("Token", [{ name: "PC", actorId, actorLink: false, x: 100, y: 100 }]);
    return { sceneId: scene!.id, tokenId: token!.id, gland: actor.items.getName("Smoke Gland")!.id };
  }, { actorId, playerName: e2ePlayerUserLabel(fixtureLane), systemId: SYSTEM_ID, lane: fixtureLane, twins: [effect("Flashbang", ["blinded"], { value: 1 }), effect("Flashbang", ["blinded", "deafened"], { value: 2 })] });

  await expect.poll(async () => (await snapshot(page, actorId)).statuses).toEqual(["blinded", "deafened", "slowed"]);
  expect((await snapshot(page, actorId)).sources["blinded"]).toEqual(["item:Flashbang", "item:Flashbang"]);
  // The granting Ability off: its linked Effect no longer contributes.
  await page.evaluate(async ({ actorId, gland }) => game.actors.get(actorId)!.items.get(gland)!.update({ "system.active": false }), { actorId, gland: setup.gland });
  await expect.poll(async () => (await snapshot(page, actorId)).statuses).toEqual(["blinded", "deafened"]);

  // The unlinked token's Actor: its own copies, its own toggles.
  const synthetic = () => snapshot(page, actorId, setup.tokenId, setup.sceneId);
  expect((await synthetic()).statuses).toEqual(["blinded", "deafened"]);
  await page.evaluate(async ({ sceneId, tokenId }) => {
    const actor = game.scenes.get(sceneId)!.tokens.get(tokenId)!.actor!;
    await actor.toggleStatusEffect("choking", { active: true });
    await actor.toggleStatusEffect("stunned", { active: true });
  }, setup);
  await expect.poll(async () => (await synthetic()).statuses).toEqual(["blinded", "choking", "deafened", "stunned"]);
  expect((await snapshot(page, actorId)).statuses).toEqual(["blinded", "deafened"]);

  // A copied Actor (and a duplicated Item) carries its own trackers.
  const copyId = await page.evaluate(async (actorId) => {
    const source = game.actors.get(actorId)!;
    const copy = (await Actor.create({ ...source.toObject(), _id: undefined, name: "[E2E] Status Copy" }))!;
    const flashbang = copy.items.find((item) => item.name === "Flashbang" && (item.system["statuses"] as string[]).length === 2)!;
    await copy.createEmbeddedDocuments("Item", [flashbang.toObject()]);
    return copy.id;
  }, actorId);
  await expect.poll(async () => (await snapshot(page, copyId)).sources["deafened"]).toEqual(["item:Flashbang", "item:Flashbang"]);
  expect((await snapshot(page, copyId)).trackers).toBe(4);
  // Deleting the source Actor's Effect leaves the copy's grants alone.
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    await actor.items.find((item) => item.name === "Flashbang" && (item.system["statuses"] as string[]).length === 2)!.delete();
  }, actorId);
  await expect.poll(async () => (await snapshot(page, actorId)).statuses).toEqual(["blinded"]);
  expect((await snapshot(page, copyId)).statuses).toEqual(["blinded", "deafened"]);

  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const client = player.page;
    const errors = collectPageErrors(client);
    expect((await snapshot(client, actorId)).statuses).toEqual(["blinded"]);
    // Both clients enable Choking at once: one control, one tracker.
    await Promise.all([hudClick(page, actorId, "choking"), hudClick(client, actorId, "choking")]);
    await expect.poll(async () => (await snapshot(client, actorId)).statuses).toEqual(["blinded", "choking"]);
    const own = await page.evaluate((actorId) => game.actors.get(actorId)!.effects.size, actorId);
    expect(own).toBe(1);
    expect(errors).toEqual([]);

    // Made a read-only viewer (before its reload: core's own ownership
    // handler on a player client needs the canvas this suite turns off),
    // the player reloads, sees the same Statuses, and changes nothing.
    await page.evaluate(async ({ actorId, playerName }) => {
      const player = game.users.find((u) => u.name === playerName)!;
      await game.actors.get(actorId)!.update({ ownership: { [player.id]: 2 } });
    }, { actorId, playerName: e2ePlayerUserLabel(fixtureLane) });
    errors.length = 0;
    await player.reload();
    await expect.poll(async () => (await snapshot(client, actorId)).statuses).toEqual(["blinded", "choking"]);
    expect((await snapshot(client, actorId)).hud).toEqual(["blinded", "choking"]);
    expect(await client.evaluate((actorId) => game.actors.get(actorId)!.isOwner, actorId)).toBe(false);
    await hudClick(client, actorId, "choking");
    await hudClick(client, actorId, "stunned");
    expect((await snapshot(client, actorId)).statuses).toEqual(["blinded", "choking"]);
    expect((await snapshot(page, actorId)).statuses).toEqual(["blinded", "choking"]);
    expect(errors).toEqual([]);
  } finally {
    await player.close();
    await page.evaluate(async ({ actorId, copyId, sceneId }) => {
      await game.scenes.get(sceneId)?.delete();
      await game.actors.get(copyId)?.delete();
      await game.actors.get(actorId)?.delete();
    }, { actorId, copyId, sceneId: setup.sceneId });
  }
});

test("every duration kind round-trips through the Effect sheet", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const itemId = await page.evaluate(async (actorId) => {
    const [item] = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [{ name: "Timer", type: "effect" }]);
    return item!.id;
  }, actorId);
  const stored = () => page.evaluate(({ actorId, itemId }) => JSON.parse(JSON.stringify((game.actors.get(actorId)!.items.get(itemId)!.toObject().system as { duration: object }).duration)) as Record<string, unknown>, { actorId, itemId });
  expect(await stored()).toEqual({ kind: "counted", formula: "", value: null, unit: "round", expiration: null, event: null, remaining: null });

  const sheet = page.locator(`#${await page.evaluate(async ({ actorId, itemId }) => {
    const item = game.actors.get(actorId)!.items.get(itemId)!;
    await (item.sheet as unknown as { render(options: object): Promise<unknown> }).render({ force: true });
    return (item.sheet as unknown as { id: string }).id;
  }, { actorId, itemId })}`);
  await sheet.locator('[data-tab="details"]').first().click();
  const field = (name: string) => sheet.locator(`[name="system.duration.${name}"]`);

  // One authored Duration: zero stays zero, a formula replaces the number
  // and the other way round, and a number that isn't a count is refused
  // and what is stored shown again.
  const duration = sheet.getByLabel("Duration", { exact: true });
  const author = async (text: string) => {
    await duration.fill(text);
    await duration.blur();
  };
  await author("0");
  await expect.poll(stored).toMatchObject({ formula: "", value: 0 });
  await field("unit").selectOption("halfAction");
  await field("expiration").selectOption("endOfTurn");
  await field("remaining").fill("2");
  await field("remaining").blur();
  await expect.poll(stored).toEqual({ kind: "counted", formula: "", value: 0, unit: "halfAction", expiration: "endOfTurn", event: null, remaining: 2 });
  await author("@tou.mod + 2");
  await expect.poll(stored).toMatchObject({ value: null, formula: "@tou.mod + 2", remaining: 2 });
  await author("1.5");
  await expect(page.locator("#notifications")).toContainText("“1.5” isn't a Duration");
  await expect(duration).toHaveValue("@tou.mod + 2");
  await expect.poll(stored).toMatchObject({ value: null, formula: "@tou.mod + 2" });

  // Dice and functions, an older Effect's or newly typed, stay as written
  // through another edit and the sheet closing and opening again.
  const reopen = async () => {
    await page.evaluate(async ({ actorId, itemId }) => {
      const { sheet } = game.actors.get(actorId)!.items.get(itemId)!;
      await sheet.close();
      await sheet.render(true);
    }, { actorId, itemId });
    await sheet.locator('[data-tab="details"]').first().click();
  };
  const flash = "max(1, 1D5 - @tou.mod)";
  await author(flash);
  await expect.poll(stored).toMatchObject({ value: null, formula: flash });
  await field("unit").selectOption("round");
  await reopen();
  await expect(duration).toHaveValue(flash);
  expect(await stored()).toMatchObject({ value: null, formula: flash, unit: "round", remaining: 2 });

  // Clearing it leaves no Duration, not what was there before.
  await author("");
  await expect.poll(stored).toMatchObject({ value: null, formula: "" });
  await reopen();
  await expect(duration).toHaveValue("");

  // Older data with both: the number applies and the field names the other,
  // through reopening and another field's edit. Clearing, changing or
  // switching the Duration then stores only what was entered: the unused
  // formula never comes to apply by itself.
  for (const [text, left] of [["", { value: null, formula: "" }], ["4", { value: 4, formula: "" }], ["2D5", { value: null, formula: "2D5" }]] as const) {
    await page.evaluate(async ({ actorId, itemId }) => game.actors.get(actorId)!.items.get(itemId)!.update({ "system.duration.value": 0, "system.duration.formula": "1d10", "system.duration.unit": "round" }), { actorId, itemId });
    await expect(sheet.getByText("An older formula, 1d10, is also stored and not used")).toBeVisible();
    await field("unit").selectOption("halfAction");
    await expect.poll(stored).toMatchObject({ value: 0, formula: "1d10", unit: "halfAction" });
    await reopen();
    await expect(duration).toHaveValue("0");
    await author(text);
    await expect.poll(stored).toMatchObject({ ...left, remaining: 2 });
    await reopen();
    await expect(duration).toHaveValue(text);
    await expect(sheet.getByText("An older formula")).toHaveCount(0);
  }

  // An event, then each count-less kind: the counted fields keep their values.
  await field("kind").selectOption("event");
  await expect(field("event")).toBeVisible();
  await field("event").selectOption("endOfCombat");
  await expect.poll(stored).toEqual({ kind: "event", formula: "2D5", value: null, unit: "halfAction", expiration: "endOfTurn", event: "endOfCombat", remaining: 2 });
  for (const kind of ["indefinite", "treatment", "counted"]) {
    await field("kind").selectOption(kind);
    await expect.poll(stored).toMatchObject({ kind, formula: "2D5", unit: "halfAction", event: "endOfCombat", remaining: 2 });
  }
  for (const unit of ["turn", "round", "minute", "hour", "day"]) {
    await field("unit").selectOption(unit);
    await expect.poll(stored).toMatchObject({ unit });
  }

  // Granted Statuses are edited in one dialog, a row each; Save writes once and makes
  // the tracker, closing without saving writes nothing.
  const system = () => page.evaluate(({ actorId, itemId }) => {
    const item = game.actors.get(actorId)!.items.get(itemId)!;
    const source = item.toObject().system as { statuses: string[]; medical: { enabled: boolean; location: object } };
    return { statuses: source.statuses, medical: JSON.parse(JSON.stringify(source.medical)) as { enabled: boolean; location: object }, trackers: item.effects.size };
  }, { actorId, itemId });
  await sheet.locator('[data-action="editGrantedStatuses"]').click();
  const dialog = page.locator(".application.dos100-list-editor-dialog");
  const rows = dialog.locator("li select");
  const grant = async (label: string) => {
    const at = await rows.count();
    await dialog.locator('[data-action="addRow"]').click();
    await rows.nth(at).selectOption({ label });
    await expect(dialog.locator('[data-action="addRow"]')).toBeEnabled();
  };
  await grant("Stunned");
  await dialog.locator('header [data-action="close"]').click();
  await expect(dialog).toHaveCount(0);
  expect(await system()).toMatchObject({ statuses: [], trackers: 0 });
  await sheet.locator('[data-action="editGrantedStatuses"]').click();
  await grant("Blinded");
  await grant("Deafened");
  // No other row offers a Status already chosen.
  await expect(rows.first().locator('option[value="deafened"]')).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(system).toMatchObject({ statuses: ["blinded", "deafened"], trackers: 1 });
  await expect(sheet.locator("[data-granted-statuses] .dos100-pill")).toHaveText(["Blinded", "Deafened"]);
  // Reopened with what is stored, one removed.
  await sheet.locator('[data-action="editGrantedStatuses"]').click();
  await expect(rows).toHaveCount(2);
  await dialog.locator('[data-action="deleteRow"]').first().click();
  await expect(rows).toHaveCount(1);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(system).toMatchObject({ statuses: ["deafened"], trackers: 1 });

  await page.evaluate(async (actorId) => game.actors.get(actorId)!.delete(), actorId);
});
