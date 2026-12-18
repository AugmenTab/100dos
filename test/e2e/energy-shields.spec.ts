import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { openPlayerClient } from "./support/second-client.js";
import { SYSTEM_ID } from "./support/constants.js";
import { type Page } from "@playwright/test";

// The Energy Shield lifecycle in live Foundry, through the documents: Item
// operations reconcile the Actor's stored state once they (and their
// cascades) complete, and a competing exclusive source asks before
// replacing the primary. The lifecycle tests open no sheet, so the
// prepared figures never depend on rendering; the stale-view test opens
// one because the stale form is the point; the race needs two clients.

type Shields = { primarySourceId: string | null; sources: Record<string, { integrity: number; remainingDelay: number }> };

const stored = (page: Page, actorId: string) =>
  page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system as unknown as { energyShields: Shields }).energyShields, actorId);

const shield = (stacking: string, integrity: number, rechargeDelay: number, rechargeRate: number) => ({ stacking, integrity, rechargeDelay, rechargeRate });

const state = (integrity: number, remainingDelay = 0) => ({ integrity, remainingDelay });

// This client's shield work on the Actor is done: every operation it
// started reconciled (any decision answered), every manual one run.
const settled = (page: Page, actorId: string) =>
  page.evaluate(async (actorId) => { await game.dos100.energyShields.settled(game.actors.get(actorId)!); }, actorId);

test("an Actor created holding its shields starts them at baseline, and a duplicate keeps the original's state", async ({ foundryPage: page, fixtureLane }) => {
  await resetFixtures(page, fixtureLane);
  const result = await page.evaluate(async ({ shields, lane }) => {
    const flags = { "100dos": { e2eFixture: "pc", e2eLane: lane } };
    const read = (actor: E2EActorDocument) => {
      const s = (actor.toObject().system as { energyShields: Shields }).energyShields;
      const name = (id: string | null) => (id ? actor.items.get(id)?.name ?? `?${id}` : null);
      return { primary: name(s.primarySourceId), sources: Object.fromEntries(Object.entries(s.sources).map(([id, v]) => [name(id), v.integrity])) };
    };
    const settle = (actor: E2EActorDocument) => game.dos100.energyShields.settled(actor);
    const original = (await Actor.create({
      name: "[E2E] Created PC", type: "pc", flags,
      items: [
        { name: "Harness", type: "gear", system: { equipped: true, energyShield: shields.harness } },
        { name: "Ring", type: "trait", system: { active: true, energyShield: shields.ring } },
      ],
    } as unknown as Record<string, unknown>))!;
    await settle(original);
    const created = read(original);
    const harness = original.items.getName("Harness")!.id;
    await original.update({ [`system.energyShields.sources.${harness}.integrity`]: 12 });
    const copy = (await Actor.create({ ...original.toObject(), name: "[E2E] Copied PC" } as unknown as Record<string, unknown>))!;
    await settle(copy);
    return { created, copied: read(copy) };
  }, { shields: { harness: shield("exclusive", 50, 2, 5), ring: shield("overshieldOnly", 8, 0, 0) }, lane: fixtureLane });
  expect(result).toEqual({
    created: { primary: "Harness", sources: { Harness: 50, Ring: 8 } },
    copied: { primary: "Harness", sources: { Harness: 12, Ring: 8 } },
  });
});

test("shield state follows acquisition, replacement declined and accepted, Overshields, promotion, refresh and reactivation, stored on the Actor alone", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const create = (data: object) =>
    page.evaluate(async ({ actorId, data }) => (await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [data]))[0]!.id, { actorId, data });
  const updateItem = (id: string, data: Record<string, unknown>) =>
    page.evaluate(async ({ actorId, id, data }) => { await game.actors.get(actorId)!.items.get(id)!.update(data); }, { actorId, id, data });
  const adjust = (data: Record<string, unknown>) =>
    page.evaluate(async ({ actorId, data }) => { await game.actors.get(actorId)!.update(data); }, { actorId, data });
  const dialog = page.locator(".energy-shield-decision-dialog");

  // 1–2. An equipped exclusive shield becomes the primary at its baseline;
  // then it's partly depleted by hand.
  const armor = await create({ name: "Shield Harness", type: "gear", system: { equipped: true, energyShield: shield("exclusive", 80, 2, 10) } });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: armor, sources: { [armor]: state(80) } });
  await adjust({ [`system.energyShields.sources.${armor}`]: state(50, 1) });

  // 3–4. A competing exclusive shield asks first, comparing both as
  // primaries; Cancel keeps the primary and its state, and the newcomer
  // stays unselected with no state.
  const spare = await create({ name: "Spare Shield", type: "gear", system: { equipped: true, energyShield: shield("exclusive", 60, 3, 10) } });
  await expect(dialog.locator("tr[data-current]")).toContainText("Shield Harness");
  await expect(dialog.locator("tr[data-current]")).toContainText("50 / 80");
  await expect(dialog.locator(`tr[data-shield-source="${spare}"]`)).toContainText("60 / 60");
  await dialog.locator('button[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  await settled(page, actorId);
  expect(await stored(page, actorId)).toEqual({ primarySourceId: armor, sources: { [armor]: state(50, 1) } });

  // 5. Introducing it again (re-equipped) and switching: it starts at its
  // baseline, and the old exclusive primary keeps no state.
  await updateItem(spare, { "system.equipped": false });
  await updateItem(spare, { "system.equipped": true });
  await dialog.locator('button[data-action="confirm"]').click();
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: spare, sources: { [spare]: state(60) } });

  // 6. A stackable and an Overshield-only source join as Overshields at
  // their own Integrity. The stackable one's Change raises the primary's
  // maximum, never its current Integrity.
  const halo = await create({
    name: "Halo", type: "trait",
    system: { active: true, energyShield: shield("stackable", 25, 1, 5), changes: { computed: [{ id: "c1", enabled: true, target: "energyShieldIntegrity", mode: "add", formula: "20", source: { id: "", name: "" } }], conditional: [] } },
  });
  const ring = await create({ name: "Overcharge Ring", type: "trait", system: { active: true, energyShield: shield("overshieldOnly", 10, 0, 0) } });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: spare, sources: { [spare]: state(60), [halo]: state(25), [ring]: state(10) } });

  // 7. Each Overshield pool is adjusted on its own.
  await adjust({ [`system.energyShields.sources.${halo}.integrity`]: 7, [`system.energyShields.sources.${ring}.integrity`]: 3 });

  // 8–9. Removing the primary promotes the stackable Overshield, which
  // keeps its state; the remaining exclusive source isn't chosen for the
  // user, and the Overshield-only source can't be primary.
  await page.evaluate(async ({ actorId, spare }) => { await game.actors.get(actorId)!.items.get(spare)!.delete(); }, { actorId, spare });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: halo, sources: { [halo]: state(7), [ring]: state(3) } });

  // 10–11. The refresh, as one Actor update: the recharging primary to its
  // resolved maximum (25 + its own Change's 20), the non-recharging
  // Overshield left depleted.
  const updates = await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const hooks = (globalThis as unknown as { Hooks: { on(name: string, fn: (document: { id: string }) => void): number; off(name: string, id: number): void } }).Hooks;
    let count = 0;
    const hook = hooks.on("updateActor", (document) => { if (document.id === actorId) count += 1; });
    await (actor as unknown as { refreshEnergyShields(): Promise<boolean> }).refreshEnergyShields();
    hooks.off("updateActor", hook);
    return count;
  }, actorId);
  expect(updates).toBe(1);
  expect(await stored(page, actorId)).toEqual({ primarySourceId: halo, sources: { [halo]: state(45), [ring]: state(3) } });

  // 12. A source that stops contributing loses its state, and returns at
  // its baseline.
  await updateItem(ring, { "system.active": false });
  await expect.poll(async () => (await stored(page, actorId)).sources[ring]).toBeUndefined();
  await updateItem(ring, { "system.active": true });
  await expect.poll(async () => (await stored(page, actorId)).sources[ring]).toEqual(state(10));

  // 13. Prepared without a sheet; the Item keeps the grant, the Actor the
  // state, and nothing derived is stored.
  const persisted = await page.evaluate(({ actorId, ring }) => {
    const actor = game.actors.get(actorId)!;
    const stage = (actor as unknown as { derivation: { energyShields: { primary: { itemId: string; maximum: { value: number } }; overshield: object; available: number; unselected: { itemId: string }[] } } }).derivation.energyShields;
    return {
      sheetOpen: Boolean((actor.sheet as unknown as { rendered?: boolean } | null)?.rendered),
      primary: [stage.primary.itemId, stage.primary.maximum.value],
      overshield: stage.overshield,
      available: stage.available,
      unselected: stage.unselected.map((source) => source.itemId),
      storedKeys: Object.keys((actor.toObject().system as { energyShields: object }).energyShields).sort(),
      ringGrant: (actor.items.get(ring)!.toObject().system as { energyShield: object }).energyShield,
    };
  }, { actorId, ring });
  expect(persisted).toEqual({
    sheetOpen: false,
    primary: [halo, 45],
    overshield: { value: 10, max: 10 },
    available: 55,
    unselected: [armor],
    storedKeys: ["primarySourceId", "sources"],
    ringGrant: shield("overshieldOnly", 10, 0, 0),
  });

  // 14. A transition recorded while a reconciliation's plan is in flight
  // isn't acknowledged by it, even for a source that plan already saw: an
  // exclusive source declined in the same operation that adds a stackable
  // one; while that plan is held at the executor, it is unequipped and
  // re-equipped. Once the plan lands, the newer introduction still asks.
  await page.evaluate(() => {
    const gate = window as unknown as Gate;
    gate.__arrived = false;
    const held = new Promise<void>((resolve) => (gate.__release = resolve));
    game.dos100.energyShields.testing.setCommitBarrier(async () => {
      gate.__arrived = true;
      await held;
    });
  });
  try {
    const [extra, emitter] = await page.evaluate(async ({ actorId, grants }) => {
      const actor = game.actors.get(actorId)!;
      await actor.createEmbeddedDocuments("Item", [
        { name: "Extra Harness", type: "gear", system: { equipped: true, energyShield: grants.extra } },
        { name: "Emitter", type: "trait", system: { active: true, energyShield: grants.emitter } },
      ]);
      return [actor.items.getName("Extra Harness")!.id, actor.items.getName("Emitter")!.id];
    }, { actorId, grants: { extra: shield("exclusive", 70, 2, 10), emitter: shield("stackable", 15, 1, 5) } });
    const asking = dialog.filter({ has: page.locator(`tr[data-shield-source="${extra}"]`) });
    await expect(asking).toBeVisible();
    // Scoped to the asking dialog: an earlier one may still be closing.
    await asking.locator('button[data-action="cancelDialog"]').click();
    await expect(dialog).toHaveCount(0);
    await page.waitForFunction(() => (window as unknown as Gate).__arrived === true);
    await updateItem(extra!, { "system.equipped": false });
    await updateItem(extra!, { "system.equipped": true });
    await page.evaluate(() => (window as unknown as Gate).__release!());
    await expect(dialog.locator(`tr[data-shield-source="${extra}"]`)).toBeVisible();
    await dialog.locator('button[data-action="cancelDialog"]').click();
    await settled(page, actorId);
    expect(await stored(page, actorId)).toEqual({ primarySourceId: halo, sources: { [halo]: state(45), [ring]: state(10), [emitter!]: state(15) } });
  } finally {
    await page.evaluate(() => game.dos100.energyShields.testing.setCommitBarrier(null));
  }
});

const booster = {
  name: "Booster", type: "trait",
  system: { active: true, changes: { computed: [{ id: "c1", enabled: true, target: "energyShieldIntegrity", mode: "add", formula: "20", source: { id: "", name: "" } }], conditional: [] } },
};

test("operations are bounded explicitly: back-to-back awaited writes stay separate, cascades are awaited, refused writes settle, and refresh follows a pending promotion", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const result = await page.evaluate(async ({ actorId, grants, booster }) => {
    const actor = game.actors.get(actorId)!;
    const api = game.dos100.energyShields;
    const read = () => (actor.toObject().system as { energyShields: Shields }).energyShields;
    const make = async (data: object) => (await actor.createEmbeddedDocuments("Item", [data]))[0]!;
    const deplete = (id: string, integrity: number) => actor.update({ [`system.energyShields.sources.${id}.integrity`]: integrity });
    const out: Record<string, unknown> = {};

    // 1. Depleted to 20/80, then unequipped and re-equipped by two awaited
    // writes back to back, with no sleep or polling between: two
    // operations, so it returns at its baseline.
    const harness = await make({ name: "Harness", type: "gear", system: { equipped: true, energyShield: grants.harness } });
    await api.settled(actor);
    await deplete(harness.id, 20);
    await harness.update({ "system.equipped": false });
    await harness.update({ "system.equipped": true });
    await api.settled(actor);
    out.reequipped = read();

    // 2. A delayed cascade: a parent whose granted child (created from the
    // parent's hook, after it) carries a stackable shield. Awaiting the
    // acquisition awaits the child; then it joins as an Overshield. Its
    // parent deactivated and reactivated back to back (the child follows
    // through cascades) brings it back at its baseline.
    const parent = await make({ name: "Emitter Rig", type: "trait", system: { active: true, grants: [grants.child] } });
    out.childPresentWhenAwaited = actor.items.getName("Halo Emitter") !== undefined;
    await api.settled(actor);
    const child = actor.items.getName("Halo Emitter")!;
    out.child = child.id;
    out.childJoined = read().sources[child.id];
    await deplete(child.id, 3);
    await parent.update({ "system.active": false });
    await parent.update({ "system.active": true });
    await api.settled(actor);
    out.childReturned = read().sources[child.id];

    // 3. A refused write (the Harness moved into something that isn't a
    // Container) settles: nothing is left waiting and nothing changes.
    const before = JSON.stringify(read());
    await harness.update({ "system.containerId": child.id });
    await api.settled(actor);
    out.refusedChangedNothing = JSON.stringify(read()) === before;

    // 4. A refresh asked while a promotion is pending (the primary is being
    // deleted): it runs after the promotion, refilling the promoted
    // source to its maximum as the primary, a primary-only Change
    // included (25 + 20).
    await make(booster);
    await api.settled(actor);
    await deplete(child.id, 3);
    const removal = harness.delete();
    const refresh = (actor as unknown as { refreshEnergyShields(): Promise<string> }).refreshEnergyShields();
    await removal;
    out.refresh = await refresh;
    out.promoted = read();
    return { ...out, harness: harness.id };
  }, {
    actorId,
    grants: { harness: shield("exclusive", 80, 2, 10), child: { id: "grant00000000001", kind: "child", type: "trait", name: "Halo Emitter", img: "", system: { energyShield: shield("stackable", 25, 1, 5) } } },
    booster,
  });
  const { harness, child } = result as { harness: string; child: string };
  expect(result).toEqual({
    harness,
    child,
    reequipped: { primarySourceId: harness, sources: { [harness]: state(80) } },
    childPresentWhenAwaited: true,
    childJoined: state(25),
    childReturned: state(25),
    refusedChangedNothing: true,
    refresh: "applied",
    promoted: { primarySourceId: child, sources: { [child]: state(45) } },
  });
});

test("stale views never write shield state: the Dashboard form, its Integrity field and the management dialog", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async ({ actorId, grants }) => {
    const actor = game.actors.get(actorId)!;
    const [p] = await actor.createEmbeddedDocuments("Item", [{ name: "Harness", type: "gear", system: { equipped: true, energyShield: grants.p } }]);
    await game.dos100.energyShields.settled(actor);
    await actor.createEmbeddedDocuments("Item", [
      { name: "Halo", type: "trait", system: { active: true, energyShield: grants.s } },
      { name: "Ring", type: "trait", system: { active: true, energyShield: grants.o } },
    ]);
    await game.dos100.energyShields.settled(actor);
    await actor.update({ [`system.energyShields.sources.${p!.id}.integrity`]: 30 });
    return { p: p!.id, s: actor.items.getName("Halo")!.id, o: actor.items.getName("Ring")!.id };
  }, { actorId, grants: { p: shield("exclusive", 80, 2, 10), s: shield("stackable", 25, 1, 5), o: shield("overshieldOnly", 10, 2, 5) } });
  const { p, s, o } = ids;
  // Another client's write, arriving without this view re-rendering.
  const unseen = (data: Record<string, unknown>) =>
    page.evaluate(async ({ actorId, data }) => {
      const operators = (globalThis as unknown as { foundry: { data: { operators: { ForcedDeletion: new () => unknown } } } }).foundry.data.operators;
      const expanded = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, value === "DELETE" ? new operators.ForcedDeletion() : value]));
      await (game.actors.get(actorId)! as unknown as { update(data: object, options: object): Promise<unknown> }).update(expanded, { render: false });
    }, { actorId, data });
  // An unrelated edit that submits the sheet's form.
  const editLuck = async (value: string) => {
    await root.locator('input[name="system.luck.value"]').fill(value);
    await root.locator('input[name="system.luck.value"]').press("Tab");
    await expect.poll(async () => ((await page.evaluate((actorId) => game.actors.get(actorId)!.toObject().system, actorId)) as { luck: { value: number } }).luck.value).toBe(Number(value));
  };
  const conflictNotice = page.getByText("The Energy Shields changed since they were shown");

  const sheetId = await openPcSheet(page, actorId);
  const root = page.locator(`#${sheetId}`);
  const integrity = root.locator("input[data-shield-integrity]");
  // The Dashboard's; Combat has its own.
  const manage = root.locator('[data-tab="dashboard"] [data-action="manageEnergyShields"]');
  await expect(integrity).toHaveValue("30");

  // 1. Refilled elsewhere while this view shows 30: entering a value in
  // the stale field is a conflict, not a write; an unrelated edit
  // submits the form without touching the shields.
  await unseen({ [`system.energyShields.sources.${p}.integrity`]: 80 });
  await expect(integrity).toHaveValue("30");
  await integrity.fill("5");
  await integrity.press("Tab");
  await expect(conflictNotice.first()).toBeVisible();
  await expect(integrity).toHaveValue("80");
  await unseen({ [`system.energyShields.sources.${p}.integrity`]: 50 });
  await editLuck("3");
  expect(await stored(page, actorId)).toEqual({ primarySourceId: p, sources: { [p]: state(50), [s]: state(25), [o]: state(10) } });

  // 2. The primary replaced elsewhere while this view shows the old one:
  // neither its stale Integrity nor an unrelated edit recreates it.
  await unseen({ "system.energyShields.primarySourceId": s, [`system.energyShields.sources.${p}`]: "DELETE" });
  await integrity.fill("7");
  await integrity.press("Tab");
  await expect(integrity).toHaveValue("25");
  await editLuck("4");
  expect(await stored(page, actorId)).toEqual({ primarySourceId: s, sources: { [s]: state(25), [o]: state(10) } });

  // 3. A current view writes its one field.
  await integrity.fill("7");
  await integrity.press("Tab");
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: s, sources: { [s]: state(7), [o]: state(10) } });

  // 4. The management dialog sends only what was edited: a refresh while
  // it is open isn't undone by the untouched pool it still shows.
  const dialog = page.locator(".energy-shield-sources-dialog");
  const field = (id: string, key: string) => dialog.locator(`input[data-shield-source="${id}"][data-shield-state="${key}"]`);
  const save = async () => {
    await dialog.locator('button[data-action="saveAndClose"]').click();
    await expect(dialog).toHaveCount(0);
  };
  await manage.click();
  await expect(field(s, "integrity")).toHaveValue("7");
  await page.evaluate(async (actorId) => { await (game.actors.get(actorId)! as unknown as { refreshEnergyShields(): Promise<string> }).refreshEnergyShields(); }, actorId);
  await field(o, "remainingDelay").fill("2");
  await save();
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: s, sources: { [s]: state(25), [o]: state(10, 2) } });

  // 5. Another user chose a different primary while it was open: saving
  // (the untouched radio still on the old one) is a conflict; the
  // selection isn't switched back and the edit isn't applied.
  await page.locator("#notifications").evaluate((element) => element.replaceChildren());
  await manage.click();
  await expect(field(o, "integrity")).toHaveValue("10");
  await page.evaluate(async ({ actorId, p }) => { await (game.actors.get(actorId)! as unknown as { selectPrimaryEnergyShield(id: string): Promise<string> }).selectPrimaryEnergyShield(p); }, { actorId, p });
  await field(o, "integrity").fill("4");
  await save();
  await expect(conflictNotice.first()).toBeVisible();
  await settled(page, actorId);
  expect(await stored(page, actorId)).toEqual({ primarySourceId: p, sources: { [p]: state(80), [s]: state(25), [o]: state(10, 2) } });

  // 6. A source removed while it was open: its edit is a conflict too.
  await page.locator("#notifications").evaluate((element) => element.replaceChildren());
  await manage.click();
  await expect(field(o, "integrity")).toHaveValue("10");
  await page.evaluate(async ({ actorId, o }) => { await game.actors.get(actorId)!.items.get(o)!.update({ "system.active": false }); }, { actorId, o });
  await settled(page, actorId);
  await field(o, "integrity").fill("1");
  await save();
  await expect(conflictNotice.first()).toBeVisible();
  await settled(page, actorId);
  expect(await stored(page, actorId)).toEqual({ primarySourceId: p, sources: { [p]: state(80), [s]: state(25) } });
});

type Gate = { __arrived?: boolean; __release?: () => void; __queried?: number };

test("two clients: concurrent switches leave one coherent primary, a reconciliation and a manual edit racing a refresh don't undo it, and queued plans whose inputs changed are planned again", async ({ foundryPage: gm, fixtureLane, browser }) => {
  test.setTimeout(120_000);
  await resetFixtures(gm, fixtureLane);
  const player = await openPlayerClient(browser, fixtureLane);
  const ids = { p: "shieldP000000001", x: "shieldX000000001", y: "shieldY000000001" };
  try {
    // A PC the Player owns: P the primary; X and Y exclusive, eligible and
    // declined (created with state, so nothing asks).
    const actorId = await gm.evaluate(async ({ systemId, lane, playerId, ids, grants }) => {
      const gear = (id: string, name: string, energyShield: object) => ({ _id: id, name, type: "gear", system: { equipped: true, energyShield } });
      const actor = await Actor.create({
        name: "[E2E] Shield Race PC", type: "pc",
        ownership: { [playerId]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
        flags: { [systemId]: { e2eFixture: "pc", e2eLane: lane } },
        items: [gear(ids.p, "P Harness", grants.p), gear(ids.x, "X Harness", grants.x), gear(ids.y, "Y Harness", grants.y)],
        system: { energyShields: { primarySourceId: ids.p, sources: { [ids.p]: { integrity: 80, remainingDelay: 0 } } } },
      });
      await game.dos100.energyShields.settled(actor!);
      return actor!.id;
    }, { systemId: SYSTEM_ID, lane: fixtureLane, playerId: player.userId, ids, grants: { p: shield("exclusive", 80, 2, 10), x: shield("exclusive", 70, 2, 10), y: shield("exclusive", 60, 2, 10) } });
    await player.page.waitForFunction((actorId) => game.actors.get(actorId)?.items.find((item) => item.name === "Y Harness") !== undefined, actorId);

    // Holds the executor (this GM) after validating its first shield
    // write, and counts shield requests arriving from other clients.
    const hold = () =>
      gm.evaluate(() => {
        const gate = window as unknown as Gate;
        gate.__arrived = false;
        gate.__queried = 0;
        const held = new Promise<void>((resolve) => (gate.__release = resolve));
        game.dos100.energyShields.testing.setCommitBarrier(async () => {
          gate.__arrived = true;
          await held;
        });
        const queries = (globalThis as unknown as { CONFIG: { queries: Record<string, (data: unknown, context: unknown) => unknown> } }).CONFIG.queries;
        const original = (queries["dos100.commitShieldPlan.original"] ??= queries["dos100.commitShieldPlan"]!);
        queries["dos100.commitShieldPlan"] = (data, context) => {
          gate.__queried = (gate.__queried ?? 0) + 1;
          return original(data, context);
        };
      });
    const release = () => gm.evaluate(() => (window as unknown as Gate).__release!());
    const read = (page: Page) => stored(page, actorId);

    // 1. Both clients switch from P at once, the GM to X and the Player to
    // Y. The GM's write is held after validation; the Player's plan, made
    // from the same state, reaches the executor meanwhile. It's refused
    // as stale and planned again, so the final state is one primary with
    // exactly its own state: no second exclusive pool left behind.
    await hold();
    const gmSwitch = gm.evaluate((actorId) => (game.actors.get(actorId)! as unknown as { selectPrimaryEnergyShield(id: string): Promise<string> }).selectPrimaryEnergyShield("shieldX000000001"), actorId);
    await gm.waitForFunction(() => (window as unknown as Gate).__arrived === true);
    const playerSwitch = player.page.evaluate((actorId) => (game.actors.get(actorId)! as unknown as { selectPrimaryEnergyShield(id: string): Promise<string> }).selectPrimaryEnergyShield("shieldY000000001"), actorId);
    await gm.waitForFunction(() => ((window as unknown as Gate).__queried ?? 0) >= 1);
    await release();
    expect([await gmSwitch, await playerSwitch]).toEqual(["applied", "applied"]);
    for (const page of [gm, player.page]) await expect.poll(() => read(page)).toEqual({ primarySourceId: ids.y, sources: { [ids.y]: state(60) } });

    // 2. The GM refreshes the depleted primary (held), while the Player
    // acquires a stackable shield and then lowers the primary's Integrity
    // from the 10 it saw. The acquisition's reconciliation still applies
    // (it expects nothing the refresh changed); the edit is refused as a
    // conflict instead of undoing the refresh.
    await gm.evaluate(async ({ actorId, y }) => { await game.actors.get(actorId)!.update({ [`system.energyShields.sources.${y}.integrity`]: 10 }); }, { actorId, y: ids.y });
    await expect.poll(() => read(player.page)).toEqual({ primarySourceId: ids.y, sources: { [ids.y]: state(10) } });
    await hold();
    const refresh = gm.evaluate((actorId) => (game.actors.get(actorId)! as unknown as { refreshEnergyShields(): Promise<string> }).refreshEnergyShields(), actorId);
    await gm.waitForFunction(() => (window as unknown as Gate).__arrived === true);
    const playerWork = player.page.evaluate(async ({ actorId, y, grant }) => {
      const actor = game.actors.get(actorId)!;
      await actor.createEmbeddedDocuments("Item", [{ name: "Halo", type: "trait", system: { active: true, energyShield: grant } }]);
      const edit = game.dos100.energyShields.manage(actor, { shownPrimary: y, primary: null, edits: [{ itemId: y, field: "integrity", from: 10, to: 4 }] });
      await game.dos100.energyShields.settled(actor);
      return edit;
    }, { actorId, y: ids.y, grant: shield("stackable", 25, 1, 5) });
    await gm.waitForFunction(() => ((window as unknown as Gate).__queried ?? 0) >= 1);
    await release();
    expect(await refresh).toBe("applied");
    expect(await playerWork).toBe("conflict");
    const halo = await player.page.evaluate((actorId) => game.actors.get(actorId)!.items.getName("Halo")!.id, actorId);
    for (const page of [gm, player.page]) await expect.poll(() => read(page)).toEqual({ primarySourceId: ids.y, sources: { [ids.y]: state(60), [halo]: state(25) } });

    // Holds the executor on a GM edit to Halo's delay (a pool the queued
    // plan doesn't touch), so the Player's next plan waits behind it.
    const holdBehindEdit = async (from: number, to: number) => {
      await hold();
      void gm.evaluate(({ actorId, y, halo, from, to }) =>
        game.dos100.energyShields.manage(game.actors.get(actorId)!, { shownPrimary: y, primary: null, edits: [{ itemId: halo, field: "remainingDelay", from, to }] }),
        { actorId, y: ids.y, halo, from, to });
      await gm.waitForFunction(() => (window as unknown as Gate).__arrived === true);
    };

    // 3. A refresh queued behind an Item change that alters only a derived
    // maximum: planned at 80 (60 + a booster's +20), the booster is
    // deactivated before its turn. No pool or participant changed, but its
    // inputs did: it's planned again and refills to 60 (and Halo's delay).
    const boosterId = await gm.evaluate(async ({ actorId, booster, y }) => {
      const actor = game.actors.get(actorId)!;
      const [item] = await actor.createEmbeddedDocuments("Item", [booster]);
      await game.dos100.energyShields.settled(actor);
      await actor.update({ [`system.energyShields.sources.${y}.integrity`]: 10 });
      return item!.id;
    }, { actorId, booster, y: ids.y });
    await player.page.waitForFunction(({ actorId, y }) => {
      const stage = (game.actors.get(actorId) as unknown as { derivation?: { energyShields: { primary: { itemId: string; integrity: number; maximum: { value: number } } | null } } }).derivation?.energyShields.primary;
      return stage?.itemId === y && stage.integrity === 10 && stage.maximum.value === 80;
    }, { actorId, y: ids.y });
    await holdBehindEdit(0, 1);
    const queuedRefresh = player.page.evaluate((actorId) => (game.actors.get(actorId)! as unknown as { refreshEnergyShields(): Promise<string> }).refreshEnergyShields(), actorId);
    await gm.waitForFunction(() => ((window as unknown as Gate).__queried ?? 0) >= 1);
    await gm.evaluate(async ({ actorId, boosterId }) => { await game.actors.get(actorId)!.items.get(boosterId)!.update({ "system.active": false }); }, { actorId, boosterId });
    await release();
    expect(await queuedRefresh).toBe("applied");
    for (const page of [gm, player.page]) await expect.poll(() => read(page)).toEqual({ primarySourceId: ids.y, sources: { [ids.y]: state(60), [halo]: state(25) } });

    // 4. A selection queued behind the deletion of its candidate: X, an
    // unselected exclusive source, is deleted before the selection's turn
    // (which needed no pool to change). It's planned again and is a
    // conflict; no nonexistent Item becomes the primary.
    await holdBehindEdit(0, 1);
    const queuedSelection = player.page.evaluate((actorId) => (game.actors.get(actorId)! as unknown as { selectPrimaryEnergyShield(id: string): Promise<string> }).selectPrimaryEnergyShield("shieldX000000001"), actorId);
    await gm.waitForFunction(() => ((window as unknown as Gate).__queried ?? 0) >= 1);
    await gm.evaluate(async ({ actorId, x }) => { await game.actors.get(actorId)!.items.get(x)!.delete(); }, { actorId, x: ids.x });
    await release();
    expect(await queuedSelection).toBe("conflict");
    await gm.evaluate(async (actorId) => { await game.dos100.energyShields.settled(game.actors.get(actorId)!); }, actorId);
    for (const page of [gm, player.page]) await expect.poll(() => read(page)).toEqual({ primarySourceId: ids.y, sources: { [ids.y]: state(60), [halo]: state(25, 1) } });
  } finally {
    await gm.evaluate(() => {
      game.dos100.energyShields.testing.setCommitBarrier(null);
      const queries = (globalThis as unknown as { CONFIG: { queries: Record<string, unknown> } }).CONFIG.queries;
      if (queries["dos100.commitShieldPlan.original"]) {
        queries["dos100.commitShieldPlan"] = queries["dos100.commitShieldPlan.original"];
        delete queries["dos100.commitShieldPlan.original"];
      }
    }).catch(() => {});
    await player.close();
  }
});
