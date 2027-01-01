// Foundry's write guarantees, and the inventory executor that compensates
// for what they don't cover. These need a live server (batch semantics)
// and, for the race, two clients — nothing here is reachable from the
// browser tier. See docs/architecture.md, "Inventory operations".
import { expect, type Page } from "@playwright/test";
import { test } from "./support/diagnostics.js";
import { SYSTEM_ID } from "./support/constants.js";
import { e2eGmUserLabel } from "./support/e2e-users.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPlayerClient } from "./support/second-client.js";
import { reloadGmPage } from "./support/session.js";

type Gate = { __arrived?: boolean; __release?: () => void; __plan?: unknown };

// Ids of an Actor's Items as the server holds them (a non-broadcast read),
// so a claim about what was written doesn't rest on this client's copy.
async function serverItemIds(page: Page, actorId: string): Promise<string[]> {
  return page.evaluate(async (actorId) => {
    const backend = (globalThis as unknown as {
      CONFIG: { DatabaseBackend: { get(cls: unknown, op: object): Promise<Array<{ id: string; items: Iterable<{ id: string }> }>> } };
    }).CONFIG.DatabaseBackend;
    const [actor] = await backend.get(Actor, { query: { _id: actorId } });
    return actor ? Array.from(actor.items, (item) => item.id) : [];
  }, actorId);
}

// A PC the lane's Player owns, with 30 loose rounds and two empty
// 20-round Magazines.
async function raceActor(page: Page, lane: number, playerId: string, name: string): Promise<string> {
  return page.evaluate(
    async ({ systemId, lane, playerId, name }) => {
      const actor = await Actor.create({
        name,
        type: "pc",
        ownership: { [playerId]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
        flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } },
      });
      await actor!.createEmbeddedDocuments("Item", [
        { name: "[E2E] FMJ", type: "ammunition", system: { caliber: "9mm", quantity: 30 } },
        { name: "[E2E] Box A", type: "magazine", system: { caliber: "9mm", capacity: 20 } },
        { name: "[E2E] Box B", type: "magazine", system: { caliber: "9mm", capacity: 20 } },
      ]);
      return actor!.id;
    },
    { systemId: SYSTEM_ID, lane, playerId, name },
  );
}

// Plans a Refill of the named Magazine from the loose stack, on this
// client's current state, and keeps it on the page to submit later.
async function planLoad(page: Page, actorId: string, magazineName: string): Promise<void> {
  await page.waitForFunction((actorId) => game.actors.get(actorId)?.items.filter(() => true).length === 3, actorId);
  await page.evaluate(
    ({ actorId, magazineName }) => {
      const api = game.dos100.inventory;
      const actor = game.actors.get(actorId)!;
      const view = api.view(actor);
      const planned = api.planners.planRefill(view, actor.items.getName(magazineName)!.id, [{ snapshot: api.snapshot(view.ammunition[0]), quantity: 1 }]);
      if (!planned.ok) throw new Error(`planning failed: ${planned.error?.reason}`);
      (window as unknown as Gate).__plan = planned.value;
    },
    { actorId, magazineName },
  );
}

function submitPlanned(page: Page, actorId: string): Promise<E2EPlanResult> {
  return page.evaluate((actorId) => game.dos100.inventory.submit(game.actors.get(actorId)!, (window as unknown as Gate).__plan, "Load"), actorId);
}

// Loose rounds plus loaded rounds: the Actor's total ammunition.
async function totalRounds(page: Page, actorId: string): Promise<number> {
  return page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    return actor.items.map((item) => {
      const system = item.system as { quantity?: number; storage?: { sequence?: { quantity: number }[] } };
      if (item.type === "ammunition") return system.quantity ?? 0;
      if (item.type === "magazine") return (system.storage?.sequence ?? []).reduce((sum, run) => sum + run.quantity, 0);
      return 0;
    }).reduce((a, b) => a + b, 0);
  }, actorId);
}

test("a Foundry batch is all-or-nothing only for failures its dry run can see, and submit refuses what isn't a plan", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId, stackId } = await page.evaluate(
    async ({ systemId, lane }) => {
      for (const actor of game.actors.filter((a) => a.getFlag(systemId, "e2eLane") === lane && Boolean(a.getFlag(systemId, "e2eFixture")))) await actor.delete();
      const actor = await Actor.create({ name: "[E2E] PC", type: "pc", flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } } });
      const [stack] = await actor!.createEmbeddedDocuments("Item", [{ name: "[E2E] FMJ", type: "ammunition", system: { quantity: 5 } }]);
      return { actorId: actor!.id, stackId: stack!.id };
    },
    { systemId: SYSTEM_ID, lane: fixtureLane },
  );

  // A batch whose second operation fails validation (an update of an Item
  // that doesn't exist): the dry run catches it and nothing is written —
  // not even the valid creation before it.
  const dryRunFailure = await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const created = foundry.utils.randomID();
    let threw = false;
    try {
      await foundry.documents.modifyBatch([
        { action: "create", documentName: "Item", parent: actor, keepId: true, data: [{ _id: created, name: "[E2E] Should not exist", type: "ammunition" }] },
        { action: "update", documentName: "Item", parent: actor, updates: [{ _id: "doesNotExist0000", name: "x" }] },
      ]);
    } catch {
      threw = true;
    }
    return { threw, created };
  }, actorId);
  expect(dryRunFailure.threw).toBe(true);
  expect(await serverItemIds(page, actorId)).not.toContain(dryRunFailure.created);

  // A batch whose operations are each valid against the starting state
  // but conflict with each other (delete an Item, then update it): every
  // dry run passes, the server then applies the deletion and fails the
  // update — and the deletion stays. The call itself doesn't throw; the
  // failure only appears as a notification.
  const realPhaseFailure = await page.evaluate(async ({ actorId, stackId }) => {
    const actor = game.actors.get(actorId)!;
    let threw = false;
    try {
      await foundry.documents.modifyBatch([
        { action: "delete", documentName: "Item", parent: actor, ids: [stackId] },
        { action: "update", documentName: "Item", parent: actor, updates: [{ _id: stackId, name: "renamed" }] },
      ]);
    } catch {
      threw = true;
    }
    return { threw };
  }, { actorId, stackId });
  expect(realPhaseFailure.threw).toBe(false);
  expect(await serverItemIds(page, actorId)).not.toContain(stackId);

  // The public submit, run here on the executing (GM) client, refuses
  // what isn't a plan — such as a refused planner's undefined `.value` —
  // rather than throwing.
  const notAPlan = await page.evaluate(async (actorId) => {
    const result = await game.dos100.inventory.submit(game.actors.get(actorId)!, undefined as never, "Console unload");
    return result.ok ? null : result.error?.reason;
  }, actorId);
  expect(notAPlan).toBe("invalidRequest");

});

// Everything about each of an Actor's Items but when it was last written, by
// id: two Items of one name are two.
const itemSources = (page: Page, actorId: string): Promise<Record<string, Record<string, unknown>>> => page.evaluate((actorId) => Object.fromEntries(game.actors.get(actorId)!.items.map((item) => {
  const { _stats, ...source } = item.toObject() as unknown as Record<string, unknown>;
  void _stats;
  return [item.id, source];
})), actorId);
const namesOf = (sources: Record<string, Record<string, unknown>>) => Object.values(sources).map((source) => source["name"] as string).sort();

test("loading the last rounds takes their stack and its children away; Undo, and the rollback of a refused load, bring back the same documents", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const documents = (page: Page) => itemSources(page, actorId);
  const names = async () => namesOf(await documents(page));
  // Rounds granting a child, which grants a child and two supplements, and
  // a supplement of their own.
  await page.evaluate(async ({ actorId, systemId }) => {
    const actor = game.actors.get(actorId)!;
    for (const item of [...actor.items]) await item.delete();
    const grant = (kind: string, name: string, type = "trait", grants: object[] = []) => ({ id: name.replace(/\W/g, "").padEnd(16, "0").slice(0, 16), kind, type, name, img: "", system: { grants } });
    await actor.createEmbeddedDocuments("Item", [
      { name: "Rounds", type: "ammunition", system: { caliber: "9mm", quantity: 5, grants: [
        grant("child", "Child", "ability", [grant("child", "Grandchild"), grant("supplement", "Nested"), grant("supplement", "Moved")]),
        grant("supplement", "Supplement"),
      ] } },
      { name: "Box", type: "magazine", system: { caliber: "9mm", capacity: 20 } },
      { name: "Linked", type: "trait", system: { description: "By hand" } },
      { name: "Keeper", type: "ability" },
    ]);
    await game.dos100.energyShields.settled(actor);
    const item = (name: string) => actor.items.getName(name)!;
    const drop = (parent: string, name: string, tab: string) => (item(parent).sheet as unknown as { _onDropLink(event: object, section: object): Promise<void> })._onDropLink({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid: item(name).uuid }) } }, { dataset: { tab } });
    // One more child, linked later; then each made different from what was granted.
    await drop("Rounds", "Linked", "children");
    await item("Child").update({ name: "Child, edited", "system.active": false, "system.description": "Mine" });
    await item("Grandchild").update({ "system.description": "Deep", "system.active": false });
    await item("Nested").update({ "system.description": "Nested, edited", [`flags.${systemId}.mark`]: 1 });
  }, { actorId, systemId: SYSTEM_ID });
  const before = await documents(page);
  const all = ["Box", "Child, edited", "Grandchild", "Keeper", "Linked", "Moved", "Nested", "Rounds", "Supplement"];
  expect(namesOf(before)).toEqual(all);
  const load = (refuse: boolean) => page.evaluate(async ({ actorId, refuse }) => {
    const api = game.dos100.inventory;
    const actor = game.actors.get(actorId)!;
    const view = api.view(actor);
    const planned = api.planners.planRefill(view, actor.items.getName("Box")!.id, [{ snapshot: api.snapshot(view.ammunition[0]), quantity: 1 }]);
    // Refused: the stack goes, but the Magazine's own update doesn't land.
    const hooks = (globalThis as unknown as { Hooks: { on(name: string, fn: () => boolean): number; off(name: string, id: number): void } }).Hooks;
    const veto = refuse ? hooks.on("preUpdateItem", () => false) : null;
    try {
      const result = await api.submit(actor, planned.value, "Load");
      await game.dos100.energyShields.settled(actor);
      return result.ok ? "ok" : result.error?.reason;
    } finally {
      if (veto !== null) hooks.off("preUpdateItem", veto);
    }
  }, { actorId, refuse });
  const undo = () => page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const result = await game.dos100.inventory.undoLast(actor);
    await game.dos100.energyShields.settled(actor);
    return result.ok ? "ok" : result.error;
  }, actorId);

  // Rolled back whole.
  expect(await load(true)).toBe("rolledBack");
  expect(await documents(page)).toEqual(before);

  // Undone: the same ids, links, switches and edits, each exactly once.
  expect(await load(false)).toBe("ok");
  expect(await names()).toEqual(["Box", "Keeper", "Moved", "Nested", "Supplement"]);
  expect(await undo()).toBe("ok");
  expect(await documents(page)).toEqual(before);

  // A supplement given to another Item meanwhile stays that one's.
  expect(await load(false)).toBe("ok");
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const keeper = actor.items.getName("Keeper")!.sheet as unknown as { _onDropLink(event: object, section: object): Promise<void> };
    await keeper._onDropLink({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid: actor.items.getName("Moved")!.uuid }) } }, { dataset: { tab: "supplements" } });
  }, actorId);
  const moved = await documents(page);
  expect(await undo()).toBe("ok");
  const [movedId, keeperId] = ["Moved", "Keeper"].map((name) => Object.keys(moved).find((id) => moved[id]!["name"] === name)!) as [string, string];
  const expected = { ...before, [movedId]: moved[movedId], [keeperId]: moved[keeperId] };
  expect(await documents(page)).toEqual(expected);
  expect(await names()).toEqual(all);
  const owned = () => page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    const names = (parent: string, kind: string) => (actor.items.getName(parent) as unknown as { ownedGrantIds(kind: string): string[] }).ownedGrantIds(kind).map((id) => actor.items.get(id)!.name);
    return { child: names("Child, edited", "supplementItemIds"), keeper: names("Keeper", "supplementItemIds"), rounds: names("Rounds", "childItemIds") };
  }, actorId);
  const links = { child: ["Nested"], keeper: ["Moved"], rounds: ["Child, edited", "Linked"] };
  expect(await owned()).toEqual(links);

  // And as the server has them.
  await reloadGmPage(page);
  expect(await documents(page)).toEqual(expected);
  expect(await owned()).toEqual(links);
});

test("Undo of an unload, and its rollback, take back the stack and all it granted, and only while that is as the unload made it", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const act = (what: "load" | "unload" | "undo", refuse = false) => page.evaluate(async ({ actorId, what, refuse }) => {
    const api = game.dos100.inventory;
    const actor = game.actors.get(actorId)!;
    const view = api.view(actor);
    const box = actor.items.getName("Box")!.id;
    // Refused: the stack is made, but the Magazine's own update doesn't land.
    const hooks = (globalThis as unknown as { Hooks: { on(name: string, fn: (item: { type: string }) => boolean | void): number; off(name: string, id: number): void } }).Hooks;
    const veto = refuse ? hooks.on("preUpdateItem", (item) => (item.type === "magazine" ? false : undefined)) : null;
    try {
      const result = what === "undo"
        ? await api.undoLast(actor)
        : await api.submit(actor, (what === "load" ? api.planners.planRefill(view, box, [{ snapshot: api.snapshot(view.ammunition[0]), quantity: 1 }]) : api.planners.planUnload(view, box)).value, what);
      await game.dos100.energyShields.settled(actor);
      return result.ok ? "ok" : result.error?.reason;
    } finally {
      if (veto !== null) hooks.off("preUpdateItem", veto);
    }
  }, { actorId, what, refuse });
  const edit = (name: string, changes: Record<string, unknown>) => page.evaluate(async ({ actorId, name, changes }) => { await game.actors.get(actorId)!.items.getName(name)!.update(changes); }, { actorId, name, changes });
  // Five rounds that grant a child, which grants one too, and a supplement at
  // each level, one sharing the name of an Item already there; all loaded.
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    for (const item of [...actor.items]) await item.delete();
    const grant = (id: string, name: string, type: string, grants: object[] = [], kind = "child") => ({ id: id.padEnd(16, "0"), kind, type, name, img: "", system: { grants } });
    await actor.createEmbeddedDocuments("Item", [
      { name: "Rounds", type: "ammunition", system: { caliber: "9mm", quantity: 5, grants: [
        grant("child", "Child", "ability", [grant("deep", "Grandchild", "trait", [grant("nested2", "Deepest", "trait", [], "supplement")]), grant("nested", "Nested", "trait", [], "supplement")]),
        grant("extra", "Trait", "trait", [grant("own", "Its own", "trait")], "supplement"),
      ] } },
      { name: "Box", type: "magazine", system: { caliber: "9mm", capacity: 20 } },
      { name: "Keeper", type: "ability" },
    ]);
    await game.dos100.energyShields.settled(actor);
  }, actorId);
  expect(await act("load")).toBe("ok");
  // Supplements outlive the stack that granted them; only the Trait is kept
  // here, as one's own.
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    for (const name of ["Nested", "Deepest"]) await actor.items.getName(name)!.delete();
  }, actorId);
  const loaded = await itemSources(page, actorId);
  expect(namesOf(loaded)).toEqual(["Box", "Its own", "Keeper", "Trait"]);
  const unloaded = ["Box", "Child", "Deepest", "Grandchild", "Its own", "Its own", "Keeper", "Nested", "Rounds", "Trait", "Trait"];

  // As it was made, all it granted with it, each time.
  for (let cycle = 0; cycle < 2; cycle++) {
    expect(await act("unload")).toBe("ok");
    expect(namesOf(await itemSources(page, actorId))).toEqual(unloaded);
    expect(await act("undo")).toBe("ok");
    expect(await itemSources(page, actorId)).toEqual(loaded);
  }
  // An unload that lands only in part leaves none of it either.
  expect(await act("unload", true)).toBe("rolledBack");
  expect(await itemSources(page, actorId)).toEqual(loaded);
  await reloadGmPage(page);
  expect(await itemSources(page, actorId)).toEqual(loaded);
  expect((await serverItemIds(page, actorId)).sort()).toEqual(Object.keys(loaded).sort());

  // Changed since, each way alone: refused, and nothing is touched.
  expect(await act("unload")).toBe("ok");
  const made = await itemSources(page, actorId);
  const refused = async (names = namesOf(made)) => {
    const changed = await itemSources(page, actorId);
    expect(changed).not.toEqual(made);
    expect(await act("undo")).toBe("undoStale");
    expect(await itemSources(page, actorId)).toEqual(changed);
    expect(namesOf(changed)).toEqual(names);
    expect((await serverItemIds(page, actorId)).sort()).toEqual(Object.keys(changed).sort());
  };
  await edit("Rounds", { "system.description": "Marked" });
  await refused();
  await edit("Rounds", { "system.description": "" });
  await edit("Grandchild", { "system.description": "Mine" });
  await refused();
  await edit("Grandchild", { "system.description": "" });
  for (const name of ["Nested", "Deepest"]) {
    await edit(name, { "system.description": "Mine" });
    await refused();
    await edit(name, { "system.description": "" });
  }
  expect(await itemSources(page, actorId)).toEqual(made);
  const link = (parent: string, id: string, tab: string) => page.evaluate(async ({ actorId, parent, id, tab }) => {
    const actor = game.actors.get(actorId)!;
    const sheet = actor.items.getName(parent)!.sheet as unknown as { _onDropLink(event: object, section: object): Promise<void> };
    await sheet._onDropLink({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid: actor.items.get(id)!.uuid }) } }, { dataset: { tab } });
  }, { actorId, parent, id, tab });
  const idOf = (name: string, among: Record<string, Record<string, unknown>>) => Object.keys(among).find((id) => among[id]!["name"] === name)!;
  // A supplement moved to another Item; then taken back.
  const nested = idOf("Nested", made);
  await link("Keeper", nested, "supplements");
  const moved = await itemSources(page, actorId);
  expect(moved[nested]).not.toEqual(made[nested]);
  await refused();
  await page.evaluate(async ({ actorId, changed }) => { for (const { _id, flags } of changed) await game.actors.get(actorId)!.items.get(_id)!.update({ flags }); }, {
    actorId,
    changed: Object.keys(made).filter((id) => JSON.stringify(made[id]) !== JSON.stringify(moved[id])).map((id) => ({ _id: id, flags: { [SYSTEM_ID]: (made[id]!["flags"] as Record<string, object>)[SYSTEM_ID] ?? { supplementItemIds: [] } } })),
  });
  const { [idOf("Keeper", made)]: keeper, ...others } = await itemSources(page, actorId);
  expect({ ...others, [idOf("Keeper", made)]: made[idOf("Keeper", made)] }).toEqual(made);
  expect(keeper!["name"]).toBe("Keeper");
  // An Item of one's own, linked through Links.
  await link("Rounds", idOf("Trait", loaded), "children");
  const children = () => page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    return (actor.items.getName("Rounds") as unknown as { ownedGrantIds(kind: string): string[] }).ownedGrantIds("childItemIds").map((id) => actor.items.get(id)!.name);
  }, actorId);
  expect(await children()).toEqual(["Child", "Trait"]);
  await refused();
  expect(await children()).toEqual(["Child", "Trait"]);
  await reloadGmPage(page);
  expect(namesOf(await itemSources(page, actorId))).toEqual(namesOf(made));
  expect(await children()).toEqual(["Child", "Trait"]);
});

test("two clients loading the same rounds: the executor serializes them; without it they duplicate ammunition", async ({ foundryPage: gm, fixtureLane, browser }) => {
  test.setTimeout(120_000);
  await gm.evaluate(async ({ systemId, lane }) => {
    for (const actor of game.actors.filter((a) => a.getFlag(systemId, "e2eLane") === lane && Boolean(a.getFlag(systemId, "e2eFixture")))) await actor.delete();
  }, { systemId: SYSTEM_ID, lane: fixtureLane });
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    // ── Without the executor (as when no GM is connected) ──────────────
    // Both clients validate against 30 loose rounds, held at the point
    // between validation and write until both have validated, then both
    // write: 20 + 20 loaded and 10 loose — 50 rounds from 30.
    const unguarded = await raceActor(gm, fixtureLane, player.userId, "[E2E] PC");
    for (const page of [gm, player.page]) {
      await page.evaluate(() => {
        const gate = window as unknown as Gate;
        gate.__arrived = false;
        const held = new Promise<void>((resolve) => (gate.__release = resolve));
        game.dos100.inventory.testing.setExecutorMode("local");
        game.dos100.inventory.testing.setCommitBarrier(async () => {
          gate.__arrived = true;
          await held;
        });
      });
    }
    await planLoad(gm, unguarded, "[E2E] Box A");
    await planLoad(player.page, unguarded, "[E2E] Box B");
    const racing = [submitPlanned(gm, unguarded), submitPlanned(player.page, unguarded)];
    for (const page of [gm, player.page]) await page.waitForFunction(() => (window as unknown as Gate).__arrived === true);
    for (const page of [gm, player.page]) await page.evaluate(() => (window as unknown as Gate).__release!());
    const unguardedResults = await Promise.all(racing);
    expect(unguardedResults.map((r) => r.ok)).toEqual([true, true]);
    await expect.poll(() => totalRounds(gm, unguarded)).toBe(50);

    // ── Through the executor (the designated GM) ───────────────────────
    // The same two plans, both made against 30 loose rounds: the executor
    // runs them one at a time, so the second fails as stale and the
    // Actor still has exactly 30.
    for (const page of [gm, player.page]) {
      await page.evaluate(() => {
        game.dos100.inventory.testing.setCommitBarrier(null);
        game.dos100.inventory.testing.setExecutorMode("auto");
      });
    }
    const guarded = await raceActor(gm, fixtureLane, player.userId, "[E2E] PC 2");
    await planLoad(gm, guarded, "[E2E] Box A");
    await planLoad(player.page, guarded, "[E2E] Box B");
    const results = await Promise.all([submitPlanned(gm, guarded), submitPlanned(player.page, guarded)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)?.error?.reason).toBe("stale");
    await expect.poll(() => totalRounds(gm, guarded)).toBe(30);
    await expect.poll(() => totalRounds(player.page, guarded)).toBe(30);

    // ── Small changes from both at once ────────────────────────────────
    // Every step of both counts, and the last object is used once.
    await gm.evaluate(async (id) => {
      const free = { value: 0, formula: "", perAttack: false };
      const use = {
        id: "use", img: "icons/svg/item-bag.svg", name: "Use", identifier: "use", description: "", type: "utility", activation: { type: "full", cost: null }, target: "", range: { type: "touch" }, area: "",
        duration: { type: "na", value: "" }, concentration: false, dismissible: false, uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 1, formula: "1", perAttack: false }, actionCost: free },
        notes: { effectNotes: [], footnotes: [] }, opposedTest: { options: [], targetFailureEffect: null },
      };
      await game.actors.get(id)!.createEmbeddedDocuments("Item", [{ name: "Flare", type: "gear", system: { stacking: { type: "stack", quantity: 7 }, actions: { uses: { per: "single" }, items: { use }, pinned: false, notes: { effectNotes: [], footnotes: [] } } } }]);
    }, guarded);
    const flares = (page: Page) => page.evaluate((id) => (game.actors.get(id)!.items.getName("Flare")?.system["stacking"] as { quantity: number } | undefined)?.quantity, guarded);
    await expect.poll(() => flares(player.page)).toBe(7);
    const useFlare = (page: Page, times: number) => page.evaluate(async ({ id, times }) => {
      const item = game.actors.get(id)!.items.getName("Flare") as unknown as { useAction(id: string): Promise<void> };
      await Promise.all(Array.from({ length: times }, () => item.useAction("use")));
    }, { id: guarded, times });
    await Promise.all([useFlare(gm, 3), useFlare(player.page, 3)]);
    for (const page of [gm, player.page]) await expect.poll(() => flares(page)).toBe(1);
    await Promise.all([useFlare(gm, 1), useFlare(player.page, 1)]);
    for (const page of [gm, player.page]) await expect.poll(() => flares(page)).toBe(0);
    const refusals = async () => (await Promise.all([gm, player.page].map((page) => page.locator("#notifications .notification.warning").filter({ hasText: "Flare: Use" }).count()))).reduce((a, b) => a + b, 0);
    await expect.poll(refusals).toBe(1);

    // Debug Mode's account, on the client that executes: whose Actor, who
    // ran it and how it ended. With it off, nothing.
    const accounts: string[] = [];
    gm.on("console", (message) => { if (message.text().includes("Inventory operation")) accounts.push(message.text()); });
    const box = (delta: number, debugMode: boolean) => gm.evaluate(async ({ id, delta, debugMode }) => {
      const get = game.settings.get;
      const { debug } = console;
      // As text: a console message shows an object only by its first keys.
      console.debug = (message: string, details: object) => debug(message, JSON.stringify(details));
      game.settings.get = function (scope: string, key: string) { return key === "debugMode" ? debugMode : get.call(this, scope, key); };
      try {
        const actor = game.actors.get(id)!;
        const source = actor.items.getName("[E2E] FMJ")!;
        const expected = Number(source.system["quantity"]) + delta;
        const sheet = actor.sheet as unknown as { render(options: object): Promise<unknown>; element: HTMLElement; close(): Promise<unknown> };
        await sheet.render({ force: true });
        sheet.element.querySelector<HTMLElement>(`[data-action="adjustQuantity"][data-item-id="${source.id}"][data-delta="${delta}"]`)!.click();
        for (let i = 0; i < 100 && source.system["quantity"] !== expected; i++) await new Promise((resolve) => setTimeout(resolve, 20));
        // Reported once it is read back, just after the write.
        await new Promise((resolve) => setTimeout(resolve, 200));
        await sheet.close();
        if (source.system["quantity"] !== expected) throw new Error("The quantity wasn't changed");
      } finally {
        console.debug = debug;
        game.settings.get = get;
      }
    }, { id: guarded, delta, debugMode });
    await box(1, false);
    expect(accounts).toEqual([]);
    await box(-1, true);
    await expect.poll(() => accounts.join("\n")).toContain(`"uuid":"Actor.${guarded}"`);
    expect(accounts.join("\n")).toContain(`"executor":"${e2eGmUserLabel(fixtureLane)}"`);
    expect(accounts.join("\n")).toContain("adjustQuantity");

    // ── An answer that never comes ─────────────────────────────────────
    // The change is sent once and never again: it may have been applied.
    // Debug Mode says so, on the client that asked.
    const messages: string[] = [];
    player.page.on("console", (message) => { if (message.text().includes("Inventory operation")) messages.push(message.text()); });
    const lost = await player.page.evaluate(async ({ id, gmName }) => {
      const get = game.settings.get;
      game.settings.get = function (scope: string, key: string) { return key === "debugMode" ? true : get.call(this, scope, key); };
      // This lane's GM, not whichever one Foundry designates.
      const executor = game.users.find((u) => u.name === gmName) as unknown as { query: unknown };
      let sent = 0;
      executor.query = () => { sent++; return Promise.reject(new Error("No answer")); };
      const actor = game.actors.get(id)!;
      const box = actor.items.getName("[E2E] FMJ")!;
      try {
        const sheet = actor.sheet as unknown as { render(options: object): Promise<unknown>; element: HTMLElement; close(): Promise<unknown> };
        await sheet.render({ force: true });
        sheet.element.querySelector<HTMLElement>(`[data-action="adjustQuantity"][data-item-id="${box.id}"][data-delta="1"]`)!.click();
        await new Promise((resolve) => setTimeout(resolve, 300));
        await sheet.close();
      } finally {
        delete (executor as { query?: unknown }).query;
        game.settings.get = get;
      }
      return { sent, quantity: box.system["quantity"] };
    }, { id: guarded, gmName: e2eGmUserLabel(fixtureLane) });
    expect(lost).toEqual({ sent: 1, quantity: 10 });
    await expect(player.page.locator("#notifications .notification.warning").filter({ hasText: "may or may not have been applied" })).toBeVisible();
    expect(messages.join("\n")).toContain("Inventory operation answered: unconfirmed");

    // The winner's client holds the record; deleting the Actor drops it.
    const winner = results[0]!.ok ? gm : player.page;
    expect(await winner.evaluate((id) => game.dos100.inventory.history(`Actor.${id}`).length, guarded)).toBe(1);
    await gm.evaluate((id) => game.actors.get(id)!.delete(), guarded);
    await expect.poll(() => winner.evaluate((id) => game.dos100.inventory.history(`Actor.${id}`).length, guarded)).toBe(0);
  } finally {
    for (const page of [gm, player.page]) {
      await page.evaluate(() => {
        game.dos100.inventory.testing.setCommitBarrier(null);
        game.dos100.inventory.testing.setExecutorMode("auto");
      }).catch(() => {});
    }
    await player.close();
  }
});
