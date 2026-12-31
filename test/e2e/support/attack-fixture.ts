// A rifle on Auto (3) and Sable-127 on a Scene (Phases 19.7–19.8): the
// live setup the response and Apply Damage specs share. The shooter is
// this lane's fixture PC; Sable is a bystander character with Evasion, a
// Harness at 10 of 60 and 40 Wounds, on a human anatomy with hit ranges.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./constants.js";
import { expect } from "./diagnostics.js";
import { resetFixtures } from "./fixtures.js";

export const ACTION = "fireAuto00000002";

export type AttackFixture = { actorId: string; sableId: string; rifle: string; box: string; sceneId: string };

export async function setupAttack(page: Page, lane: number, scene: string): Promise<AttackFixture> {
  const { actorId } = await resetFixtures(page, lane);
  return page.evaluate(async ({ actorId, action, systemId, lane, scene }) => {
    (window as unknown as { earlierMessages?: Set<string> }).earlierMessages = new Set(game.messages.contents.map((m) => m.id!));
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
    const sable = (await Actor.create({
      name: "Sable-127",
      type: "pc",
      flags: { [systemId]: { e2eFixture: "bystander", e2eLane: lane } },
      system: {
        wounds: { value: 40, temp: 0, upgrades: 0 },
        skills: { evasion: { name: "Evasion", difficulty: "basic", type: [], training: "plus10", characteristic: "agi", characteristics: ["agi", "wfm"], pinned: false, description: "" } },
      },
      items: [human, { name: "Harness", type: "gear", system: { equipped: true, energyShield: { stacking: "exclusive", integrity: 60, rechargeDelay: 2, rechargeRate: 5 } } }],
    } as unknown as Record<string, unknown>))!;
    await game.dos100.energyShields.settled(sable);
    await sable.update({ [`system.energyShields.sources.${sable.items.getName("Harness")!.id}.integrity`]: 10 });
    const created = (await Scene.create({ name: scene, width: 4000, height: 2000, padding: 0, grid: { type: 1, size: 100, distance: 1, units: "m" }, flags: { [systemId]: { e2eLane: lane } } }))!;
    await created.createEmbeddedDocuments("Token", [
      { name: actor.name, actorId: actor.id, x: 950, y: 950, width: 1, height: 1, disposition: 1 },
      { name: "Sable-127", actorId: sable.id, x: 1950, y: 950, width: 1, height: 1, disposition: -1, actorLink: true },
    ]);
    await created.activate();
    await game.settings.set("core", "messageMode", "public");
    return { actorId, sableId: sable.id, rifle: id("Rifle"), box: id("Box"), sceneId: created.id };
  }, { actorId, action: ACTION, systemId: SYSTEM_ID, lane, scene });
}

// Native dice in order: [faces, value] for each die drawn.
export const fixDice = (page: Page, dice: [number, number][]) =>
  page.evaluate((dice) => {
    const holder = window as unknown as { originalUniform?: () => number };
    holder.originalUniform ??= CONFIG.Dice.randomUniform;
    const queue = [...dice];
    CONFIG.Dice.randomUniform = () => {
      const next = queue.shift();
      return next === undefined ? holder.originalUniform!() : 1 - (next[1] - 0.5) / next[0];
    };
  }, dice);

export type Flagged = { id: string; content: string; rolls: number; whisper: number; flags: Record<string, unknown> };

// What has been posted since setupAttack. The test world keeps every run's
// cards, and copying them all out of the browser took over a second a read.
export const messages = (page: Page) =>
  page.evaluate(() => game.messages.contents.filter((m) => !(window as unknown as { earlierMessages?: Set<string> }).earlierMessages?.has(m.id!)).map((m) => ({ id: m.id!, content: m.content, rolls: m.rolls.length, whisper: m.whisper.length, flags: m.flags })) as Flagged[]);

export const sableState = (page: Page, sableId: string) =>
  page.evaluate((sableId) => {
    const system = game.actors.get(sableId)!.toObject().system as unknown as { wounds: { value: number; temp: number }; energyShields: { sources: Record<string, { integrity: number }> } };
    return { wounds: system.wounds.value, temp: system.wounds.temp, shields: Object.values(system.energyShields.sources).map((s) => s.integrity) };
  }, sableId);

// Targets Sable and fires three rounds: 05 hits (5 + 5 + 8 = 18), 95
// misses (4 + 4 + 8 = 16), 15 hits (6 + 6 + 8 = 20), each read on the
// human anatomy as the Torso. Returns the Attack card's message. A rifle
// that deals no damage draws only the three Tests' dice.
export async function fireAtSable(page: Page, ids: AttackFixture, harmless = false): Promise<Flagged> {
  // The card's controls are pressed in the chat log: show it, whatever
  // tab an earlier spec in this worker left open.
  await page.evaluate(async () => {
    await ui.sidebar.changeTab("chat", "primary");
  });
  await page.evaluate(({ sceneId }) => {
    const document = game.scenes.get(sceneId)!.tokens.getName("Sable-127")! as unknown as { actor: unknown };
    const user = game.user as unknown as { targets: unknown };
    (window as unknown as { originalTargets?: unknown }).originalTargets ??= user.targets;
    user.targets = new Set([{ document, actor: document.actor }]);
  }, { sceneId: ids.sceneId });
  const dice: [number, number][] = [[100, 5], [10, 5], [10, 5], [100, 95], [10, 4], [10, 4], [100, 15], [10, 6], [10, 6]];
  await fixDice(page, harmless ? dice.filter(([faces]) => faces === 100) : dice);
  await page.evaluate(({ actorId, itemId, actionId }) => {
    const item = game.actors.get(actorId)!.items.get(itemId) as unknown as { useAction(id: string): Promise<void> };
    void item.useAction(actionId);
  }, { actorId: ids.actorId, itemId: ids.rifle, actionId: ACTION });
  await page.locator(".dos100-action-use-window select[name='length']").selectOption("full");
  await expect(page.locator(".dos100-action-use-window [data-use-row]")).toHaveCount(3);
  await page.locator(".dos100-action-use-window [data-use-roll]").click();
  const mine = (m: Flagged) => ((m.flags[SYSTEM_ID] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${ids.actorId}`);
  await expect.poll(async () => (await messages(page)).filter(mine).length).toBe(1);
  return (await messages(page)).find(mine)!;
}

// Restores the dice and targets, and removes the Scene.
export const teardownAttack = (page: Page, sceneId: string) =>
  page.evaluate(async ({ sceneId }) => {
    const holder = window as unknown as { originalUniform?: () => number; originalTargets?: unknown };
    if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
    if (holder.originalTargets) (game.user as unknown as { targets: unknown }).targets = holder.originalTargets;
    delete holder.originalTargets;
    await game.scenes.get(sceneId)?.delete();
  }, { sceneId });

// A chat control, by keyboard: the narrow log here scrolls the card out of
// reach of a pointer.
export async function press(page: Page, locator: ReturnType<Page["locator"]>): Promise<void> {
  await locator.focus();
  await page.keyboard.press("Enter");
}
