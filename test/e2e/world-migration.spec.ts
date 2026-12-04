import { readFileSync } from "node:fs";
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { e2ePlayerUserLabel } from "./support/e2e-users.js";
import { openPlayerClient } from "./support/second-client.js";

// Pre-Phase-02 documents in a live world. The fixture is written to the
// disposable test world exactly as Phase 01 stored it, through a raw
// socket request: the server runs no system code, so nothing migrates it
// on the way in. A fresh client then joins and loads the world the way
// Foundry always does, which is where migration happens (each model's
// migrateData on construction). Verified: the stored source is untouched;
// the loaded documents read correctly, validate on write and render; and
// loading again — or loading what was loaded — changes nothing.

type Fixture = { name: string; type: string; items: { _id: string; name: string; type: string; system: Record<string, unknown> }[] };
const fixture = JSON.parse(readFileSync("test/e2e/fixtures/phase-01-actor.json", "utf8")) as Fixture & { _comment?: string };
delete fixture._comment;

type SocketInterface = { dispatch(event: string, request: object): Promise<{ result?: Record<string, unknown>[] }> };

// The raw document socket: what the server stores and returns, with no
// client-side construction (and so no migration) in between.
async function raw(page: Page, request: object): Promise<Record<string, unknown>[]> {
  return page.evaluate(async (request) => {
    const socket = (foundry as unknown as { helpers: { SocketInterface: SocketInterface } }).helpers.SocketInterface;
    return (await socket.dispatch("modifyDocument", request)).result ?? [];
  }, request);
}

async function deleteLaneFixtures(page: Page, lane: number): Promise<void> {
  const stale = await raw(page, { type: "Actor", action: "get", operation: { query: { name: fixture.name } } });
  const ids = stale
    .filter((actor) => (actor["flags"] as Record<string, Record<string, unknown>> | undefined)?.[SYSTEM_ID]?.["e2eLane"] === lane)
    .map((actor) => String(actor["_id"]));
  if (ids.length > 0) await raw(page, { type: "Actor", action: "delete", operation: { ids, modifiedTime: Date.now() } });
}

test("a Phase 01 Actor loads with weights, dice, ranges, activation and authored data preserved, idempotently, and its Armor stack splits on request", async ({ foundryPage: page, fixtureLane, browser }) => {
  await deleteLaneFixtures(page, fixtureLane);
  const playerId = await page.evaluate((name) => game.users.find((u) => u.name === name)!.id, e2ePlayerUserLabel(fixtureLane));
  const [created] = await raw(page, {
    type: "Actor",
    action: "create",
    operation: {
      data: [{ ...fixture, ownership: { default: 0, [playerId]: 3 }, flags: { [SYSTEM_ID]: { e2eFixture: "pc", e2eLane: fixtureLane } } }],
      modifiedTime: Date.now(),
      render: false,
      renderSheet: false,
    },
  });
  const actorId = String(created!["_id"]);

  // The world still holds the Phase 01 shape.
  const [storedActor] = await raw(page, { type: "Actor", action: "get", operation: { query: { _id: actorId } } });
  const stored = storedActor!["items"] as { _id: string; system: Record<string, unknown> }[];
  expect(stored.find((i) => i._id === "legacyRope000001")!.system["weight"]).toEqual({ felt: { each: 0.5, total: 1.5 }, actual: { each: 0.75, total: 2.25 } });
  // A raw request's own response isn't applied to the requesting client,
  // so this client takes the Actor as world load would (construct from
  // the stored source, add to the collection) and can follow later writes.
  await page.evaluate((source) => {
    const ActorClass = (globalThis as unknown as { CONFIG: { Actor: { documentClass: new (data: object) => { id: string } } } }).CONFIG.Actor.documentClass;
    const doc = new ActorClass(source);
    (game.actors as unknown as { set(id: string, doc: unknown): void }).set(doc.id, doc);
  }, storedActor!);

  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const client = player.page;
    const errors: string[] = [];
    client.on("pageerror", (error) => errors.push(error.message));

    const loaded = await client.evaluate((actorId) =>
      Object.fromEntries(game.actors.get(actorId)!.items.map((item) => [item.id, JSON.parse(JSON.stringify(item.system)) as Record<string, unknown>])), actorId);
    expect(Object.keys(loaded).sort()).toEqual(fixture.items.map((i) => i._id).sort());
    const action = (itemId: string, actionId: string) => (loaded[itemId]!["actions"] as { items: Record<string, Record<string, unknown>> }).items[actionId]!;

    // Authored unit weights become bases; totals are derived from them.
    expect(loaded["legacyRope000001"]!["weight"]).toMatchObject({ felt: { base: 0.5, total: 1.5 }, actual: { base: 0.75, each: 0.75, total: 2.25 } });
    expect(loaded["legacyPlate00001"]!["weight"]).toMatchObject({ felt: { base: 10 }, actual: { base: 12 } });
    expect(loaded["legacyRounds0001"]!["weight"]).toMatchObject({ actual: { base: 0.01, total: 0.4 } });
    expect(loaded["legacyRounds0001"]!["price"]).toMatchObject({ base: 0, total: 0 });

    // Numeric dice counts become equivalent formulas.
    expect(action("legacyAbility001", "legacyShot000001")["damage"]).toMatchObject({ dice: { count: "3", die: "d10" }, base: "5", pierce: "2", types: ["piercing"] });
    expect(action("legacyAbility001", "legacyMelee00001")["damage"]).toMatchObject({ dice: { count: "1", die: "d5" } });
    expect(action("legacyRope000001", "legacyThrow00001")["damage"]).toMatchObject({ dice: { count: "0" } });

    // Each range keeps its meaning in the discriminated representation.
    expect(action("legacyAbility001", "legacyShot000001")["range"]).toEqual({ type: "meters", value: "30" });
    expect(action("legacyAbility001", "legacyMelee00001")["range"]).toEqual({ type: "melee", reach: "0" });
    expect(action("legacyTrait00001", "legacyTouch00001")["range"]).toEqual({ type: "touch" });
    expect(action("legacyRope000001", "legacyThrow00001")["range"]).toEqual({ type: "special", value: "STR x 2" });

    // Activation: abstract Items keep `active` (including non-defaults);
    // physical Items keep `equipped` and gain no `active`.
    expect([loaded["legacyAbility001"]!["active"], loaded["legacyTrait00001"]!["active"], loaded["legacyEffect0001"]!["active"]]).toEqual([false, true, true]);
    expect([loaded["legacyRope000001"]!["equipped"], loaded["legacyPlate00001"]!["equipped"], loaded["legacyRounds0001"]!["carried"]]).toEqual([true, true, false]);
    expect("active" in loaded["legacyRope000001"]!).toBe(false);

    // Everything else authored is intact.
    expect(loaded["legacyAbility001"]).toMatchObject({
      description: "<p>Authored before Phase 02.</p>",
      tags: ["legacy", "marksman"],
      identifier: "legacyAbility",
      actions: { uses: { per: "day", value: 2, max: 3 }, pinned: true, notes: { effectNotes: ["Steady aim."] } },
    });
    expect(action("legacyAbility001", "legacyShot000001")).toMatchObject({
      name: "Aimed Shot", activation: { type: "half" }, target: "One creature",
      attack: { held: "twoHanded", characteristic: "wfr", bonus: "10", critical: { success: 5, failure: 98 } },
    });
    expect(loaded["legacyEffect0001"]).toMatchObject({ duration: { formula: "1d5", value: 3, unit: "round", expiration: "endOfTurn" }, stackingRule: "extend", deleteOnExpire: true });
    expect(loaded["legacyRope000001"]).toMatchObject({ quantity: 3, carried: true });
    // Armor is one object per Item now: a single suit loses its quantity
    // and placeholder slot and takes the new defaults; a stack's count is
    // kept as a flag until its author resolves it, never collapsed.
    expect(loaded["legacyPlate00001"]).toMatchObject({ nickname: "", powerType: "standard", weightClass: null, protection: {}, weaponHardpoints: 0, don: { value: 0, unit: "halfAction" }, doff: { value: 0, unit: "halfAction" }, changes: { computed: [], conditional: [] }, grants: [] });
    for (const id of ["legacyPlate00001", "legacyStack00001"]) {
      expect("quantity" in loaded[id]!, id).toBe(false);
      expect("slot" in loaded[id]!, id).toBe(false);
    }
    // `loaded` is the stored source, which keeps the legacy derived total;
    // the prepared total is one suit's weight.
    expect(loaded["legacyStack00001"]!["weight"]).toMatchObject({ actual: { base: 8 } });
    const legacy = await client.evaluate((actorId) =>
      ["legacyPlate00001", "legacyStack00001"].map((id) => {
        const item = game.actors.get(actorId)!.items.get(id)!;
        return { flag: item.getFlag("100dos", "legacyQuantity") ?? null, total: (item.system["weight"] as { actual: { total: number } }).actual.total };
      }), actorId);
    expect(legacy).toEqual([{ flag: null, total: 12 }, { flag: 3, total: 8 }]);

    // Idempotent: loading the stored source again, or loading what was
    // loaded, gives the same document.
    const repeat = await client.evaluate(({ actorId, stored }) => {
      const actor = game.actors.get(actorId)!;
      const ItemClass = (globalThis as unknown as { CONFIG: { Item: { documentClass: new (data: object, context: object) => { toObject(): object } } } }).CONFIG.Item.documentClass;
      return stored.map((source) => {
        const loadedSource = JSON.stringify((actor.items.get(source._id) as unknown as { toObject(): object }).toObject());
        const fromStored = JSON.stringify(new ItemClass(source, { parent: actor }).toObject());
        const fromLoaded = JSON.stringify(new ItemClass(JSON.parse(loadedSource) as object, { parent: actor }).toObject());
        return { id: source._id, again: fromStored === loadedSource, twice: fromLoaded === loadedSource };
      });
    }, { actorId, stored });
    expect(repeat).toEqual(stored.map((source) => ({ id: source._id, again: true, twice: true })));

    // The loaded documents validate on write, and render.
    await client.evaluate(async (actorId) => {
      const actor = game.actors.get(actorId)!;
      await actor.items.get("legacyRope000001")!.update({ "system.quantity": 4 });
      await actor.items.get("legacyAbility001")!.update({ "system.actions.pinned": false });
      await actor.sheet.render(true);
      await actor.items.get("legacyAbility001")!.sheet.render(true);
    }, actorId);
    await expect.poll(() => client.evaluate((id) => game.actors.get(id)!.items.get("legacyRope000001")!.system["quantity"], actorId)).toBe(4);
    await expect(client.locator(".application.sheet.item").filter({ hasText: "[E2E] Legacy Ability" })).toBeVisible();
    await expect(client.locator(".application.sheet.actor")).toContainText("[E2E] Phase 01 PC");

    // The stack's sheet opens on Details with the decision; splitting it
    // gives three independent, settled suits.
    await client.evaluate(async (actorId) => { await game.actors.get(actorId)!.items.get("legacyStack00001")!.sheet.render(true); }, actorId);
    const stackSheet = client.locator(".application.sheet.item.armor").filter({ hasText: "[E2E] Legacy Brigandine" });
    const notice = stackSheet.locator('.tab.active[data-tab="details"] [data-legacy-quantity]');
    await expect(notice).toContainText("quantity of 3");
    await notice.locator('[data-action="splitLegacyStack"]').click();
    await expect(notice).toHaveCount(0);
    const suits = () => client.evaluate((actorId) => game.actors.get(actorId)!.items
      .filter((item) => item.name === "[E2E] Legacy Brigandine")
      .map((item) => ({ flag: item.getFlag("100dos", "legacyQuantity"), weight: (item.system["weight"] as { actual: { base: number } }).actual.base })), actorId);
    await expect.poll(async () => (await suits()).length).toBe(3);
    expect(await suits()).toEqual([{ flag: 1, weight: 8 }, { flag: 1, weight: 8 }, { flag: 1, weight: 8 }]);
    expect(errors).toEqual([]);
  } finally {
    await player.close();
    await page.evaluate(async (id) => { await game.actors.get(id)?.delete(); }, actorId);
  }
});
