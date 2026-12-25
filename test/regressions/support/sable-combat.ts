// Sable-127 in combat (docs/regression-sable-127.md): two or more copies of
// the reference character on a metric Scene, each an Actor of its own, with
// the equipment of fixtures/sable-127/combat-items.json. Every case sets up
// afresh, so nothing carries over: Actors, tokens, ammunition, shields,
// Effects, Regions and cards.
import { readFileSync } from "node:fs";
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "../../e2e/support/constants.js";
import { fixDice } from "../../e2e/support/attack-fixture.js";
import { expect } from "../../e2e/support/diagnostics.js";

type Data = Record<string, unknown> & { _id: string; name: string; system: Record<string, unknown> };
const read = (name: string) => JSON.parse(readFileSync(`test/regressions/fixtures/sable-127/${name}`, "utf8")) as unknown;
const reference = read("reference.json") as { system: object; items: Data[]; img: string };
export const COMBAT = read("combat-items.json") as { actor: Data[]; token: Data[]; world: Data[] };

export const IDS = {
  rattlesnake: "kDJAxCCNo59Kg8kG", fire: "A5ofEEFbUvcOA0Io",
  magC: "qoZ4FHKG6Bg9NIWX", magD: "eAdoHPT5eVoYoVIA",
  knife: "37C2oN1zaJq46rfX", knifeAttack: "mW5wLxJxbXTIOSiJ", knifeThrow: "0zasPF5jNfyB8Fzr",
  frag: "5RpuIB0eCSmtltD5", fragThrow: "eak1qlIh2j1S07cO",
  flash: "gPmkBoJHgNlxo1Yd", flashThrow: "NF9rNGSKDRmRCpTs", shieldEyes: "NpJexGnDopkLvHu5",
  ap: "JaNI95X6LTPKIVNW", aphe: "gn8SNM3pCOtDe0CB", tracer: "vgvdfp4ZX9q3QmXr", traced: "6Ixt0TWCeDiKljSL", flashbanged: "oHdmpkrCa81d9P8E",
} as const;

export const SHOOTER = "Sable-127 A";

export type Combat = { sceneId: string; actors: Record<string, string> };

// `tokens`: each combatant's centre in metres; the first is the shooter.
// `patch` changes equipment for this case alone, by Item id: dotted paths.
// `patternD`: what Magazine D is filled with, in feed order.
// `asSaved`: exactly the owner's 35 Items, nothing added, loaded or corrected.
export async function setupCombat(page: Page, lane: number, tokens: Record<string, [number, number]>, patch: Record<string, Record<string, unknown>> = {}, asSaved = false, patternD: [string, number][] = [[IDS.ap, 4], [IDS.tracer, 1]]): Promise<Combat> {
  await teardownCombat(page, lane);
  return page.evaluate(async ({ reference, combat, ids, tokens, patch, asSaved, patternD, systemId, lane }) => {
    ui.notifications.clear();
    await ui.sidebar.changeTab("chat", "primary");
    await game.settings.set("core", "messageMode", "public");
    const flags = (kind: string) => ({ [systemId]: { e2eFixture: kind, e2eLane: lane } });
    // The deliveries name their Effects by world id, kept.
    await Item.createDocuments(combat.world.map((i) => ({ ...i, flags: flags("combat") })), { keepId: true });
    const stock = asSaved ? combat.actor : [...combat.actor, ...combat.token, ...combat.world.filter((i) => i["type"] === "ammunition")];
    const actors: Record<string, string> = {};
    for (const name of Object.keys(tokens)) {
      // Loose rounds to fill Magazines C and D from: saved empty.
      const items = [...reference.items, ...stock].map((i) => {
        const copy = structuredClone(i) as unknown as { type: string; system: Record<string, unknown> };
        if (combat.world.some((w) => w._id === i._id)) Object.assign(copy.system, { carried: true, quantity: 60 });
        return copy;
      });
      const actor = (await Actor.create({ name, type: "pc", img: reference.img, system: reference.system, items, flags: flags("bystander") }))!;
      actors[name] = actor.id;
      await game.dos100.energyShields.settled(actor);
    }
    const shooter = game.actors.get(Object.values(actors)[0]!)!;
    const api = game.dos100.inventory;
    const load = async (magazine: string, pattern: [string, number][]) => {
      const plan = api.planners.planRefill(api.view(shooter), magazine, pattern.map(([id, quantity]) => ({ snapshot: api.snapshot(shooter.items.get(id)), quantity })));
      if (!plan.ok) throw new Error(JSON.stringify(plan));
      await api.submit(shooter, plan.value, "[E2E] load");
    };
    if (!asSaved) {
      // The rulebook's knife: + Full Strength on damage, + Half on Pierce.
      // Authored with Full on both; the owner ruled for the book.
      const strength = { base: "4", pierce: "5", strength: { base: "full", pierce: "half" } };
      await shooter.items.get(ids.knife)!.update({ [`system.actions.items.${ids.knifeAttack}.damage`]: strength, [`system.actions.items.${ids.knifeThrow}.damage`]: strength });
      await load(ids.magC, [[ids.aphe, 1]]);
      await load(ids.magD, patternD);
    }
    for (const [id, data] of Object.entries(patch)) await shooter.items.get(id)!.update(data);
    const scene = (await Scene.create({ name: "[E2E] Sable Combat", width: 12000, height: 4000, padding: 0, grid: { type: 1, size: 100, distance: 1, units: "m" }, flags: flags("scene") }))!;
    await scene.createEmbeddedDocuments("Token", Object.entries(tokens).map(([name, [x, y]], i) => ({ name, actorId: actors[name], actorLink: true, x: x * 100 - 50, y: y * 100 - 50, width: 1, height: 1, disposition: i ? -1 : 1 })));
    await scene.activate();
    return { sceneId: scene.id, actors };
  }, { reference: { system: reference.system, items: reference.items, img: reference.img }, combat: COMBAT, ids: IDS, tokens, patch, asSaved, patternD, systemId: SYSTEM_ID, lane });
}

export const teardownCombat = (page: Page, lane: number) =>
  page.evaluate(async ({ systemId, lane, world }) => {
    const holder = window as unknown as { originalUniform?: () => number; originalTargets?: unknown };
    if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
    if (holder.originalTargets) (game.user as unknown as { targets: unknown }).targets = holder.originalTargets;
    delete holder.originalTargets;
    delete (globalThis as unknown as { canvas: { tokens?: unknown } }).canvas.tokens;
    for (const app of [...foundry.applications.instances.values()]) if (/action-use|apply-damage|response|override-editor/.test(app.element?.className ?? "")) await app.close();
    const mine = (d: { getFlag(scope: string, key: string): unknown }) => d.getFlag(systemId, "e2eLane") === lane;
    const actors = game.actors.filter((a) => mine(a) && !!a.getFlag(systemId, "e2eFixture"));
    const ours = actors.map((a) => a.id);
    for (const m of game.messages.contents.filter((m) => ours.some((id) => JSON.stringify(m.flags).includes(id)))) await m.delete();
    for (const s of game.scenes.filter(mine)) await s.delete();
    for (const a of actors) await a.delete();
    for (const id of world) await (await fromUuid(`Item.${id}`))?.delete();
  }, { systemId: SYSTEM_ID, lane, world: COMBAT.world.map((i) => i._id) });

// This client's targets: the canvas is off, so they are given directly.
export const target = (page: Page, combat: Combat, names: string[]) =>
  page.evaluate(({ sceneId, names }) => {
    const user = game.user as unknown as { targets: unknown };
    (window as unknown as { originalTargets?: unknown }).originalTargets ??= user.targets;
    user.targets = new Set(names.map((name) => {
      const document = game.scenes.get(sceneId)!.tokens.getName(name) as unknown as { actor: unknown };
      return { document, actor: document.actor };
    }));
  }, { sceneId: combat.sceneId, names });

// The tokens this client has selected, supplied as its targets are.
export const select = (page: Page, combat: Combat, names: string[]) =>
  page.evaluate(({ sceneId, names }) => {
    const controlled = names.map((name) => {
      const document = game.scenes.get(sceneId)!.tokens.getName(name) as unknown as { actor: unknown };
      return { document, actor: document.actor };
    });
    Object.defineProperty((globalThis as unknown as { canvas: object }).canvas, "tokens", { configurable: true, value: { controlled } });
  }, { sceneId: combat.sceneId, names });

export const dialogOf = (page: Page) => page.locator(".dos100-action-use-window");

export async function openAction(page: Page, combat: Combat, item: string, action: string, who = SHOOTER): Promise<void> {
  await page.evaluate(({ actorId, item, action }) => {
    void (game.actors.get(actorId)!.items.get(item) as unknown as { useAction(id: string): Promise<void> }).useAction(action);
  }, { actorId: combat.actors[who]!, item, action });
  await expect(dialogOf(page)).toHaveCount(1);
}

export type Hit = { hit: number; damage: { total: number; pierce: number; dice: number[]; types: string[] } | null; outcome?: string; round: { name: string | null } };
export type CardFlag = {
  execution: string;
  resolution: {
    tests: { test: number; tn: number; roll: number; hit: boolean; target: string | null; hits: Hit[] }[];
    areas: { test: number; landing?: unknown; recipients: { target: string; zone: string; amount: number }[] }[];
    recipients: { name: string; tokenUuid: string }[];
    use: { damageType: string | null; rules: unknown[] };
  };
};
export type Card = { id: string; content: string; flag: CardFlag };

export const cards = (page: Page, combat: Combat, who = SHOOTER): Promise<Card[]> =>
  page.evaluate(({ actorId, systemId }) => game.messages.contents.flatMap((m) => {
    const flag = (m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard;
    return flag?.actorUuid === `Actor.${actorId}` ? [{ id: m.id!, content: m.content, flag: JSON.parse(JSON.stringify(flag)) }] : [];
  }), { actorId: combat.actors[who]!, systemId: SYSTEM_ID });

// Rolls the open use with these dice, in order, and returns its card.
export async function roll(page: Page, combat: Combat, dice: [number, number][], who = SHOOTER): Promise<Card> {
  const before = (await cards(page, combat, who)).length;
  await fixDice(page, dice);
  await dialogOf(page).locator("[data-use-roll]").click();
  await expect(dialogOf(page)).toHaveCount(0);
  await expect.poll(async () => (await cards(page, combat, who)).length).toBe(before + 1);
  return (await cards(page, combat, who)).at(-1)!;
}

export type Condition = { wounds: number; shield: number; effects: { name: string; active: boolean; owner: string | null }[]; statuses: string[] };

export const condition = (page: Page, combat: Combat, name: string): Promise<Condition> =>
  page.evaluate(({ id, systemId }) => {
    const actor = game.actors.get(id)!;
    const system = actor.toObject().system as unknown as { wounds: { value: number }; energyShields: { sources: Record<string, { integrity: number }> } };
    return {
      wounds: system.wounds.value,
      shield: Object.values(system.energyShields.sources).reduce((sum, s) => sum + s.integrity, 0),
      effects: actor.items.filter((i) => i.type === "effect").map((i) => ({ name: i.name, active: !!i.system["active"], owner: i.getFlag(systemId, "delivered") ? "delivered" : null })),
      statuses: [...actor.statuses].filter((s) => s !== "encumbered").sort(),
    };
  }, { id: combat.actors[name]!, systemId: SYSTEM_ID });

export const rounds = (page: Page, combat: Combat, magazine: string): Promise<string[]> =>
  page.evaluate(({ actorId, magazine }) => {
    const { storage } = game.actors.get(actorId)!.items.get(magazine)!.system as unknown as { storage: { sequence: { ammunitionId: string; quantity: number }[]; ammunition: Record<string, { name: string }> } };
    return storage.sequence.flatMap((run) => Array<string>(run.quantity).fill(storage.ammunition[run.ammunitionId]!.name.replace("7.62x51mm ", "")));
  }, { actorId: combat.actors[SHOOTER]!, magazine });

// Presses one recipient's control on a card. The narrow log scrolls it out
// of a pointer's reach, so by keyboard.
export async function control(page: Page, card: { id: string }, combat: Combat, name: string, which: string): Promise<void> {
  const uuid = await page.evaluate(({ sceneId, name }) => (game.scenes.get(sceneId)!.tokens.getName(name) as unknown as { uuid: string }).uuid, { sceneId: combat.sceneId, name });
  const button = page.locator(`#chat [data-message-id="${card.id}"] [data-card-controls="${uuid}"] ${which}`);
  await expect(button).toHaveCount(1);
  await button.focus();
  await page.keyboard.press("Enter");
}

export const damageForm = (page: Page) => page.locator(".dos100-apply-damage-window");
export const responseForm = (page: Page) => page.locator(".dos100-response-window");

// Sable's reference has no hit-location ranges: an ordinary hit's location
// is chosen by hand, as at the table.
export async function chooseLocations(page: Page, label: string): Promise<void> {
  const form = damageForm(page);
  for (const row of await form.locator("tr[data-damage-row]").all()) {
    const key = (await row.getAttribute("data-damage-row"))!;
    const select = form.locator(`select[name='damageLocation'][data-damage-row='${key}']`);
    if (!(await select.count())) await form.locator(`[data-damage-toggle='${key}']`).click();
    await select.selectOption({ label });
  }
}
