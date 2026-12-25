// Applying damage in a live world (Phase 19.8): what only Foundry can
// show. The calculation, rows and form are unit and browser tier
// (apply-damage*.test.ts, apply-damage.spec.ts). One setup
// (support/attack-fixture.ts): a rifle on Auto (3) at Sable (Harness 10 /
// 60, 40 Wounds, DR 4); #1 hits for 18, #2 misses, #3 hits for 20, all
// Pierce 6 to the Torso. From the Attack card no defense is assumed: #1
// spends the shield (8 reaches the body, Pierce stopped: 4 Wounds) and #3
// lands in full (Pierce 6 beats DR 4: 20 Wounds). Cancel changes nothing;
// a change behind the form's back writes nothing and refreshes; one
// deliberate click (a double click) writes once, with no message. A
// response card offers its own Apply Damage, after defenses.
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { ACTION, type Flagged, fireAtSable, fixDice, messages, press, sableState, setupAttack, teardownAttack } from "./support/attack-fixture.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { openPlayerClient } from "./support/second-client.js";

test.describe.configure({ mode: "serial" });

test("Apply Damage from the Attack and a response card: reviewed costs written once, stale results refused, owners only", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setupAttack(page, fixtureLane, "[E2E] Apply Damage");
  const player = await openPlayerClient(browser, fixtureLane);
  const form = page.locator(".dos100-apply-damage-window");
  try {
    const attack = await fireAtSable(page, ids);
    const card = page.locator(`#chat [data-message-id="${attack.id}"]`);
    const start = await sableState(page, ids.sableId);
    expect(start).toMatchObject({ wounds: 40, temp: 0, shields: [10] });

    // Apply Damage closes Sable's control group; the Player, not owning
    // her, sees none.
    const apply = card.locator("[data-card-controls] > button:last-child");
    await expect(apply).toHaveAttribute("data-apply-damage", "");
    await expect(player.page.locator(`#chat [data-message-id="${attack.id}"] [data-apply-damage]`)).toHaveCount(0);

    // The form: Sable's three rows, her two hits checked, the reviewed
    // pools; Cancel changes nothing.
    await press(page, apply);
    await expect(form).toHaveCount(1);
    await expect(form.locator("tr[data-damage-row]")).toHaveCount(3);
    await expect(form.locator("input[name='damageSelect']:checked")).toHaveCount(2);
    await expect(form.locator("[data-damage-pool='0'] span")).toHaveText("10 → 0 / 60");
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("40 → 16");
    await expect(form.locator("tr[data-damage-row='1.1'] [data-damage-wounds]")).toHaveText("4");
    await expect(form.locator("tr[data-damage-row='3.1'] [data-damage-wounds]")).toHaveText("20");
    await expect(form.locator("tr[data-damage-row='2.1'] [data-damage-wounds]")).toHaveText("—");
    await form.locator("[data-action='cancelDialog']").click();
    await expect(form).toHaveCount(0);
    expect(await sableState(page, ids.sableId)).toEqual(start);

    // Reopened, Sable loses a Wound behind the form's back (its refresh
    // held off): the click writes nothing, warns, and the form refreshes
    // to the new figures.
    await press(page, apply);
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("40 → 16");
    await page.evaluate(async (sableId) => {
      const app = [...foundry.applications.instances.values()].find((a) => a.element?.classList.contains("dos100-apply-damage-window")) as unknown as { render: unknown };
      app.render = () => Promise.resolve(app);
      await game.actors.get(sableId)!.update({ "system.wounds.value": 39 });
      delete (app as { render?: unknown }).render;
    }, ids.sableId);
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("40 → 16");
    // Messages about this fixture (other lanes post their own meanwhile).
    const ours = async () => (await messages(page)).filter((m) => [attack.id, ids.sableId, ids.actorId].some((id) => JSON.stringify(m).includes(id))).length;
    const before = await ours();
    await form.locator("[data-damage-apply]").click();
    await expect(page.locator("#notifications .notification.warning", { hasText: "defenses changed" })).toHaveCount(1);
    await expect(form).toHaveCount(1);
    expect(await sableState(page, ids.sableId)).toEqual({ ...start, wounds: 39 });
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("39 → 15");

    // One deliberate click (even doubled) writes what was reviewed, once,
    // and posts nothing.
    await form.locator("[data-damage-apply]").dblclick();
    await expect(form).toHaveCount(0);
    await expect.poll(() => sableState(page, ids.sableId)).toEqual({ wounds: 15, temp: 0, shields: [0] });
    expect(await ours()).toBe(before);

    // A response: #1 evaded, #3 left unopposed. Its card's Apply Damage
    // starts after defenses: only #3 checked, against the current pools.
    await press(page, card.locator("[data-card-controls] button[data-respond='evade']"));
    const respond = page.locator(".dos100-response-window");
    await respond.locator("[data-row-select='3']").uncheck();
    await fixDice(page, [[100, 5]]);
    await press(page, respond.locator("[data-response-roll]"));
    await expect(respond).toHaveCount(0);
    const isResponse = (m: Flagged) => (m.flags[SYSTEM_ID] as { responseCard?: { source: { messageId: string } } } | undefined)?.responseCard?.source.messageId === attack.id;
    await expect.poll(async () => (await messages(page)).filter(isResponse).length).toBe(1);
    const response = (await messages(page)).find(isResponse)!;
    const responseApply = page.locator(`#chat [data-message-id="${response.id}"] [data-response-actions] button[data-apply-damage]`);
    await expect(responseApply).toHaveCount(1);
    await press(page, responseApply);
    await expect(form.locator("[data-damage-context]")).toContainText("Response");
    await expect(form.locator("tr[data-damage-row]")).toHaveCount(3);
    await expect(form.locator("tr[data-damage-row='1.1'] [data-result]")).toHaveText("Evaded");
    await expect(form.locator("input[name='damageSelect']:checked")).toHaveCount(1);
    await expect(form.locator("tr[data-damage-row='3.1'] input[name='damageSelect']")).toBeChecked();
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("15 → -5");

    // A Wounds update a hook cancels resolves without writing: reported as
    // nothing written, never as applied, and the form stays to try again.
    await page.evaluate((sableId) => {
      const id = Hooks.on("preUpdateActor", (actor) => {
        if (actor.id !== sableId) return;
        Hooks.off("preUpdateActor", id);
        return false;
      });
    }, ids.sableId);
    await form.locator("[data-damage-apply]").click();
    await expect(page.locator("#notifications .notification.warning", { hasText: "The damage couldn't be applied: nothing was written." })).toHaveCount(1);
    await expect(form.locator("[data-damage-apply]")).toBeEnabled();
    expect(await sableState(page, ids.sableId)).toEqual({ wounds: 15, temp: 0, shields: [0] });
    await form.locator("form").press("Escape");
    await expect(form).toHaveCount(0);

    // The response card applies on its own: Sable's owning Player, after
    // the Attack's card is deleted and the page reloaded.
    await page.evaluate(async ({ sableId, userId, attackId }) => {
      await game.actors.get(sableId)!.update({ [`ownership.${userId}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
      await game.messages.get(attackId)!.delete();
    }, { sableId: ids.sableId, userId: player.userId, attackId: attack.id });
    await player.reload();
    const playerForm = player.page.locator(".dos100-apply-damage-window");
    const playerApply = player.page.locator(`#chat [data-message-id="${response.id}"] [data-response-actions] button[data-apply-damage]`);
    await expect(playerApply).toHaveCount(1);
    await press(player.page, playerApply);
    await expect(playerForm.locator("tr[data-damage-row='3.1'] input[name='damageSelect']")).toBeChecked();
    await expect(playerForm.locator("[data-damage-pool='1'] span")).toContainText("15 → -5");
    await playerForm.locator("[data-damage-apply]").click();
    await expect(playerForm).toHaveCount(0);
    await expect.poll(() => sableState(page, ids.sableId)).toEqual({ wounds: -5, temp: 0, shields: [0] });

    // A surviving response whose #1 is a Needle that detonates (its Attack
    // gone, as above), with a visible and a hidden character beside Sable.
    // 40 → 22 (#1), → 18 (detonation 8 against DR 4), → −2 (#3): the form
    // can't show #3's Special Damage beforehand; the response card shows
    // the roll and the result after, without the hidden character's.
    const execution = `e2eOrphan${ids.sableId}`;
    const orphan = await page.evaluate(
      async ({ responseId, sableId, sceneId, systemId, execution, lane }) => {
        await game.actors.get(sableId)!.update({ "system.wounds.value": 40 });
        const scene = game.scenes.get(sceneId)!;
        for (const [name, y, hidden] of [["Visible Vera", 850, false], ["Hidden Hale", 1050, true]] as const) {
          const items = game.actors.get(sableId)!.toObject() as unknown as { items: { type: string }[] };
          const actor = (await Actor.create({ name, type: "pc", flags: { [systemId]: { e2eFixture: "bystander", e2eLane: lane } }, system: { wounds: { value: 3, temp: 0, upgrades: 0 } }, items: items.items.filter((i) => i.type === "race") } as unknown as Record<string, unknown>))!;
          await scene.createEmbeddedDocuments("Token", [{ name, actorId: actor.id, x: 1950, y, width: 1, height: 1, hidden, actorLink: true }]);
        }
        const source = game.messages.get(responseId)!;
        type Flag = { id: string; source: { execution: string }; rows: { test: number; lands: boolean }[]; snapshot: { execution: string; tests: { test: number; hits: { embedding: unknown }[] }[] } };
        const flag = JSON.parse(JSON.stringify((source.flags[systemId] as unknown as { responseCard: Flag }).responseCard)) as Flag;
        flag.id = execution;
        flag.source.execution = flag.snapshot.execution = execution;
        flag.rows.find((r) => r.test === 1)!.lands = true;
        flag.snapshot.tests.find((t) => t.test === 1)!.hits[0]!.embedding = { needle: 1, spike: false, arrow: false, impaled: false };
        const { ChatMessage } = globalThis as unknown as { ChatMessage: { create(data: object): Promise<{ id: string } | undefined> } };
        return (await ChatMessage.create({ content: source.content, flags: { [systemId]: { responseCard: flag } } }))!.id;
      },
      { responseId: response.id, sableId: ids.sableId, sceneId: ids.sceneId, systemId: SYSTEM_ID, execution, lane: fixtureLane },
    );
    await press(page, page.locator(`#chat [data-message-id="${orphan}"] [data-response-actions] button[data-apply-damage]`));
    await expect(form.locator("input[name='damageSelect']:checked")).toHaveCount(2);
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("40 → 2");
    await fixDice(page, [[10, 8]]);
    await form.locator("[data-damage-apply]").click();
    await expect(form).toHaveCount(0);
    const unmeasured = page.locator("#notifications .notification.warning", { hasText: "anyone within 1 m of Sable-127" });
    await expect(unmeasured).toHaveCount(0);
    await expect.poll(() => sableState(page, ids.sableId)).toEqual({ wounds: -2, temp: 0, shields: [0] });
    for (const client of [page, player.page]) {
      const line = client.locator(`#chat [data-message-id="${orphan}"] [data-card-supercombine]`);
      await expect(line).toHaveCount(1);
      await expect(line).toContainText("8 = 8");
      await expect(line).toContainText("Sable-127 #3.1 Torso 20");
      await expect(line).toContainText("Visible Vera");
      await expect(line).not.toContainText("Hidden Hale");
    }
    // The hidden character's: told to the GM, absent from what Sable's
    // owner is sent.
    await expect(page.locator("#notifications .notification.warning", { hasText: "Hidden Hale" })).toHaveCount(1);
    const owned = await player.page.evaluate((sableId) => JSON.stringify(game.actors.get(sableId)!.toObject()), ids.sableId);
    expect(owned).toContain("Visible Vera");
    expect(owned).not.toContain("Hidden Hale");
    // While an Attack card presents it, only that card does; once deleted,
    // the response's takes over.
    const orphanLine = page.locator(`#chat [data-message-id="${orphan}"] [data-card-supercombine]`);
    const presented = await page.evaluate(
      async ({ attack, orphan, systemId, execution }) => {
        const flags = JSON.parse(JSON.stringify(attack.flags)) as Record<string, { actionCard: { execution: string; resolution: { execution: string } } }>;
        flags[systemId]!.actionCard.execution = flags[systemId]!.actionCard.resolution.execution = execution;
        const { ChatMessage } = globalThis as unknown as { ChatMessage: { create(data: object): Promise<{ id: string } | undefined> } };
        // Whispered to this user: Foundry's chat popup throws if its message
        // is deleted while it animates in, and only this client is waited for.
        const id = (await ChatMessage.create({ content: attack.content, flags, whisper: [game.user!.id] }))!.id;
        await (ui as unknown as { chat: { updateMessage(m: unknown): Promise<void> } }).chat.updateMessage(game.messages.get(orphan));
        return id;
      },
      { attack: { content: attack.content, flags: attack.flags }, orphan, systemId: SYSTEM_ID, execution },
    );
    await expect(page.locator(`#chat [data-message-id="${presented}"] [data-card-supercombine]`)).toHaveCount(1);
    await expect(orphanLine).toHaveCount(0);
    await expect(page.locator("#chat-notifications .chat-log > :is(.spacer, [hidden])")).toHaveCount(0);
    await page.evaluate((id) => game.messages.get(id)!.delete(), presented);
    await expect(orphanLine).toHaveCount(1);

    // The same on a Scene in feet: the Blast can't be measured, so Sable's
    // own damage applies and the GM is told to check the rest by hand.
    const inFeet = await page.evaluate(
      async ({ orphan, sableId, sceneId, systemId, execution }) => {
        ui.notifications?.clear();
        await game.actors.get(sableId)!.update({ "system.wounds.value": 40 });
        await (game.scenes.get(sceneId)! as unknown as { update(data: object): Promise<unknown> }).update({ "grid.units": "ft" });
        const source = game.messages.get(orphan)!;
        const flag = JSON.parse(JSON.stringify((source.flags[systemId] as unknown as { responseCard: object }).responseCard)) as { id: string; source: { execution: string }; snapshot: { execution: string } };
        flag.id = flag.source.execution = flag.snapshot.execution = `${execution}ft`;
        const { ChatMessage } = globalThis as unknown as { ChatMessage: { create(data: object): Promise<{ id: string } | undefined> } };
        return (await ChatMessage.create({ content: source.content, flags: { [systemId]: { responseCard: flag } } }))!.id;
      },
      { orphan, sableId: ids.sableId, sceneId: ids.sceneId, systemId: SYSTEM_ID, execution },
    );
    await press(page, page.locator(`#chat [data-message-id="${inFeet}"] [data-response-actions] button[data-apply-damage]`));
    await expect(form.locator("input[name='damageSelect']:checked")).toHaveCount(2);
    await fixDice(page, [[10, 8]]);
    await form.locator("[data-damage-apply]").click();
    await expect(form).toHaveCount(0);
    await expect.poll(() => sableState(page, ids.sableId)).toEqual({ wounds: -2, temp: 0, shields: [0] });
    await expect(unmeasured).toHaveCount(1);
    await page.evaluate(async (orphan) => {
      ui.notifications?.clear();
      await game.messages.get(orphan)!.delete();
    }, orphan);
  } finally {
    await teardownAttack(page, ids.sceneId);
    await player.close();
  }
});

test("a delivered Effect's Duration formula is calculated for its target, from an Attack that deals no damage; dice and functions stay as written", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setupAttack(page, fixtureLane, "[E2E] Formula Duration");
  const form = page.locator(".dos100-apply-damage-window");
  let world: string[] = [];
  try {
    // TOU 70 on Sable and 40 on her shooter: 7 + 2 rounds, not 4 + 2.
    world = await page.evaluate(async ({ ids, action }) => {
      const duration = (formula: string) => ({ kind: "counted", formula, value: null, unit: "round", expiration: null, event: null, remaining: null });
      const effects = await Item.createDocuments([
        { name: "[E2E] Shaken", type: "effect", system: { duration: duration("@tou.mod + 2") } },
        { name: "[E2E] Dazzled", type: "effect", system: { duration: duration("max(1, 1D5 - @tou.mod)") } },
      ]);
      await game.actors.get(ids.sableId)!.items.getName("Human")!.update({ "system.baseCharacteristics.tou": 70 });
      await game.actors.get(ids.actorId)!.items.get(ids.rifle)!.update({
        [`system.actions.items.${action}.dealsDamage`]: false,
        [`system.actions.items.${action}.deliveries`]: effects.map((effect, i) => ({ id: `effect${i}`, effect: { uuid: effect.uuid, name: effect.name, img: effect.img }, recipient: "target", trigger: "hit", responseId: null, duration: { choice: "default", amount: "", expiration: null, anchor: null } })),
      });
      return effects.map((effect) => effect.uuid);
    }, { ids, action: ACTION });
    // Three Tests and nothing else is rolled; the hit is still confirmed,
    // for 0.
    const before = await sableState(page, ids.sableId);
    const attack = await fireAtSable(page, ids, true);
    expect(attack.rolls).toBe(3);
    await press(page, page.locator(`#chat [data-message-id="${attack.id}"] [data-card-controls] > button:last-child`));
    // One of the two hits, so each is delivered once.
    await form.locator("tr[data-damage-row='3.1'] input[name='damageSelect']").uncheck();
    await form.locator("[data-damage-apply]").click();
    await expect(form).toHaveCount(0);
    const stored = () => page.evaluate((id) => game.actors.get(id)!.items.filter((i) => i.type === "effect").map((i) => { const { formula, value, remaining } = (i.toObject().system as { duration: Record<string, unknown> }).duration; return [i.name, formula, value, remaining]; }).sort(), ids.sableId);
    // Each keeps its formula; what it comes to is read on the sheet. By name:
    // a batch's results needn't come back in the order given.
    await expect.poll(stored).toEqual([["[E2E] Dazzled", "max(1, 1D5 - @tou.mod)", null, null], ["[E2E] Shaken", "@tou.mod + 2", null, null]]);
    expect(await sableState(page, ids.sableId)).toEqual(before);
    const sheet = page.locator(`#${await openPcSheet(page, ids.sableId)}`);
    await sheet.locator('[role="tab"][data-group="primary"][data-tab="effects"]').click();
    const row = (name: string) => sheet.locator("tr", { hasText: name });
    await expect(row("[E2E] Shaken")).toContainText(/\b9 /);
    await expect(row("[E2E] Dazzled")).toContainText("max(1, 1D5 - @tou.mod)");
    // Live, as every formula is: her Toughness falling changes it.
    await page.evaluate(async (id) => { await game.actors.get(id)!.items.getName("Human")!.update({ "system.baseCharacteristics.tou": 50 }); }, ids.sableId);
    await expect(row("[E2E] Shaken")).toContainText(/\b7 /);
    await page.evaluate(async (id) => { await game.actors.get(id)!.sheet.close(); }, ids.sableId);
  } finally {
    await teardownAttack(page, ids.sceneId);
    await page.evaluate(async (uuids) => { for (const uuid of uuids) await (await fromUuid(uuid))?.delete(); }, world);
  }
});
