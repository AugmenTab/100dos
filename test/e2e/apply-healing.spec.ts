// Applying a card's healing in a live world (Phase 19.9): what only Foundry
// can show. The recipient order, arithmetic and form are unit and browser
// tier (recipients.test.ts, apply-healing*.ts). One setup: a tokenless medic
// whose medkit heals 1D10 + 2 on an INT 50 Test and 5 on Self (once untested,
// once on a Test, delivering one Effect on use and one on success to its
// target), and patients
// 15, 5 and 0 Wounds below their maximum, the first with two linked tokens,
// beside two unlinked Grunts at −5, Dead, with 4 Temporary Wounds. This
// suite runs without a canvas, so targets and controlled tokens are supplied where
// Foundry's canvas would report them.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { fixDice, press } from "./support/attack-fixture.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPlayerClient } from "./support/second-client.js";

const TREAT = "treatWounds00002";
const PATCH = "patchSelf0000002";
const STIM = "stimSelf00000002";

type Ids = { actorId: string; kit: string; sceneId: string; vale: string; okoro: string; full: string; max: number; effects: string[] };

async function setup(page: Page, lane: number): Promise<Ids> {
  const { actorId } = await resetFixtures(page, lane);
  return page.evaluate(async ({ actorId, treat, patch, stim, systemId, lane }) => {
    for (const s of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await s.delete();
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, id === "int" ? 50 : 40]));
    const human = { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: { head: { type: "head", label: "Head", placement: "none", order: 0 }, torso: { type: "torso", label: "Torso", placement: "none", order: 0 } } } };
    const uses = { per: "day", value: 5, max: 5, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } };
    const heals = (id: string, name: string, extra: object) => ({ id, name, type: "healing", activation: { type: "full", cost: null }, uses, onFailure: { consume: true, roll: false }, ...extra });
    const medic = game.actors.get(actorId)!;
    const effects = (await Promise.all(["Steadied", "Focused"].map((name) => Item.create({ name: `[E2E] ${name} ${lane}`, type: "effect" } as unknown as Record<string, unknown>)))) as unknown as { id: string; uuid: string; name: string; img: string }[];
    const delivery = (i: number, trigger: string) => ({ id: trigger, effect: { uuid: effects[i]!.uuid, name: effects[i]!.name, img: effects[i]!.img }, recipient: "target", trigger, responseId: null, duration: { choice: "default", amount: "", expiration: null, anchor: null } });
    const int = { id: "int", basis: { type: "characteristic", characteristic: "int" }, bonus: "", critical: { success: 1, failure: 100 } };
    const five = { dice: { count: "0", die: "d10" }, base: "5", pierce: "0", types: [], specialDamageBonus: "" };
    await medic.createEmbeddedDocuments("Item", [
      human,
      {
        name: "Medkit",
        type: "gear",
        system: {
          actions: {
            items: {
              [treat]: heals(treat, "Treat Wounds", { tests: [int], damage: { dice: { count: "1", die: "d10" }, base: "2", pierce: "0", types: [], specialDamageBonus: "" } }),
              [patch]: heals(patch, "Patch Self", { target: "Self", tests: [], damage: five }),
              [stim]: heals(stim, "Stim", { target: "Self", tests: [int], damage: five, deliveries: [delivery(0, "use"), delivery(1, "success")] }),
            },
          },
        },
      },
    ]);
    const patient = async (name: string, linked = true) => (await Actor.create({ name, type: "pc", flags: { [systemId]: { e2eFixture: "bystander", e2eLane: lane } }, prototypeToken: { actorLink: linked }, system: { wounds: { value: 1, temp: 4, upgrades: 0 } }, items: [human] } as unknown as Record<string, unknown>))!;
    const [vale, okoro, full, grunt] = [await patient("Vale"), await patient("Okoro"), await patient("Full"), await patient("Grunt", false)];
    const max = (vale.system as unknown as { wounds: { max: number } }).wounds.max;
    await vale.update({ "system.wounds.value": max - 15 });
    await okoro.update({ "system.wounds.value": max - 5 });
    await full.update({ "system.wounds.value": max });
    await medic.update({ "system.wounds.value": max - 3 });
    await grunt.update({ "system.wounds.value": -5 });
    const scene = (await Scene.create({ name: "[E2E] Apply Healing", width: 2000, height: 2000, padding: 0, flags: { [systemId]: { e2eLane: lane } } }))!;
    await scene.createEmbeddedDocuments("Token", [
      ...[vale, okoro, full].map((a, i) => ({ name: a.name, actorId: a.id, actorLink: true, x: 100 * i, y: 0 })),
      { name: "Vale Again", actorId: vale.id, actorLink: true, x: 0, y: 100 },
      { name: "Grunt A", actorId: grunt.id, actorLink: false, x: 100, y: 100 },
      { name: "Grunt B", actorId: grunt.id, actorLink: false, x: 200, y: 100 },
    ]);
    for (const name of ["Grunt A", "Grunt B"]) await (scene.tokens.getName(name) as unknown as { actor: { toggleStatusEffect(id: string, options: object): Promise<unknown> } }).actor.toggleStatusEffect("dead", { active: true });
    await game.settings.set("core", "messageMode", "public");
    await ui.sidebar.changeTab("chat", "primary");
    return { actorId, kit: medic.items.getName("Medkit")!.id, sceneId: scene.id, vale: vale.id, okoro: okoro.id, full: full.id, max, effects: effects.map((e) => e.id) };
  }, { actorId, treat: TREAT, patch: PATCH, stim: STIM, systemId: SYSTEM_ID, lane });
}

// The tokens this client's canvas would report as controlled.
const control = (page: Page, sceneId: string, names: string[]) =>
  page.evaluate(({ sceneId, names }) => {
    const tokens = game.scenes.get(sceneId)!.tokens;
    const controlled = names.map((name) => tokens.getName(name) as unknown as { actor: unknown }).map((document) => ({ document, actor: document.actor }));
    Object.defineProperty((globalThis as unknown as { canvas: object }).canvas, "tokens", { configurable: true, value: { controlled } });
  }, { sceneId, names });

// The tokens this client targets.
const aimAt = (page: Page, sceneId: string, names: string[]) =>
  page.evaluate(({ sceneId, names }) => {
    const user = game.user as unknown as { targets: unknown };
    (window as unknown as { originalTargets?: unknown }).originalTargets ??= user.targets;
    user.targets = new Set(names.map((name) => game.scenes.get(sceneId)!.tokens.getName(name) as unknown as { actor: unknown }).map((document) => ({ document, actor: document.actor })));
  }, { sceneId, names });

const wounds = (page: Page, ids: Ids) =>
  page.evaluate(({ vale, okoro, full, actorId, sceneId }) => {
    const value = (a: unknown) => (a as { toObject(): { system: { wounds: { value: number } } } }).toObject().system.wounds.value;
    const grunts = ["Grunt A", "Grunt B"].map((n) => (game.scenes.get(sceneId)!.tokens.getName(n) as unknown as { actor: { statuses: Set<string>; toObject(): { system: { wounds: { value: number; temp: number } } } } }).actor);
    return { vale: value(game.actors.get(vale)), okoro: value(game.actors.get(okoro)), full: value(game.actors.get(full)), medic: value(game.actors.get(actorId)), grunts: grunts.map((g) => [g.toObject().system.wounds.value, g.toObject().system.wounds.temp, g.statuses.has("dead")]) };
  }, ids);

// Uses an Action of the medkit and returns its card's message id.
async function useKit(page: Page, ids: Ids, action: string, dice: [number, number][], recipients?: string): Promise<string> {
  const posted = () => page.evaluate(({ actorId, systemId }) => game.messages.contents.filter((m) => {
    const card = (m.flags[systemId] as { actionCard?: { actorUuid: string; withheld?: true } } | undefined)?.actionCard;
    return card?.actorUuid === `Actor.${actorId}` && !card.withheld;
  }).map((m) => m.id!), { actorId: ids.actorId, systemId: SYSTEM_ID });
  const before = await posted();
  await fixDice(page, dice);
  await page.evaluate(({ actorId, kit, action }) => void (game.actors.get(actorId)!.items.get(kit) as unknown as { useAction(id: string): Promise<void> }).useAction(action), { ...ids, action });
  if (recipients) await expect(page.locator(".dos100-action-use-window [data-use-recipients]")).toHaveText(recipients);
  await page.locator(".dos100-action-use-window [data-use-roll]").click();
  await expect(page.locator(".dos100-action-use-window")).toHaveCount(0);
  await expect.poll(async () => (await posted()).length).toBe(before.length + 1);
  return (await posted()).find((id) => !before.includes(id))!;
}

const charges = (page: Page, ids: Ids) => page.evaluate(({ actorId, kit, treat }) => (game.actors.get(actorId)!.items.get(kit)!.system as unknown as { actions: { items: Record<string, { uses: { value: number } }> } }).actions.items[treat]!.uses.value, { ...ids, treat: TREAT });

test("one healing roll is applied to whoever the click resolves to, once, never from stale figures, and never changes its card", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setup(page, fixtureLane);
  const { max } = ids;
  const player = await openPlayerClient(browser, fixtureLane);
  const form = page.locator(".dos100-apply-healing-window");
  const applyOn = (client: Page, id: string) => client.locator(`#chat [data-message-id="${id}"] [data-apply-healing]`);
  const warning = (client: Page, text: string) => client.locator("#notifications .notification.warning", { hasText: text });
  try {
    // Rolled once: one control, directly above the Details. A failure whose
    // policy rolls nothing has none.
    const card = await useKit(page, ids, TREAT, [[100, 20], [10, 10]]);
    const failed = await useKit(page, ids, TREAT, [[100, 95]]);
    const spent = await charges(page, ids);
    expect(spent).toBe(3);
    const content = await page.evaluate((id) => JSON.stringify(game.messages.get(id)!.toObject()), card);
    await expect(applyOn(page, card)).toHaveCount(1);
    await expect(page.locator(`#chat [data-message-id="${card}"] .dos100-action-card-controls + .dos100-action-card-details`)).toHaveCount(1);
    await expect(applyOn(page, failed)).toHaveCount(0);

    // Nobody controlled and no assigned Character: a warning, no form.
    const start = await wounds(page, ids);
    expect(start).toEqual({ vale: max - 15, okoro: max - 5, full: max, medic: max - 3, grunts: [[-5, 4, true], [-5, 4, true]] });
    await control(page, ids.sceneId, []);
    await press(page, applyOn(page, card));
    await expect(warning(page, "Select a token to apply healing.")).toHaveCount(1);
    await expect(form).toHaveCount(0);

    // The controlled tokens, a linked Actor once; edited, Reset, canceled.
    await control(page, ids.sceneId, ["Vale", "Vale Again", "Okoro", "Full"]);
    await press(page, applyOn(page, card));
    const change = form.locator("[data-healing-recipient] span");
    const projected = [`${max - 15} → ${max - 3} / ${max}`, `${max - 5} → ${max} / ${max}`, `${max} → ${max} / ${max}`];
    await expect(change).toHaveText(projected);
    const amount = form.getByLabel("Healing Amount");
    await amount.press("ControlOrMeta+a");
    await amount.pressSequentially("10");
    await expect(amount).toHaveValue("10");
    await expect(change.first()).toHaveText(`${max - 15} → ${max - 5} / ${max}`);
    await form.locator("[data-healing-reset]").click();
    await expect(change).toHaveText(projected);
    await form.locator("[data-action='cancelDialog']").click();
    await expect(form).toHaveCount(0);
    expect(await wounds(page, ids)).toEqual(start);

    // Changed behind the form's back (its refresh held off): nothing is
    // written, and the refreshed review needs a new, deliberate click. A
    // later selection doesn't redirect it; a doubled click writes once.
    await press(page, applyOn(page, card));
    await expect(change).toHaveText(projected);
    await control(page, ids.sceneId, ["Grunt A"]);
    await page.evaluate(async ({ vale, max }) => {
      const app = [...foundry.applications.instances.values()].find((a) => a.element?.classList.contains("dos100-apply-healing-window")) as unknown as { render?: unknown };
      app.render = () => Promise.resolve(app);
      await game.actors.get(vale)!.update({ "system.wounds.value": max - 20 });
      delete app.render;
    }, ids);
    await form.locator("[data-healing-apply]").click();
    await expect(warning(page, "nothing was written")).toHaveCount(1);
    await expect(change.first()).toHaveText(`${max - 20} → ${max - 8} / ${max}`);
    expect(await wounds(page, ids)).toEqual({ ...start, vale: max - 20 });
    await form.locator("[data-healing-apply]").dblclick();
    await expect(form).toHaveCount(0);
    await expect.poll(() => wounds(page, ids)).toEqual({ ...start, vale: max - 8, okoro: max });

    // Shift + Click: the original roll at once, on each unlinked Grunt's
    // own Actor. −5 becomes 7; Dead and Temporary Wounds stay.
    await control(page, ids.sceneId, ["Grunt A", "Grunt B"]);
    await applyOn(page, card).dispatchEvent("click", { shiftKey: true, detail: 1 });
    await expect.poll(async () => (await wounds(page, ids)).grunts).toEqual([[7, 4, true], [7, 4, true]]);
    await expect(form).toHaveCount(0);

    // Explicit Self: the medic, without a token, whoever is controlled;
    // offered to nobody who doesn't own them.
    const self = await useKit(page, ids, PATCH, []);
    await expect(player.page.locator(`#chat [data-message-id="${self}"] [data-action-card]`)).toHaveCount(1);
    await expect(applyOn(player.page, self)).toHaveCount(0);
    await press(page, applyOn(page, self));
    await expect(change).toHaveText([`${max - 3} → ${max} / ${max}`]);
    await form.locator("[data-healing-apply]").click();
    await expect.poll(async () => (await wounds(page, ids)).medic).toBe(max);

    // Its target-bound Effects, on use and on its Test, reach the medic
    // too, the same with another owned token targeted as with none.
    const effectsOn = (actorId: string) => page.evaluate((id) => game.actors.get(id)!.items.filter((i) => i.type === "effect").map((i) => i.name!.replace(/^\[E2E\] | \d+$/g, "")).sort(), actorId);
    for (const targeted of [["Vale"], []]) {
      await page.evaluate(async ({ actorId, max }) => {
        const medic = game.actors.get(actorId)!;
        await medic.deleteEmbeddedDocuments("Item", medic.items.filter((i) => i.type === "effect").map((i) => i.id));
        await medic.update({ "system.wounds.value": max - 5 });
      }, ids);
      await aimAt(page, ids.sceneId, targeted);
      await control(page, ids.sceneId, targeted);
      const before = await wounds(page, ids);
      const stim = await useKit(page, ids, STIM, [[100, 20]], "[E2E] PC");
      await expect.poll(() => effectsOn(ids.actorId)).toEqual(["Focused", "Steadied"]);
      expect(await effectsOn(ids.vale)).toEqual([]);
      expect(await page.evaluate((id) => JSON.stringify(game.messages.get(id)!.toObject()), stim)).not.toContain("Vale");
      await expect(page.locator(`#chat [data-message-id="${stim}"] [data-card-recipient]`)).toHaveCount(0);
      await press(page, applyOn(page, stim));
      await expect(form.locator("[data-healing-recipient]")).toHaveCount(1);
      await expect(change).toHaveText([`${max - 5} → ${max} / ${max}`]);
      await form.locator("[data-healing-apply]").click();
      await expect.poll(() => wounds(page, ids)).toEqual({ ...before, medic: max });
    }

    // Only a hidden token targeted: the public card names nobody and claims
    // nothing about it, and its shared healing still applies.
    await page.evaluate(async (sceneId) => {
      await game.scenes.get(sceneId)!.tokens.getName("Grunt B")!.update({ hidden: true });
    }, ids.sceneId);
    await aimAt(page, ids.sceneId, ["Grunt B"]);
    const veiled = await useKit(page, ids, TREAT, [[100, 20], [10, 10]], "Grunt B");
    await expect(applyOn(page, veiled)).toHaveCount(1);
    await expect(page.locator(`#chat [data-message-id="${veiled}"] [data-card-recipient]`)).toHaveCount(0);

    // A Player, after the medkit is deleted and their client reloaded: a
    // controlled token they don't own is refused, never replaced by their
    // Character, whose Wounds the same card then restores.
    await page.evaluate(async ({ vale, userId, actorId, kit }) => {
      await game.actors.get(vale)!.update({ [`ownership.${userId}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
      await game.users.get(userId)!.update({ character: vale });
      await game.actors.get(actorId)!.items.get(kit)!.delete();
    }, { ...ids, userId: player.userId });
    await player.reload();
    await player.page.evaluate(() => ui.sidebar.changeTab("chat", "primary"));
    const playerForm = player.page.locator(".dos100-apply-healing-window");
    await control(player.page, ids.sceneId, ["Okoro"]);
    await press(player.page, applyOn(player.page, card));
    await expect(warning(player.page, "None of the selected tokens")).toHaveCount(1);
    await expect(playerForm).toHaveCount(0);
    await control(player.page, ids.sceneId, []);
    await press(player.page, applyOn(player.page, card));
    await expect(playerForm.locator("[data-healing-recipient] span")).toHaveText([`${max - 8} → ${max} / ${max}`]);

    // Ownership lost while the form is open: whatever the form still
    // shows, submitting it writes nothing.
    await page.evaluate(async ({ vale, userId }) => {
      await game.actors.get(vale)!.update({ [`ownership.${userId}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER });
    }, { ...ids, userId: player.userId });
    await expect.poll(() => player.page.evaluate((id) => game.actors.get(id)!.isOwner, ids.vale)).toBe(false);
    await player.page.evaluate(() => ui.notifications?.clear());
    await playerForm.locator("form").evaluate((el) => (el as HTMLFormElement).requestSubmit());
    await expect(player.page.locator("#notifications .notification.warning")).toHaveCount(1);
    expect((await wounds(page, ids)).vale).toBe(max - 8);

    // Owned again, it applies.
    await page.evaluate(async ({ vale, userId }) => {
      await game.actors.get(vale)!.update({ [`ownership.${userId}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
    }, { ...ids, userId: player.userId });
    await player.reload();
    await player.page.evaluate(() => ui.sidebar.changeTab("chat", "primary"));
    await press(player.page, applyOn(player.page, card));
    await playerForm.locator("[data-healing-apply]").click();
    await expect.poll(async () => (await wounds(page, ids)).vale).toBe(max);

    // Every application left the card exactly as it was posted.
    expect(await page.evaluate((id) => JSON.stringify(game.messages.get(id)!.toObject()), card)).toBe(content);
  } finally {
    await page.evaluate(async ({ sceneId, userId, effects }) => {
      const holder = window as unknown as { originalUniform?: () => number; originalTargets?: unknown };
      if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
      if (holder.originalTargets) (game.user as unknown as { targets: unknown }).targets = holder.originalTargets;
      delete holder.originalTargets;
      delete (globalThis as unknown as { canvas: { tokens?: unknown } }).canvas.tokens;
      await game.users.get(userId)!.update({ character: null });
      await game.scenes.get(sceneId)?.delete();
      for (const id of effects) await game.items.get(id)?.delete();
    }, { sceneId: ids.sceneId, userId: player.userId, effects: ids.effects });
    await player.close();
  }
});
