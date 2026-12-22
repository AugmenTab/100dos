// Named responses and damage from a non-Attack card in a live world (Phase
// 19.9): what only Foundry can show. The rules, arithmetic and markup are
// unit and browser tier (named-response.test.ts, payload-damage.test.ts,
// named-responses.spec.ts). One setup: a tokenless user whose Dread Voice
// (INT 70, 2D10, Pierce 3) allows Courage (Opposed) and Endure
// (Resistance), Poisons on a failed Courage and Shakes on damage, and whose
// Gas only allows Endure; Sable (CRG 70, Shield 6 / 60, 43 Wounds, 3
// Temporary, DR 4) and a hidden Ghost on a Scene. This suite runs without a
// canvas, so targets and controlled tokens are supplied where it would
// report them.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { fixDice, messages, press, sableState } from "./support/attack-fixture.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPlayerClient } from "./support/second-client.js";

const DREAD = "dreadVoice000002";
const GAS = "gasCloud00000002";

type Ids = { actorId: string; item: string; sableId: string; ghostId: string; sceneId: string; effects: string[] };

async function setup(page: Page, lane: number): Promise<Ids> {
  const { actorId } = await resetFixtures(page, lane);
  return page.evaluate(async ({ actorId, dread, gas, systemId, lane }) => {
    for (const s of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await s.delete();
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, id === "int" || id === "crg" ? 70 : 40]));
    const human = { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: { head: { type: "head", label: "Head", placement: "none", order: 0 }, torso: { type: "torso", label: "Torso", placement: "none", order: 0 } } } };
    const effects = await Promise.all(["Poisoned", "Shaken"].map(async (name) => (await Item.create({ name: `[E2E] ${name} ${lane}`, type: "effect" } as unknown as Record<string, unknown>))!));
    const delivery = (id: string, effect: { uuid: string; name: string; img: string }, trigger: string, responseId: string | null) => ({ id, effect: { uuid: effect.uuid, name: effect.name, img: effect.img }, recipient: "target", trigger, responseId, duration: { choice: "default", amount: "", expiration: null, anchor: null } });
    const test = (characteristic: string) => ({ id: characteristic, basis: { type: "characteristic", characteristic }, bonus: "", critical: { success: 1, failure: 100 } });
    const uses = { per: "day", value: 5, max: 5, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } };
    const endure = { id: "endure", name: "Endure", resolution: "resistance", options: [test("tou")] };
    const user = game.actors.get(actorId)!;
    await user.createEmbeddedDocuments("Item", [
      human,
      {
        name: "Dread",
        type: "gear",
        system: {
          actions: {
            items: {
              [dread]: {
                id: dread, name: "Dread Voice", type: "other", activation: { type: "full", cost: null }, uses, dealsDamage: true, tests: [test("int")], onFailure: { consume: true, roll: false },
                damage: { dice: { count: "2", die: "d10" }, base: "0", pierce: "3", types: [], specialDamageBonus: "" },
                responses: [{ id: "courage", name: "Courage", resolution: "opposed", options: [test("crg")] }, endure],
                deliveries: [delivery("poison", effects[0]! as never, "responseFailure", "courage"), delivery("shake", effects[1]! as never, "damage", null)],
              },
              [gas]: { id: gas, name: "Gas", type: "other", activation: { type: "full", cost: null }, uses, tests: [], responses: [endure] },
            },
          },
        },
      },
    ]);
    const body = async (name: string, extra: object, items: object[] = []) => (await Actor.create({ name, type: "pc", flags: { [systemId]: { e2eFixture: "bystander", e2eLane: lane } }, system: extra, items: [human, ...items] } as unknown as Record<string, unknown>))!;
    const sable = await body("Sable-127", { wounds: { value: 40, temp: 3, upgrades: 0 } }, [{ name: "Harness", type: "gear", system: { equipped: true, energyShield: { stacking: "exclusive", integrity: 60, rechargeDelay: 2, rechargeRate: 5 } } }, { name: "Iron Nerve", type: "trait", system: { active: true, changes: { conditional: [{ id: "nerve", enabled: true, target: "crgTests", value: "Against fear", modifier: 10, source: { id: "", name: "" } }] } } }]);
    const ghost = await body("Ghost", { wounds: { value: 10, temp: 0, upgrades: 0 } });
    await game.dos100.energyShields.settled(sable);
    await sable.update({ "system.wounds.value": 43, [`system.energyShields.sources.${sable.items.getName("Harness")!.id}.integrity`]: 6 });
    const scene = (await Scene.create({ name: "[E2E] Named Responses", width: 2000, height: 2000, padding: 0, flags: { [systemId]: { e2eLane: lane } } }))!;
    await scene.createEmbeddedDocuments("Token", [
      { name: "Sable-127", actorId: sable.id, actorLink: true, x: 0, y: 0 },
      { name: "Ghost", actorId: ghost.id, actorLink: true, x: 100, y: 0, hidden: true },
    ]);
    await game.settings.set("core", "messageMode", "public");
    await ui.sidebar.changeTab("chat", "primary");
    return { actorId, item: user.items.getName("Dread")!.id, sableId: sable.id, ghostId: ghost.id, sceneId: scene.id, effects: effects.map((e) => (e as unknown as { id: string }).id) };
  }, { actorId, dread: DREAD, gas: GAS, systemId: SYSTEM_ID, lane });
}

// The tokens this client targets, and those it controls.
const point = (page: Page, sceneId: string, targets: string[], controlled: string[]) =>
  page.evaluate(({ sceneId, targets, controlled }) => {
    const tokens = game.scenes.get(sceneId)!.tokens;
    const of = (names: string[]) => names.map((name) => tokens.getName(name) as unknown as { actor: unknown }).map((document) => ({ document, actor: document.actor }));
    const user = game.user as unknown as { targets: unknown };
    (window as unknown as { originalTargets?: unknown }).originalTargets ??= user.targets;
    user.targets = new Set(of(targets));
    Object.defineProperty((globalThis as unknown as { canvas: object }).canvas, "tokens", { configurable: true, value: { controlled: of(controlled) } });
  }, { sceneId, targets, controlled });

type Card = { id: string; content: string; whisper: number; flags: Record<string, unknown> };
type Attempt = { outcome: string; reason: string; responder: { roll: number; tn: number }; contributions: { label: string; value: number }[] };
type Flags = { actionCard?: { actorUuid: string; withheld?: true }; namedResponse?: { responder: { name: string }; attempt: Attempt; snapshot: { source: { actorUuid: string } } } };

const flagsOf = (m: Card) => (m.flags[SYSTEM_ID] ?? {}) as Flags;
const cards = async (page: Page, ids: Ids) => ((await messages(page)) as Card[]).filter((m) => flagsOf(m).actionCard?.actorUuid === `Actor.${ids.actorId}`);
const responses = async (page: Page, ids: Ids) => ((await messages(page)) as Card[]).filter((m) => flagsOf(m).namedResponse?.snapshot.source.actorUuid === `Actor.${ids.actorId}`);

async function use(page: Page, ids: Ids, action: string, dice: [number, number][]): Promise<Card> {
  const before = (await cards(page, ids)).map((m) => m.id);
  await fixDice(page, dice);
  await page.evaluate(({ actorId, item, action }) => void (game.actors.get(actorId)!.items.get(item) as unknown as { useAction(id: string): Promise<void> }).useAction(action), { ...ids, action });
  await page.locator(".dos100-action-use-window [data-use-roll]").click();
  await expect(page.locator(".dos100-action-use-window")).toHaveCount(0);
  const fresh = async () => (await cards(page, ids)).filter((m) => !before.includes(m.id) && !flagsOf(m).actionCard!.withheld);
  await expect.poll(async () => (await fresh()).length).toBe(1);
  return (await fresh())[0]!;
}

const stored = (page: Page, id: string) => page.evaluate((id) => JSON.stringify(game.messages.get(id)!.toObject()), id);
const effectsOn = (page: Page, actorId: string) => page.evaluate((id) => game.actors.get(id)!.items.filter((i) => i.type === "effect").map((i) => i.name!.replace(/^\[E2E\] | \d+$/g, "")).sort(), actorId);

test("named responses post their own immutable cards, and their damage applies once from either card, for owners alone", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setup(page, fixtureLane);
  const player = await openPlayerClient(browser, fixtureLane);
  const respond = page.locator(".dos100-response-window");
  const damage = page.locator(".dos100-apply-damage-window");
  const on = (client: Page, id: string) => client.locator(`#chat [data-message-id="${id}"]`);
  const warning = (text: string) => page.locator("#notifications .notification.warning", { hasText: text });
  const charges = () => page.evaluate(({ actorId, item, dread }) => (game.actors.get(actorId)!.items.get(item)!.system as unknown as { actions: { items: Record<string, { uses: { value: number } }> } }).actions.items[dread]!.uses.value, { ...ids, dread: DREAD });
  const pools = damage.locator("[data-damage-pool] span");
  try {
    await page.evaluate(async ({ sableId, userId }) => {
      await game.actors.get(sableId)!.update({ [`ownership.${userId}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
    }, { sableId: ids.sableId, userId: player.userId });
    await player.reload();
    await player.page.evaluate(() => ui.sidebar.changeTab("chat", "primary"));

    // A hidden recipient is on the GMs' companion alone, with controls there.
    await point(page, ids.sceneId, ["Sable-127", "Ghost"], []);
    const dread = await use(page, ids, DREAD, [[100, 41], [10, 9], [10, 8]]);
    const original = await stored(page, dread.id);
    const spent = await charges();
    const buttons = ["Courage", "Endure", "Apply Damage"];
    await expect(on(page, dread.id).locator("[data-card-controls] button")).toHaveText(buttons);
    await expect(on(player.page, dread.id).locator("[data-card-controls] button")).toHaveText(buttons);
    const companion = (await cards(page, ids)).find((m) => flagsOf(m).actionCard!.withheld)!;
    await expect(on(page, companion.id).locator("[data-card-hidden] + [data-card-controls] button")).toHaveText(buttons);
    expect(JSON.stringify(dread)).not.toContain("Ghost");
    await expect(on(player.page, companion.id)).toHaveCount(0);

    // The Player's Sable ties 2 DoS and Modifier 7, then 6/6, 4/8: she
    // wins. A doubled click rolls once.
    const theirs = player.page.locator(".dos100-response-window");
    await press(player.page, on(player.page, dread.id).getByRole("button", { name: "Courage" }));
    await expect(theirs.locator("[data-response-source]")).toContainText("41 / 70 · 2 DoS · Damage 17");
    await theirs.getByLabel("Situational Modifier").fill("-10");
    await theirs.getByLabel("Situational Modifier").press("Tab");
    await expect(theirs.locator("[data-response-base]")).toHaveText("60TN");
    await theirs.getByLabel("Situational Modifier").fill("0");
    await theirs.getByLabel("Situational Modifier").press("Tab");
    await expect(theirs.locator("[data-response-base]")).toHaveText("70TN");
    await fixDice(player.page, [[100, 49], [10, 6], [10, 6], [10, 4], [10, 8]]);
    await theirs.locator("[data-response-roll]").dblclick();
    await expect(theirs).toHaveCount(0);
    await expect.poll(async () => (await responses(page, ids)).length).toBe(1);
    const won = (await responses(page, ids))[0]!;
    expect(flagsOf(won).namedResponse).toMatchObject({ responder: { name: "Sable-127" }, attempt: { outcome: "won", reason: "rolloff" } });
    await expect(on(page, won.id).locator("[data-response-result]")).toHaveText("Sable-127 Won");
    await expect(on(page, won.id).locator("[data-decisive]")).toHaveText("8");
    expect(await effectsOn(page, ids.sableId)).toEqual([]);

    // Won, its damage starts excluded; included by hand, Direct passes the
    // shield: 6 / 0 / 29, written once, delivering its Shaken.
    await press(page, on(page, won.id).locator("[data-apply-damage]"));
    await expect(pools).toHaveText(["6 → 6 / 60", "3 → 3", /^43 → 43/]);
    await expect(damage.locator("[data-damage-apply]")).toBeDisabled();
    await damage.locator("input[name='include']").check();
    await expect(pools).toHaveText(["6 → 6 / 60", "3 → 0", /^43 → 29/]);
    await damage.locator("[data-action='cancelDialog']").click();
    await expect(damage).toHaveCount(0);
    expect(await sableState(page, ids.sableId)).toEqual({ wounds: 43, temp: 3, shields: [6] });
    await press(page, on(page, won.id).locator("[data-apply-damage]"));
    await damage.locator("input[name='include']").check();
    await damage.locator("[data-damage-apply]").dblclick();
    await expect(damage).toHaveCount(0);
    await expect.poll(() => sableState(page, ids.sableId)).toEqual({ wounds: 29, temp: 0, shields: [6] });
    await expect.poll(() => effectsOn(page, ids.sableId)).toEqual(["Shaken"]);

    // Another attempt, lost, whose message is refused (its logged stop
    // provoked here on purpose): the form keeps the roll and only posts it
    // again. Its own card, Poisoned once.
    await press(page, on(page, dread.id).getByRole("button", { name: "Courage" }));
    const nerve = respond.getByRole("checkbox", { name: "Iron Nerve" });
    await nerve.focus();
    await page.keyboard.press("Space");
    await expect(respond.locator("[data-response-base]")).toHaveText("80TN");
    await expect(nerve).toBeFocused();
    await fixDice(page, [[100, 95], [100, 2]]);
    await page.evaluate(() => {
      Hooks.once("preCreateChatMessage", () => false);
      const holder = window as unknown as { originalError?: typeof console.error };
      holder.originalError = console.error;
      console.error = (...args: unknown[]) => {
        if (args[0] !== "100DOS | Response failed") holder.originalError!(...args);
      };
    });
    await press(page, respond.locator("[data-response-roll]"));
    await expect(respond.locator("[data-response-roll]")).toHaveText("Post Result");
    await expect(respond.getByLabel("Situational Modifier")).toBeDisabled();
    await expect(nerve).toBeChecked();
    await expect(nerve).toBeDisabled();
    expect(await responses(page, ids)).toHaveLength(1);
    await page.evaluate(() => {
      console.error = (window as unknown as { originalError: typeof console.error }).originalError;
    });
    await press(page, respond.locator("[data-response-roll]"));
    await expect.poll(async () => (await responses(page, ids)).length).toBe(2);
    await expect.poll(() => effectsOn(page, ids.sableId)).toEqual(["Poisoned", "Shaken"]);
    const lost = (await responses(page, ids)).find((m) => m.id !== won.id)!;
    expect(flagsOf(lost).namedResponse!.attempt).toMatchObject({ outcome: "lost", responder: { roll: 95, tn: 80 }, contributions: [{ value: 70 }, { label: "Iron Nerve", value: 10 }] });

    // Nothing was spent again, and neither earlier message changed.
    expect(await charges()).toBe(spent);
    expect(await stored(page, dread.id)).toBe(original);

    // The source and its card deleted: the lost response still applies, at
    // a chosen location. Changed behind the form's back, nothing is
    // written until the refreshed figures are applied.
    await page.evaluate(async ({ actorId, item, id }) => {
      await game.actors.get(actorId)!.items.get(item)!.update({ name: "Dread (Renamed)" });
      await game.messages.get(id)!.delete();
    }, { ...ids, id: dread.id });
    await press(page, on(page, lost.id).locator("[data-apply-damage]"));
    await expect(damage.locator("input[name='include']")).toBeChecked();
    await damage.getByRole("button", { name: "Location", exact: true }).click();
    await expect(damage.locator("[data-damage-apply]")).toBeDisabled();
    await damage.getByLabel("Body Location").selectOption("torso");
    // 17 − 6 shield − 4 DR.
    await expect(pools).toHaveText(["6 → 0 / 60", "0 → 0", /^29 → 22/]);
    await page.evaluate(async (sableId) => {
      const app = [...foundry.applications.instances.values()].find((a) => a.element?.classList.contains("dos100-apply-damage-window")) as unknown as { render?: unknown };
      app.render = () => Promise.resolve(app);
      await game.actors.get(sableId)!.update({ "system.wounds.value": 28 });
      delete app.render;
    }, ids.sableId);
    await damage.locator("[data-damage-apply]").click();
    await expect(warning("defenses changed")).toHaveCount(1);
    await expect(pools).toHaveText(["6 → 0 / 60", "0 → 0", /^28 → 21/]);
    expect(await sableState(page, ids.sableId)).toEqual({ wounds: 28, temp: 0, shields: [6] });
    await damage.locator("[data-damage-apply]").click();
    await expect.poll(() => sableState(page, ids.sableId)).toEqual({ wounds: 21, temp: 0, shields: [0] });

    // A failed Test whose policy rolls nothing: responses, no damage.
    await point(page, ids.sceneId, ["Sable-127"], []);
    const failed = await use(page, ids, DREAD, [[100, 95]]);
    await expect(on(page, failed.id).locator("[data-card-controls] button")).toHaveText(["Courage", "Endure"]);

    // Ghost alone targeted, Sable controlled by both: the public card says
    // nothing of a target and offers no response or damage to anybody, so
    // Sable never answers for Ghost, whose own are on the companion.
    const fallback = async (client: Page) => {
      await point(client, ids.sceneId, [], ["Sable-127"]);
      await client.evaluate(() => ui.sidebar.changeTab("chat", "primary"));
    };
    await fallback(player.page);
    await point(page, ids.sceneId, ["Ghost"], ["Sable-127"]);
    const alone = await use(page, ids, DREAD, [[100, 41], [10, 9], [10, 8]]);
    expect(JSON.stringify(alone)).not.toContain("Ghost");
    for (const client of [page, player.page]) {
      await expect(on(client, alone.id).locator("[data-card-payload]")).toHaveCount(1);
      await expect(on(client, alone.id).locator("[data-card-recipient], [data-card-controls]")).toHaveCount(0);
    }
    const execution = (m: Card) => (flagsOf(m).actionCard as unknown as { execution: string }).execution;
    const secret = (await cards(page, ids)).find((m) => flagsOf(m).actionCard!.withheld && execution(m) === execution(alone))!;
    await expect(on(player.page, secret.id)).toHaveCount(0);
    await expect(on(page, secret.id).locator("[data-card-hidden]")).toHaveText("Ghost");
    await expect(on(page, secret.id).locator("[data-card-hidden] + [data-card-controls] button")).toHaveText(buttons);
    await press(page, on(page, secret.id).getByRole("button", { name: "Endure" }));
    await expect(respond).toContainText("Ghost");
    await expect(respond).not.toContainText("Sable-127");
    await respond.locator("[data-action='cancelDialog']").click();
    await expect(respond).toHaveCount(0);

    // Response only, at nobody: still a card. The click needs somebody, and
    // one of several is chosen, never assumed. A blind roll stays the GMs'.
    await point(page, ids.sceneId, [], []);
    const gas = await use(page, ids, GAS, []);
    const endure = on(page, gas.id).getByRole("button", { name: "Endure" });
    await expect(on(page, gas.id).locator("[data-card-controls] button")).toHaveText(["Endure"]);
    await expect(on(page, gas.id).locator("[data-card-recipient]")).toHaveText("No Token Targeted");
    // The Player's controlled Sable may answer this one.
    await press(player.page, on(player.page, gas.id).getByRole("button", { name: "Endure" }));
    await expect(theirs).toContainText("Sable-127");
    await theirs.locator("[data-action='cancelDialog']").click();
    await expect(theirs).toHaveCount(0);
    await press(page, endure);
    await expect(warning("Select a token to respond with.")).toHaveCount(1);
    await point(page, ids.sceneId, [], ["Sable-127", "Ghost"]);
    await press(page, endure);
    await expect(respond.locator("[data-response-roll]")).toBeDisabled();
    await respond.getByLabel("Responding As").selectOption({ label: "Ghost" });
    await expect(respond.locator("[data-response-base]")).toHaveText("40TN");
    await fixDice(page, [[100, 5]]);
    await press(page, respond.locator("[data-response-roll]"));
    await expect.poll(async () => (await responses(page, ids)).length).toBe(3);
    const ghost = (await responses(page, ids)).find((m) => flagsOf(m).namedResponse!.responder.name === "Ghost")!;
    expect(flagsOf(ghost).namedResponse!.attempt.outcome).toBe("resisted");
    // A hidden responder's result goes to the GMs.
    expect(ghost.whisper).toBeGreaterThan(0);
    await expect(on(page, ghost.id).locator("[data-response-result]")).toHaveText("Ghost Resisted");
    await expect(on(page, ghost.id).locator("[data-apply-damage]")).toHaveCount(0);
  } finally {
    await page.evaluate(async ({ sceneId, effects }) => {
      const holder = window as unknown as { originalUniform?: () => number; originalTargets?: unknown };
      if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
      if (holder.originalTargets) (game.user as unknown as { targets: unknown }).targets = holder.originalTargets;
      delete holder.originalTargets;
      delete (globalThis as unknown as { canvas: { tokens?: unknown } }).canvas.tokens;
      await game.scenes.get(sceneId)?.delete();
      for (const id of effects) await game.items.get(id)?.delete();
    }, ids);
    await player.close();
  }
});
