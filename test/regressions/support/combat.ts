// Sable-127 against independent copies of herself (docs/regression-sable-127.md,
// "Combat"): the Actor of reference.json with the combat Items the owner
// added on the development world (combat.json), rebuilt from the fixtures
// before every case so no ammunition, shield, Wound, Effect, Region or card
// survives from one to the next. Dice are fixed in the browser alone
// (../../e2e/support/attack-fixture.ts); production dice are untouched.
import { readFileSync } from "node:fs";
import { type Locator, type Page } from "@playwright/test";
import { SYSTEM_ID } from "../../e2e/support/constants.js";
import { expect } from "../../e2e/support/diagnostics.js";
import { fixDice, press } from "../../e2e/support/attack-fixture.js";
import type { JsonObject } from "./semantic.js";

type ItemSource = JsonObject & { _id: string; name: string; type: string; system: JsonObject };

const FIXTURES = "test/regressions/fixtures/sable-127";
const read = (file: string) => JSON.parse(readFileSync(`${FIXTURES}/${file}`, "utf8")) as unknown;
const reference = read("reference.json") as JsonObject & { items: ItemSource[] };

// Playwright's own slot number: the world Effects, Actors and Scene carry it
// in their ids, so two workers' tables never meet. Every reference to an
// Effect (a delivery's uuid, a Change's source) is remapped with it; every
// other id is the export's.
const LANE = process.env.TEST_PARALLEL_INDEX ?? "0";
const lane = (id: string) => `${id.slice(0, -1)}${LANE}`;
const EFFECTS = { traced: "6Ixt0TWCeDiKljSL", flashbanged: "oHdmpkrCa81d9P8E" };
const remap = (text: string) => Object.values(EFFECTS).reduce((t, id) => t.replaceAll(id, lane(id)), text);
export const combat = JSON.parse(remap(readFileSync(`${FIXTURES}/combat.json`, "utf8"))) as { owned: ItemSource[]; world: ItemSource[] };

// The ids the export carries, kept.
export const IDS = {
  rifle: "kDJAxCCNo59Kg8kG",
  fire: "A5ofEEFbUvcOA0Io",
  semi: "Hpa9npjTlmVGlBWS",
  magA: "CS4aIhLbcGE0FbNv",
  magB: "17tdzuaffVWMI8Zn",
  magC: "qoZ4FHKG6Bg9NIWX",
  magD: "eAdoHPT5eVoYoVIA",
  knife: "37C2oN1zaJq46rfX",
  stab: "mW5wLxJxbXTIOSiJ",
  throwKnife: "0zasPF5jNfyB8Fzr",
  frag: "5RpuIB0eCSmtltD5",
  throwFrag: "eak1qlIh2j1S07cO",
  flash: "gPmkBoJHgNlxo1Yd",
  throwFlash: "NF9rNGSKDRmRCpTs",
  shieldEyes: "NpJexGnDopkLvHu5",
  traced: lane(EFFECTS.traced),
  flashbanged: lane(EFFECTS.flashbanged),
  aphe: "gn8SNM3pCOtDe0CB",
  ap: "JaNI95X6LTPKIVNW",
  tracer: "vgvdfp4ZX9q3QmXr",
};

// The shooter and her two opponents: fixed ids per slot, so a leftover is found.
export const ACTORS = { shooter: `sableCombatA000${LANE}`, foe: `sableCombatB000${LANE}`, other: `sableCombatC000${LANE}` };
// Never her plain name: sable-127.spec.ts finds the Actor it creates by it.
export const NAMES = { shooter: "Sable-127 (A)", foe: "Sable-127 (B)", other: "Sable-127 (C)" } as const;
export const SCENE = `sableCombatRng0${LANE}`;
export type Who = keyof typeof ACTORS;

const found = (list: ItemSource[], id: string): ItemSource => structuredClone(list.find((i) => i._id === id)!);
export const owned = (id: string) => found(combat.owned, id);
export const world = (id: string) => found(combat.world, id);

const nested = (item: ItemSource, action: string) =>
  (item.system as unknown as { actions: { items: Record<string, { damage: Record<string, unknown>; deliveries: Record<string, unknown>[] }> } }).actions.items[action]!;

/** The knife as authored on the development world: Strength in formulas. */
export const formulaKnife = () => owned(IDS.knife);

/** The knife with the Strength selectors instead (2D10 + 4, Pierce 5). */
export function selectorKnife(base = "full", pierce = "full"): ItemSource {
  const knife = owned(IDS.knife);
  for (const id of [IDS.stab, IDS.throwKnife]) Object.assign(nested(knife, id).damage, { base: "4", pierce: "5", strength: { base, pierce } });
  return knife;
}

/**
 * TEST ONLY, not the Flashbang rule: Flashbanged on a failed Shield Eyes,
 * for a fixed three Half Actions. The authored grenade is combat.json's.
 */
export function simplifiedFlashbang(): ItemSource {
  const flash = owned(IDS.flash);
  Object.assign(flash.system, { carried: true, equipped: true });
  const [delivery] = nested(flash, IDS.throwFlash).deliveries;
  Object.assign(delivery!, { trigger: "responseFailure", responseId: IDS.shieldEyes, duration: { choice: "halfAction", amount: "3", expiration: "endOfTurn", anchor: null } });
  return flash;
}

export function sableSource(who: Who, items: ItemSource[] = []): JsonObject {
  const { _stats, folder, ownership, flags, ...actor } = structuredClone(reference) as JsonObject & { items: ItemSource[] };
  void [_stats, folder, ownership, flags];
  const replaced = new Set(items.map((i) => i._id));
  const kit = combat.owned.filter((i) => i._id !== IDS.flash).concat(who === "shooter" ? [IDS.aphe, IDS.ap, IDS.tracer].map((id) => {
    const rounds = world(id);
    // Exactly what fills Mag C (30 APHE) and Mag D (24 AP, 6 Tracer).
    return { ...rounds, system: { ...rounds.system, quantity: { [IDS.aphe]: 30, [IDS.ap]: 24, [IDS.tracer]: 6 }[id]! } };
  }) : []);
  return { ...actor, _id: ACTORS[who], name: NAMES[who], items: [...actor.items, ...structuredClone(kit).filter((i) => !replaced.has(i._id)), ...items] } as unknown as JsonObject;
}

export async function clear(page: Page): Promise<void> {
  await page.evaluate(async ({ actors, scene, items, systemId }) => {
    const holder = window as unknown as { originalUniform?: () => number; originalTargets?: unknown };
    if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
    if (holder.originalTargets) (game.user as unknown as { targets: unknown }).targets = holder.originalTargets;
    delete holder.originalTargets;
    delete (game.scenes as unknown as { viewed?: unknown }).viewed;
    for (const app of [...foundry.applications.instances.values()]) if (/dos100-(action-use|response|apply-damage)-window/.test(app.element?.className ?? "")) await app.close();
    for (const m of game.messages.contents.filter((m) => actors.some((id) => JSON.stringify(m.flags[systemId] ?? {}).includes(`Actor.${id}`)))) await m.delete();
    // A use a failed run left in review would resume on the same Actor id.
    const kept = (game.user!.getFlag(systemId, "pendingUses") ?? {}) as Record<string, { actorUuid?: string } | null>;
    for (const [id, use] of Object.entries(kept)) if (actors.some((actor) => use?.actorUuid === `Actor.${actor}`)) await (game.user as unknown as { unsetFlag(s: string, k: string): Promise<unknown> }).unsetFlag(systemId, `pendingUses.${id}`);
    await game.scenes.get(scene)?.delete();
    for (const id of actors) await game.actors.get(id)?.delete();
    for (const id of items) await game.items.get(id)?.delete();
  }, { actors: Object.values(ACTORS) as string[], scene: SCENE, items: [IDS.traced, IDS.flashbanged] as string[], systemId: SYSTEM_ID });
}

/**
 * A fresh table: the shooter and two opponents, on a Scene in metres (set
 * explicitly), with Mag C and Mag D filled through the inventory's own
 * Refill. `where` places the opponents, in metres from the shooter.
 */
export async function setTheTable(page: Page, options: { items?: ItemSource[]; where?: { foe: [number, number]; other: [number, number] } } = {}): Promise<void> {
  await clear(page);
  const where = options.where ?? { foe: [10, 0], other: [12, 0] };
  await page.evaluate(async ({ json, ids, scene, where }) => {
    const { sources, effects } = JSON.parse(json) as { sources: object[]; effects: object[] };
    const keep = { keepId: true } as never;
    for (const effect of effects) await (Item as unknown as { create(d: object, o: never): Promise<unknown> }).create(effect, keep);
    const actors = [];
    for (const source of sources) actors.push((await (Actor as unknown as { create(d: object, o: never): Promise<{ id: string; name: string }> }).create(source, keep))!);
    const shooter = game.actors.get(actors[0]!.id)!;
    for (const actor of actors) await game.dos100.energyShields.settled(actor as never);
    const api = game.dos100.inventory;
    const load = async (magazine: string, pattern: [string, number][]) => {
      const plan = api.planners.planRefill(api.view(shooter), magazine, pattern.map(([id, quantity]) => ({ snapshot: api.snapshot(shooter.items.get(id)), quantity })));
      if (!plan.ok) throw new Error(JSON.stringify(plan));
      await api.submit(shooter, plan.value, "[Regression] load");
    };
    await load(ids.magC, [[ids.aphe, 1]]);
    await load(ids.magD, [[ids.ap, 4], [ids.tracer, 1]]);
    const made = (await (Scene as unknown as { create(d: object, o: never): Promise<{ createEmbeddedDocuments(t: string, d: object[]): Promise<unknown>; activate(): Promise<unknown> }> }).create({
      _id: scene, name: "[Regression] Range", width: 8000, height: 4000, padding: 0, tokenVision: false, fog: { mode: 0 }, grid: { type: 1, size: 100, distance: 1, units: "m" },
    }, keep))!;
    const at = ([x, y]: number[]) => ({ x: 1000 + x! * 100, y: 1000 + y! * 100, width: 1, height: 1, actorLink: true });
    await made.createEmbeddedDocuments("Token", [
      { name: actors[0]!.name, actorId: actors[0]!.id, ...at([0, 0]), disposition: 1 },
      { name: actors[1]!.name, actorId: actors[1]!.id, ...at(where.foe), disposition: -1 },
      { name: actors[2]!.name, actorId: actors[2]!.id, ...at(where.other), disposition: -1 },
    ]);
    // Without a canvas nothing is "viewed", and the active Scene is every
    // worker's: this client alone views the range. With one, it is drawn.
    if (game.settings.get("core", "noCanvas")) Object.defineProperty(game.scenes, "viewed", { configurable: true, get: () => game.scenes.get(scene) });
    else await made.activate();
    await game.settings.set("core", "messageMode", "public");
    await ui.sidebar.changeTab("chat", "primary");
  }, { json: JSON.stringify({ sources: [sableSource("shooter", options.items), sableSource("foe"), sableSource("other")], effects: [world(IDS.traced), world(IDS.flashbanged)] }), ids: IDS, scene: SCENE, where });
}

/** Gives the user these targets: the suite runs without a canvas. */
export const target = (page: Page, who: Who[]) =>
  page.evaluate(({ scene, names }) => {
    const user = game.user as unknown as { targets: unknown };
    (window as unknown as { originalTargets?: unknown }).originalTargets ??= user.targets;
    user.targets = new Set(names.map((name) => {
      const document = game.scenes.get(scene)!.tokens.getName(name)! as unknown as { actor: unknown };
      return { document, actor: document.actor };
    }));
  }, { scene: SCENE, names: who.map((w) => NAMES[w]) });

export const useWindow = (page: Page) => page.locator(".dos100-action-use-window");
export const damageWindow = (page: Page) => page.locator(".dos100-apply-damage-window");
export const responseWindow = (page: Page) => page.locator(".dos100-response-window");

/** Opens an Action's use dialog. */
export async function openUse(page: Page, who: Who, item: string, action: string): Promise<Locator> {
  await page.evaluate(({ actor, item, action }) => void (game.actors.get(actor)!.items.get(item) as unknown as { useAction(id: string): Promise<void> }).useAction(action), { actor: ACTORS[who], item, action });
  const dialog = useWindow(page);
  await expect(dialog).toHaveCount(1);
  return dialog;
}

export async function fill(locator: Locator, value: string): Promise<void> {
  await locator.fill(value);
  await locator.press("Tab");
}

export type Card = { id: string; content: string; flags: Record<string, Record<string, unknown> | undefined> };

export const cardsOf = (page: Page, key: string) =>
  page.evaluate(({ actors, key, systemId }) => game.messages.contents
    .filter((m) => (m.flags[systemId] as Record<string, unknown> | undefined)?.[key] && actors.some((id) => JSON.stringify(m.flags[systemId]).includes(`Actor.${id}`)))
    .map((m) => ({ id: m.id!, content: m.content, flags: m.flags })) as unknown as Card[], { actors: Object.values(ACTORS) as string[], key, systemId: SYSTEM_ID });

/** Rolls the open use with these dice; its card. */
export async function roll(page: Page, dice: [number, number][]): Promise<Card> {
  const before = new Set((await cardsOf(page, "actionCard")).map((c) => c.id));
  await fixDice(page, dice);
  await useWindow(page).locator("[data-use-roll]").click();
  await expect(useWindow(page)).toHaveCount(0);
  const fresh = async () => (await cardsOf(page, "actionCard")).filter((c) => !before.has(c.id));
  await expect.poll(async () => (await fresh()).length).toBe(1);
  return (await fresh())[0]!;
}

export const onCard = (page: Page, card: Card) => page.locator(`#chat [data-message-id="${card.id}"]`);

export const targetNumber = async (dialog: Locator, row = 0) => Number((await dialog.locator(`[data-use-row='${row}'] [data-test-tooltip]`).textContent())!.trim());

/** Wounds, shield, Effects and statuses, as stored. */
export const body = (page: Page, who: Who) =>
  page.evaluate((id) => {
    const actor = game.actors.get(id)!;
    const system = actor.toObject().system as unknown as { wounds: { value: number }; energyShields: { sources: Record<string, { integrity: number }> } };
    const effects = actor.items.filter((i) => i.type === "effect");
    return {
      wounds: system.wounds.value,
      shield: Object.values(system.energyShields.sources).map((s) => s.integrity),
      effects: effects.map((e) => e.name).sort(),
      statuses: [...(actor as unknown as { statuses: Set<string> }).statuses].sort(),
    };
  }, ACTORS[who]);

export { fixDice, press };

/** Writes to one of an Actor's Items. */
export const writeItem = (page: Page, who: Who, item: string, data: Record<string, unknown>) =>
  page.evaluate(async ({ actor, item, data }) => void (await game.actors.get(actor)!.items.get(item)!.update(data)), { actor: ACTORS[who], item, data });

/** The Actor as the server holds it, not this client's copy. */
export const stored = (page: Page, who: Who) =>
  page.evaluate(async (id) => {
    const backend = (CONFIG as unknown as { DatabaseBackend: { get(cls: unknown, op: object): Promise<{ toObject(): unknown }[]> } }).DatabaseBackend;
    const [actor] = await backend.get(Actor, { query: { _id: id } });
    return actor!.toObject();
  }, ACTORS[who]) as Promise<{ items: { _id: string; name: string; type: string; system: Record<string, unknown> }[] }>;
