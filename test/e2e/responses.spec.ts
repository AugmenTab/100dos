// Responding to an Attack in a live world (Phase 19.7): what only Foundry
// can show. The rules, projections and markup are unit and browser tier
// (responses*.test.ts, response-*-view.test.ts, responses.spec.ts). One
// setup: a rifle on Auto (3) fired at Sable (Shield 10 / 60) on a Scene;
// Tests 1 and 3 hit, 2 misses. The card's controls appear only for Sable's
// owners; the dialog cancels without a trace, then rolls one Evasion and
// posts one response card, leaving the Attack, its user and Sable as they
// were.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPlayerClient } from "./support/second-client.js";

const ACTION = "fireAuto00000002";

test.describe.configure({ mode: "serial" });

async function setup(page: Page, lane: number) {
  const { actorId } = await resetFixtures(page, lane);
  return page.evaluate(async ({ actorId, action, systemId, lane }) => {
    for (const m of game.messages.contents.filter((m) => ((m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`))) await m.delete();
    for (const s of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await s.delete();
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, id === "wfr" || id === "agi" ? 50 : 40]));
    const human = {
      name: "Human",
      type: "race",
      system: {
        active: true,
        baseCharacteristics: lineup,
        baseSize: "normal",
        bodyLocations: {
          head: { type: "head", label: "Head", placement: "none", order: 0, hit: { from: 1, to: 10 } },
          torso: { type: "torso", label: "Torso", placement: "none", order: 0, hit: { from: 11, to: 60 } },
          left: { type: "arm", label: "Left Arm", placement: "left", order: 0, hit: { from: 61, to: 80 } },
          right: { type: "arm", label: "Right Arm", placement: "right", order: 0, hit: { from: 81, to: 100 } },
        },
      },
    };
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [
      human,
      {
        name: "Rifle",
        type: "weapon",
        system: {
          carried: true,
          equipped: true,
          wielding: "twoHanded",
          ammunition: { type: "detachable", families: ["stanag"], caliber: "9mm", magazineId: null },
          actions: {
            items: {
              [action]: {
                id: action, name: "Fire", type: "rangedAttack", activation: { type: "full", cost: null },
                uses: { per: "day", value: 5, max: 5, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 0, formula: "", perAttack: false } },
                range: { type: "meters", value: "100" },
                attack: { held: "default", characteristic: "wfr", bonus: "", critical: { success: 1, failure: 100 }, firingModes: [{ id: "auto", firing: { type: "automatic", rate: "3" }, charge: null }] },
                damage: { dice: { count: "2", die: "d10" }, base: "8", pierce: "6", types: ["piercing"], specialDamageBonus: "" },
              },
            },
          },
        },
      },
      { name: "Box", type: "magazine", system: { carried: true, equipped: false, family: "STANAG", caliber: "9mm", capacity: 10 } },
      { name: "Rounds", type: "ammunition", system: { carried: true, caliber: "9mm", abbreviation: "FMJ", quantity: 10, weight: { actual: { base: 0.01 }, felt: { base: 0.01 } }, price: { base: 1 } } },
    ]);
    const id = (name: string) => actor.items.getName(name)!.id;
    const api = game.dos100.inventory;
    const plan = api.planners.planRefill(api.view(actor), id("Box"), [{ snapshot: api.snapshot(actor.items.get(id("Rounds"))), quantity: 1 }]);
    if (!plan.ok) throw new Error(JSON.stringify(plan));
    await api.submit(actor, plan.value, "[E2E] setup");
    await actor.items.get(id("Rifle"))!.update({ "system.ammunition.magazineId": id("Box") });
    // Sable: a character with a Harness at 10 of 60.
    const sable = (await Actor.create({
      name: "Sable-127",
      type: "pc",
      flags: { [systemId]: { e2eFixture: "bystander", e2eLane: lane } },
      system: { skills: { evasion: { name: "Evasion", difficulty: "basic", type: [], training: "plus10", characteristic: "agi", characteristics: ["agi", "wfm"], pinned: false, description: "" } } },
      items: [human, { name: "Harness", type: "gear", system: { equipped: true, energyShield: { stacking: "exclusive", integrity: 60, rechargeDelay: 2, rechargeRate: 5 } } }],
    } as unknown as Record<string, unknown>))!;
    await game.dos100.energyShields.settled(sable);
    await sable.update({ [`system.energyShields.sources.${sable.items.getName("Harness")!.id}.integrity`]: 10 });
    const scene = (await Scene.create({ name: "[E2E] Responses", width: 4000, height: 2000, padding: 0, grid: { type: 1, size: 100, distance: 1, units: "m" }, flags: { [systemId]: { e2eLane: lane } } }))!;
    await scene.createEmbeddedDocuments("Token", [
      { name: actor.name, actorId: actor.id, x: 950, y: 950, width: 1, height: 1, disposition: 1 },
      { name: "Sable-127", actorId: sable.id, x: 1950, y: 950, width: 1, height: 1, disposition: -1, actorLink: true },
    ]);
    await scene.activate();
    await game.settings.set("core", "messageMode", "public");
    return { actorId, sableId: sable.id, rifle: id("Rifle"), box: id("Box"), sceneId: scene.id };
  }, { actorId, action: ACTION, systemId: SYSTEM_ID, lane });
}

// Native dice in order: [faces, value] for each die drawn.
const fix = (page: Page, dice: [number, number][]) =>
  page.evaluate((dice) => {
    const holder = window as unknown as { originalUniform?: () => number };
    holder.originalUniform ??= CONFIG.Dice.randomUniform;
    const queue = [...dice];
    CONFIG.Dice.randomUniform = () => {
      const next = queue.shift();
      return next === undefined ? holder.originalUniform!() : 1 - (next[1] - 0.5) / next[0];
    };
  }, dice);

type Flagged = { id: string; content: string; rolls: number; whisper: number; flags: Record<string, unknown> };

const messages = (page: Page) =>
  page.evaluate(() => game.messages.contents.map((m) => ({ id: m.id!, content: m.content, rolls: m.rolls.length, whisper: m.whisper.length, flags: m.flags })) as Flagged[]);

const sableState = (page: Page, sableId: string) =>
  page.evaluate((sableId) => {
    const system = game.actors.get(sableId)!.toObject().system as unknown as { wounds: { value: number }; energyShields: { sources: Record<string, { integrity: number }> } };
    return { wounds: system.wounds.value, shields: Object.values(system.energyShields.sources).map((s) => s.integrity) };
  }, sableId);

test("a defender responds from the Attack card: owners only, cancel leaves no trace, one Evasion rolls and posts its own card", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setup(page, fixtureLane);
  const player = await openPlayerClient(browser, fixtureLane);
  const window = page.locator(".dos100-response-window");
  try {
    // The canvas is off: the user's target set is given directly.
    await page.evaluate(({ sceneId }) => {
      const document = game.scenes.get(sceneId)!.tokens.getName("Sable-127")! as unknown as { actor: unknown };
      const user = game.user as unknown as { targets: unknown };
      (window as unknown as { originalTargets?: unknown }).originalTargets = user.targets;
      user.targets = new Set([{ document, actor: document.actor }]);
    }, { sceneId: ids.sceneId });
    // Tests: 05 hits, 95 misses, 15 hits; each with its two damage dice.
    await fix(page, [[100, 5], [10, 5], [10, 5], [100, 95], [10, 4], [10, 4], [100, 15], [10, 6], [10, 6]]);
    await page.evaluate(({ actorId, itemId, actionId }) => {
      const item = game.actors.get(actorId)!.items.get(itemId) as unknown as { useAction(id: string): Promise<void> };
      void item.useAction(actionId);
    }, { actorId: ids.actorId, itemId: ids.rifle, actionId: ACTION });
    await page.locator(".dos100-action-use-window [data-use-roll]").click();
    const mine = (m: Flagged) => ((m.flags[SYSTEM_ID] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${ids.actorId}`);
    await expect.poll(async () => (await messages(page)).filter(mine).length).toBe(1);
    const attack = (await messages(page)).find(mine)!;
    const responses = async () => (await messages(page)).filter((m) => (m.flags[SYSTEM_ID] as { responseCard?: { source: { messageId: string } } } | undefined)?.responseCard?.source.messageId === attack.id);
    const card = page.locator(`#chat [data-message-id="${attack.id}"]`);
    const before = { sable: await sableState(page, ids.sableId), content: attack.content, flag: JSON.stringify(attack.flags) };

    // One control row under Sable's heading, only for her owners: the GM
    // sees it; the Player sees the card but no controls until given Sable.
    const controls = card.locator("[data-card-controls] button[data-respond='evade']");
    await expect(controls).toHaveCount(1);
    // By keyboard: the narrow log here scrolls the card out of reach of a pointer.
    const evade = async () => {
      await controls.focus();
      await page.keyboard.press("Enter");
    };
    await expect(card.locator("[data-card-target] + [data-card-controls]")).toHaveCount(1);
    const theirs = player.page.locator(`#chat [data-message-id="${attack.id}"]`);
    await expect(theirs.locator("[data-action-card]")).toHaveCount(1);
    await expect(theirs.locator("[data-card-controls]")).toHaveCount(0);

    // The dialog: every executed Test, Sable's two hits checked, an Evade TN
    // for each; Cancel posts nothing and changes nothing.
    await evade();
    await expect(window).toHaveCount(1);
    await expect(window.locator("[data-response-row]")).toHaveCount(3);
    await expect(window.locator("[data-row-select]:checked")).toHaveCount(2);
    await expect(window.locator("[data-response-tn]")).toHaveCount(2);
    await expect(window.locator("[data-response-base]")).toHaveAttribute("aria-label", "Evade · AGI 60");
    await expect(window.locator("[data-scenario='0']")).toContainText("10");
    await window.locator("[data-action='cancelDialog']").click();
    await expect(window).toHaveCount(0);
    expect(await responses()).toHaveLength(0);

    // Again, by keyboard where it counts: Test 3 is left unopposed, Test 1
    // evaded with an 05.
    await evade();
    await window.locator("[data-row-select='3']").uncheck();
    await expect(window.locator("[data-response-roll]")).toHaveText("Roll 1 Evasion");
    await fix(page, [[100, 5]]);
    await window.locator("[data-response-roll]").focus();
    await page.keyboard.press("Enter");
    await expect(window).toHaveCount(0);
    await expect.poll(async () => (await responses()).length).toBe(1);
    const response = (await responses())[0]!;
    type Row = { test: number; outcome: string; lands: boolean; attempt: { roll: number; tn: number } | null };
    const flag = (response.flags[SYSTEM_ID] as { responseCard: { version: number; defender: { name: string }; source: { messageId: string }; rows: Row[] } }).responseCard;
    expect(flag).toMatchObject({ version: 1, defender: { name: "Sable-127" }, source: { messageId: attack.id } });
    expect(flag.rows.map((r) => [r.test, r.outcome, r.lands])).toEqual([[1, "evaded", false], [2, "miss", false], [3, "unopposed", true]]);
    expect(response.rolls).toBe(1);
    expect(response.whisper).toBe(0);
    expect(response.content).toContain("1 Hit Remains · #3");
    // The Attack, its card and Sable are as they were.
    const after = (await messages(page)).find((m) => m.id === attack.id)!;
    expect(after.content).toBe(before.content);
    expect(JSON.stringify(after.flags)).toBe(before.flag);
    expect(await sableState(page, ids.sableId)).toEqual(before.sable);

    // The weapon deleted: the card's frozen snapshot still opens the dialog.
    await page.evaluate(async ({ actorId, rifle }) => { await game.actors.get(actorId)!.items.get(rifle)!.delete(); }, { actorId: ids.actorId, rifle: ids.rifle });
    await evade();
    await expect(window.locator("[data-response-row]")).toHaveCount(3);
    await window.locator("form").press("Escape");
    await expect(window).toHaveCount(0);

    // Given Sable, the Player sees her controls.
    await page.evaluate(async ({ sableId, userId }) => { await game.actors.get(sableId)!.update({ ownership: { [userId]: 3 } }); }, { sableId: ids.sableId, userId: player.userId });
    await player.reload();
    await expect(player.page.locator(`#chat [data-message-id="${attack.id}"] [data-card-controls] button[data-respond='evade']`)).toHaveCount(1);

    // A card from before responses were automated says so, once.
    await page.evaluate(async ({ id, systemId }) => {
      const message = game.messages.get(id)!;
      const flags = structuredClone(message.flags) as Record<string, { actionCard: { resolution: Record<string, unknown> } }>;
      delete flags[systemId]!.actionCard.resolution.opposition;
      await message.update({ flags }, { recursive: false });
    }, { id: attack.id, systemId: SYSTEM_ID });
    await expect(card.locator("[data-card-controls-older]")).toHaveCount(1);
    await expect(card.locator("[data-card-controls]")).toHaveCount(0);
  } finally {
    await page.evaluate(async ({ sceneId }) => {
      const holder = window as unknown as { originalUniform?: () => number; originalTargets?: unknown };
      if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
      if (holder.originalTargets) (game.user as unknown as { targets: unknown }).targets = holder.originalTargets;
      await game.scenes.get(sceneId)?.delete();
    }, { sceneId: ids.sceneId });
    await player.close();
  }
});
