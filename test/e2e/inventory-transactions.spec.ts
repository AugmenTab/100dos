// Foundry's write guarantees, and the inventory executor that compensates
// for what they don't cover. These need a live server (batch semantics)
// and, for the race, two clients — nothing here is reachable from the
// browser tier. See docs/architecture.md, "Inventory operations".
import { expect, type Page } from "@playwright/test";
import { test } from "./support/diagnostics.js";
import { SYSTEM_ID } from "./support/constants.js";
import { openPlayerClient } from "./support/second-client.js";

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

    // The winner's client holds the record; deleting the Actor drops it.
    const winner = results[0]!.ok ? gm : player.page;
    expect(await winner.evaluate((id) => game.dos100.inventory.history(id).length, guarded)).toBe(1);
    await gm.evaluate((id) => game.actors.get(id)!.delete(), guarded);
    await expect.poll(() => winner.evaluate((id) => game.dos100.inventory.history(id).length, guarded)).toBe(0);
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
