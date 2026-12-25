// Using an Action in a live world (Phase 19.5): what only Foundry can
// show. The plan, the Test math and the card's markup are unit and browser
// tier (execution/*.test.ts, chat-action-card.spec.ts). One setup: a WFR 50
// rifle with Auto (3) and ten loaded rounds, five Action charges spent per
// Test, and a medkit whose INT Test heals and delivers an Effect on use.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";

const RIFLE_ACTION = "fireAuto00000001";
const KIT_ACTION = "treatWounds00001";

type Card = { content: string; rolls: number; flag: { actorUuid: string; itemUuid: string; actionId: string; resolution?: { conditionals?: { label: string; value: number }[]; tests: { tn: number }[]; pending: object[] } } };

async function cards(page: Page, actorId: string): Promise<Card[]> {
  return page.evaluate(
    ({ actorId, systemId }) =>
      game.messages.contents
        .filter((m) => ((m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`))
        .map((m) => ({ content: m.content, rolls: m.rolls.length, flag: (m.flags[systemId] as { actionCard: Card["flag"] }).actionCard })),
    { actorId, systemId: SYSTEM_ID },
  );
}

async function setup(page: Page, lane: number) {
  const { actorId } = await resetFixtures(page, lane);
  return page.evaluate(async ({ actorId, rifleAction, kitAction, systemId }) => {
    // This Actor's cards only: other lanes are reading theirs.
    for (const m of game.messages.contents.filter((m) => ((m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`))) await m.delete();
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, id === "wfr" || id === "int" ? 50 : 40]));
    const body = {
      head: { type: "head", label: "Head", placement: "none", order: 0 },
      torso: { type: "torso", label: "Torso", placement: "none", order: 0 },
      left: { type: "arm", label: "Left Arm", placement: "left", order: 0 },
      right: { type: "arm", label: "Right Arm", placement: "right", order: 0 },
    };
    const uses = (value: number) => ({ per: "day", value, max: value, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: true } });
    // By name: a batch's results needn't come back in the order given.
    const effect = (await actor.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: body } },
      {
        name: "Eagle Eye",
        type: "ability",
        system: {
          changes: {
            conditional: [
              { id: "aim", enabled: true, target: "rangedAttacks", value: "When the shot is lined up", modifier: 10, source: { id: "", name: "" } },
              { id: "hands", enabled: true, target: "intTests", value: "", modifier: -10, source: { id: "", name: "" } },
              { id: "calm", enabled: true, target: "intTests", value: "Stay calm.", modifier: null, source: { id: "", name: "" } },
            ],
          },
        },
      },
      { name: "Stimmed", type: "effect", system: { duration: { kind: "counted", formula: "", value: 1, unit: "round", expiration: null, event: null, remaining: 1 } } },
    ])).find((i) => i.name === "Stimmed");
    await actor.createEmbeddedDocuments("Item", [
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
              [rifleAction]: {
                id: rifleAction, name: "Fire", type: "rangedAttack", activation: { type: "full", cost: null }, uses: uses(5),
                range: { type: "weapon" },
                attack: { held: "default", characteristic: "wfr", bonus: "", critical: { success: 1, failure: 100 }, firingModes: [{ id: "auto", firing: { type: "automatic", rate: "3" }, charge: null }] },
                damage: { dice: { count: "2", die: "d10" }, base: "8", pierce: "6", types: ["piercing"], specialDamageBonus: "" },
              },
            },
          },
        },
      },
      { name: "Box", type: "magazine", system: { carried: true, equipped: false, family: "STANAG", caliber: "9mm", capacity: 10 } },
      { name: "Rounds", type: "ammunition", system: { carried: true, caliber: "9mm", abbreviation: "FMJ", quantity: 10, weight: { actual: { base: 0.01 }, felt: { base: 0.01 } }, price: { base: 1 } } },
      {
        name: "Medkit",
        type: "gear",
        system: {
          actions: {
            items: {
              [kitAction]: {
                id: kitAction, name: "Treat Wounds", type: "healing", activation: { type: "full", cost: null }, uses: { ...uses(3), actionCost: { value: 1, formula: "", perAttack: false } },
                tests: [{ id: "int", basis: { type: "characteristic", characteristic: "int" }, bonus: "", critical: { success: 1, failure: 100 } }, { id: "cha", basis: { type: "characteristic", characteristic: "cha" }, bonus: "", critical: { success: 1, failure: 100 } }],
                damage: { dice: { count: "1", die: "d10" }, base: "2", pierce: "0", types: [], specialDamageBonus: "" },
                deliveries: [{ id: "stim", effect: { uuid: effect!.uuid, name: "Stimmed", img: effect!.img }, recipient: "user", trigger: "use", responseId: null, duration: { choice: "minute", amount: "2", expiration: null, anchor: null } }],
                onFailure: { consume: true, roll: false },
              },
            },
          },
        },
      },
    ]);
    const id = (name: string) => actor.items.getName(name)!.id;
    const api = game.dos100.inventory;
    const plan = api.planners.planRefill(api.view(actor), id("Box"), [{ snapshot: api.snapshot(actor.items.get(id("Rounds"))), quantity: 1 }]);
    if (!plan.ok) throw new Error(JSON.stringify(plan));
    await api.submit(actor, plan.value, "[E2E] setup");
    await actor.items.get(id("Rifle"))!.update({ "system.ammunition.magazineId": id("Box") });
    await game.settings.set("core", "messageMode", "public");
    return { actorId, rifle: id("Rifle"), box: id("Box"), kit: id("Medkit"), effect: effect!.id };
  }, { actorId, rifleAction: RIFLE_ACTION, kitAction: KIT_ACTION, systemId: SYSTEM_ID });
}

// The one entry point every sheet control calls (Dos100Item.useAction).
const use = (page: Page, actorId: string, itemId: string, actionId: string) =>
  page.evaluate(({ actorId, itemId, actionId }) => {
    const item = game.actors.get(actorId)!.items.get(itemId) as unknown as { useAction(id: string): Promise<void> };
    void item.useAction(actionId);
  }, { actorId, itemId, actionId });

const state = (page: Page, ids: { actorId: string; rifle: string; box: string; kit: string }) =>
  page.evaluate(({ actorId, rifle, box, kit, rifleAction, kitAction, systemId }) => {
    const actor = game.actors.get(actorId)!;
    const charges = (itemId: string, action: string) => (actor.items.get(itemId)!.system as unknown as { actions: { items: Record<string, { uses: { value: number } }> } }).actions.items[action]!.uses.value;
    const storage = (actor.items.get(box)!.system as unknown as { storage: { sequence: { quantity: number }[] } }).storage;
    const delivered = actor.items.filter((i) => Boolean(i.getFlag(systemId, "delivered"))).map((i) => ({ active: (i.system as unknown as { active: boolean }).active, duration: (i.system as unknown as { duration: { unit: string; value: number } }).duration }));
    return { rounds: storage.sequence.reduce((s, r) => s + r.quantity, 0), rifleCharges: charges(rifle, rifleAction), kitCharges: charges(kit, kitAction), delivered };
  }, { ...ids, rifleAction: RIFLE_ACTION, kitAction: KIT_ACTION, systemId: SYSTEM_ID });

test("Attacks and Healing are used through one dialog: plan, cancel, roll once, spend what was performed, deliver and post one card", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setup(page, fixtureLane);
  const { actorId } = ids;
  const dialog = page.locator(".dos100-action-use-window");
  const before = await state(page, ids);
  expect(before).toMatchObject({ rounds: 10, rifleCharges: 5, kitCharges: 3, delivered: [] });

  // From the Combat tab's Attack row.
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="combat"]').click();
  const toggle = sheet.locator(`[data-action="toggleCombatExpanded"][data-expand-key="weapon:${ids.rifle}"]`);
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await sheet.locator(`[data-attack="${ids.rifle}.${RIFLE_ACTION}"] [data-action="rollAttack"]`).click();
  await expect(dialog).toHaveCount(1);
  const form = dialog.locator("form[data-action-use='attack']");
  // It opens at a Half Action, one Test, with the three lengths in order.
  const length = form.locator("select[name='length']");
  await expect(length).toHaveValue("half");
  await expect(length.locator("option")).toHaveText(["Half Action", "Full Action", "Custom"]);
  await expect(form.locator("[data-use-row]")).toHaveCount(1);
  // Auto (3) on a Full Action: three Tests, no token, rounds #1–#3.
  await length.selectOption("full");
  await expect(form.locator("[data-use-row]")).toHaveCount(3);
  await expect(form.locator("[data-use-row='0'] td").nth(3)).toContainText("#1");
  await expect(form.locator("[data-use-supply]")).toHaveText("Rounds 10 → 7");
  await expect(form).toContainText("First Half Action");
  await expect(form).toContainText("Second Half Action");
  // WFR 50, −20 for the established Weapon Training this Actor lacks.
  const tn = form.locator("[data-use-row='0'] [data-test-tooltip]");
  await expect(tn).toHaveText("30");
  expect(await tn.getAttribute("data-tooltip-html")).toContain("Weapon Training missing");
  // Back to a Half Action, one Test; Custom 2 is two; a typed distance is manual.
  await form.locator("select[name='length']").selectOption("half");
  await expect(form.locator("[data-use-row]")).toHaveCount(1);
  await form.locator("select[name='length']").selectOption("custom");
  await form.locator("input[name='custom']").fill("2");
  await form.locator("input[name='custom']").press("Tab");
  await expect(form.locator("[data-use-row]")).toHaveCount(2);
  await expect(form).toContainText("Custom Group");
  await form.locator("input[name='distance'][data-row='0']").fill("2");
  await form.locator("input[name='distance'][data-row='0']").press("Tab");
  // Point Blank +20 at 2 m (and Close +5 under an optimal minimum, if any).
  await expect(form.locator("input[name='distance'][data-row='0']")).toHaveAttribute("data-manual", "");
  // Cancel changes nothing and posts nothing.
  await dialog.locator("[data-action='cancelDialog']").click();
  await expect(dialog).toHaveCount(0);
  expect(await state(page, ids)).toEqual(before);
  expect(await cards(page, actorId)).toHaveLength(0);

  // Roll: three Tests fired, three rounds and three charges spent, one
  // card of native Rolls (a d100 and the damage for each Test).
  await use(page, actorId, ids.rifle, RIFLE_ACTION);
  // With a Conditional on ranged Attacks chosen from the keyboard: +10 once
  // on each of the three Tests, named by its source.
  await expect(dialog).toHaveCount(1);
  await form.locator("select[name='length']").selectOption("full");
  const eagle = dialog.getByRole("checkbox", { name: "Eagle Eye" });
  await expect(eagle).not.toBeChecked();
  await eagle.focus();
  await page.keyboard.press("Space");
  await expect(form.locator("[data-use-row] [data-test-tooltip]")).toHaveText(["40", "40", "40"]);
  await expect(eagle).toBeFocused();
  expect(await tn.getAttribute("data-tooltip-html")).toMatch(/Eagle Eye.*\+10/);
  expect(await tn.getAttribute("data-tooltip-html")).not.toContain("lined up");
  await dialog.locator("[data-use-roll]").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await cards(page, actorId)).length).toBe(1);
  const [attack] = await cards(page, actorId);
  expect(attack!.flag.resolution).toMatchObject({ conditionals: [{ label: "Eagle Eye", value: 10 }], tests: [{ tn: 40 }, { tn: 40 }, { tn: 40 }] });
  expect(attack!.content).toContain("Eagle Eye: When the shot is lined up +10");
  expect(attack!.rolls).toBe(6);
  expect(attack!.flag).toMatchObject({ actionId: RIFLE_ACTION });
  expect(attack!.content.match(/data-card-row=/g)).toHaveLength(3);
  expect(attack!.content).toContain("Rounds");
  await expect.poll(async () => (await state(page, ids)).rounds).toBe(7);
  expect((await state(page, ids)).rifleCharges).toBe(2);
  // Only two charges are left: the plan shortens to two Tests and says so.
  await use(page, actorId, ids.rifle, RIFLE_ACTION);
  await dialog.locator("select[name='length']").selectOption("full");
  await expect(dialog.locator("[data-use-row]")).toHaveCount(2);
  // The next use starts with none chosen.
  await expect(eagle).not.toBeChecked();
  await expect(dialog).toContainText("Reduced from 3 to 2 Tests · Action charges.");
  await dialog.locator("[data-action='cancelDialog']").click();

  // Healing: an INT 50 Test rolled 20 succeeds; one shared amount; the
  // charge is spent once; the Effect is delivered on use, active, for the
  // override's two minutes, and reapplying it replaces rather than stacks.
  const fix = (faces: number[]) => page.evaluate((faces) => {
    const holder = window as unknown as { originalUniform?: () => number };
    holder.originalUniform ??= CONFIG.Dice.randomUniform;
    const queue = [...faces];
    CONFIG.Dice.randomUniform = () => {
      const face = queue.shift();
      return face === undefined ? holder.originalUniform!() : 1 - (face - 0.5) / 100;
    };
  }, faces);
  try {
    for (const roll of [20, 95]) {
      await fix([roll]);
      await use(page, actorId, ids.kit, KIT_ACTION);
      const other = dialog.locator("form[data-action-use='other']");
      await expect(other).toHaveCount(1);
      const target = other.locator(".dos100-test-target output");
      await expect(target).toHaveText("50");
      // −10 chosen, then lost to a Charisma Test: back on Intelligence it
      // stays off.
      await expect(other.locator("[data-test-notes] li")).toHaveCount(2);
      await eagle.check();
      await expect(target).toHaveText("40");
      await other.locator("select[name='testId']").selectOption("cha");
      await expect(target).toHaveText("40");
      await expect(eagle).toHaveCount(0);
      await other.locator("select[name='testId']").selectOption("int");
      await expect(target).toHaveText("50");
      await expect(eagle).not.toBeChecked();
      await other.locator("[data-use-roll]").click();
      await expect(dialog).toHaveCount(0);
    }
  } finally {
    await page.evaluate(() => {
      const holder = window as unknown as { originalUniform?: () => number };
      if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
    });
  }
  await expect.poll(async () => (await cards(page, actorId)).length).toBe(3);
  const [, healed, failed] = await cards(page, actorId);
  // Success: the Test and the healing roll. Failure: the Test only (the
  // policy rolls nothing on failure) and the charge is still spent.
  expect(healed!.rolls).toBe(2);
  expect(healed!.content).toContain("Applied");
  expect(failed!.rolls).toBe(1);
  expect(failed!.content).toContain("No Healing");
  const after = await state(page, ids);
  expect(after.kitCharges).toBe(1);
  expect(after.delivered).toEqual([{ active: true, duration: expect.objectContaining({ unit: "minute", value: 2 }) }]);

  // From the Actions control of a Trait's row, with a passive Action beside
  // the one it uses. Its spend is refused, both when reserved and when
  // published (their logged stops provoked here on purpose), and the form
  // closed: reopened, the same roll finishes and spends its charge once,
  // never in conflict with itself. The cost is authored in its formula, as
  // the Action editor writes it.
  const trait = await page.evaluate(async ({ actorId, kit, kitAction }) => {
    const actor = game.actors.get(actorId)!;
    const treat = (actor.items.get(kit)!.toObject().system as unknown as { actions: { items: Record<string, { uses: object }> } }).actions.items[kitAction]!;
    const passive = { id: "aura000000000001", name: "Aura", type: "other", activation: { type: "passive", cost: null } };
    const [item] = await actor.createEmbeddedDocuments("Item", [{ name: "Field Medic", type: "trait", system: { active: true, actions: { items: { [passive.id]: passive, [kitAction]: { ...treat, uses: { ...treat.uses, value: 3, actionCost: { value: 0, formula: "1", perAttack: false } } } } } } }]);
    return item!.id;
  }, { ...ids, kitAction: KIT_ACTION });
  const traitCharges = () => page.evaluate(({ actorId, trait, action }) => (game.actors.get(actorId)!.items.get(trait)!.system as unknown as { actions: { items: Record<string, { uses: { value: number } }> } }).actions.items[action]!.uses.value, { actorId, trait, action: KIT_ACTION });
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="features"]').click();
  await sheet.getByRole("button", { name: "Use Actions: Field Medic" }).click();
  await expect(dialog.locator("[data-use-roll]")).toBeEnabled();
  await page.evaluate((trait) => {
    let refusals = 0;
    const hook = Hooks.on("preUpdateItem", (updated) => {
      if (updated.id !== trait) return;
      if (++refusals === 2) Hooks.off("preUpdateItem", hook);
      return false;
    });
    const holder = window as unknown as { originalError?: typeof console.error };
    holder.originalError = console.error;
    console.error = (...args: unknown[]) => {
      if (!/^100DOS \| (Couldn't keep or reserve|Action use stopped)/.test(String(args[0]))) holder.originalError!(...args);
    };
  }, trait);
  await dialog.locator("[data-use-roll]").click();
  await expect(dialog).toContainText("Unfinished Use");
  await dialog.locator("header [data-action='close']").click();
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => {
    console.error = (window as unknown as { originalError: typeof console.error }).originalError;
  });
  expect([await traitCharges(), (await cards(page, actorId)).length]).toEqual([3, 3]);
  await sheet.getByRole("button", { name: "Use Actions: Field Medic" }).click();
  await expect(dialog).toContainText("Unfinished Use");
  await dialog.locator("[data-use-roll]").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await cards(page, actorId)).length).toBe(4);
  expect(await traitCharges()).toBe(2);
});

test("A use's own Overrides start from the chosen Test, are refused for any round they break and offer only what the Attack takes; a delivery row naming another Effect leaves the first alone", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setup(page, fixtureLane);
  const { actorId } = ids;
  // The rifle tests WFR 50 or, by choice, WFR 50 + 20, and holds one
  // four-dice round before its ordinary two-dice ones.
  const mixed = await page.evaluate(async ({ actorId, rifle, action }) => {
    const actor = game.actors.get(actorId)!;
    const die = { type: "add", value: "2" };
    await actor.createEmbeddedDocuments("Item", [
      { name: "Heavy", type: "ammunition", system: { carried: true, caliber: "9mm", abbreviation: "HV", quantity: 1, attackOverrides: { dice: { count: die } } } },
      { name: "Ball", type: "ammunition", system: { carried: true, caliber: "9mm", abbreviation: "BL", quantity: 9 } },
      { name: "Mixed", type: "magazine", system: { carried: true, equipped: false, family: "STANAG", caliber: "9mm", capacity: 10 } },
    ]);
    const id = (name: string) => actor.items.getName(name)!.id;
    const api = game.dos100.inventory;
    const plan = api.planners.planRefill(api.view(actor), id("Mixed"), [{ snapshot: api.snapshot(actor.items.get(id("Heavy"))), quantity: 1 }, { snapshot: api.snapshot(actor.items.get(id("Ball"))), quantity: 9 }]);
    if (!plan.ok) throw new Error(JSON.stringify(plan));
    await api.submit(actor, plan.value, "[E2E] setup");
    const test = (id: string, bonus: string) => ({ id, basis: { type: "characteristic", characteristic: "wfr" }, bonus, critical: { success: 1, failure: 100 } });
    await actor.items.get(rifle)!.update({ "system.ammunition.magazineId": id("Mixed"), [`system.actions.items.${action}.tests`]: [test("plain", ""), test("aimed", "20")] });
    return id("Mixed");
  }, { actorId, rifle: ids.rifle, action: RIFLE_ACTION });
  const before = await state(page, { ...ids, box: mixed });

  const dialog = page.locator(".dos100-action-use-window");
  const overrides = page.locator(".override-editor-dialog");
  const row = (id: string) => overrides.locator(`[data-override-target="${id}"]`);
  const edit = () => dialog.locator("[data-action='editAttackOverrides']").click();
  const change = async (id: string, operation: string, value: string) => {
    await edit();
    await row(id).locator("select").selectOption(operation);
    await row(id).locator("input").fill(value);
    await overrides.locator("[data-action='saveOverrides']").click();
    await expect(overrides).toHaveCount(0);
  };
  const clear = () => dialog.locator("[data-action='clearUseOverrides']").click();
  const tns = dialog.locator("[data-use-row] [data-test-tooltip]");

  await use(page, actorId, ids.rifle, RIFLE_ACTION);
  await dialog.locator("select[name='length']").selectOption("full");
  // Every target takes -20 for the missing Weapon Training, after it.
  await expect(tns).toHaveText(["30", "30", "30"]);
  await change("toHit", "set", "60");
  await expect(tns).toHaveText(["40", "40", "40"]);
  await dialog.locator("select[name='testId']").selectOption("aimed");
  await expect(tns).toHaveText(["40", "40", "40"]);
  await clear();
  await expect(tns).toHaveText(["50", "50", "50"]);
  // Half of 70, not of 50.
  await change("toHit", "scale", "0.5");
  await expect(tns).toHaveText(["15", "15", "15"]);
  await clear();

  // Four fewer dice: none for the first round, below none for the next.
  await change("dice.count", "add", "-4");
  const refused = dialog.getByText("An Attack Override doesn't work with Ball");
  await expect(refused).toHaveCount(1);
  await expect(dialog.locator("[data-use-roll]")).toBeDisabled();
  // One Test fires the first round alone.
  await dialog.locator("select[name='length']").selectOption("half");
  await expect(refused).toHaveCount(0);
  await expect(dialog.locator("[data-use-roll]")).toBeEnabled();
  await clear();

  // This rifle has no Optimal Range to change; given one, it has, and
  // losing it takes the override back out of what is in force.
  await edit();
  await expect(row("toHit")).toHaveCount(1);
  await expect(row("range.max")).toHaveCount(0);
  await overrides.locator("[data-action='cancelDialog']").click();
  await expect(overrides).toHaveCount(0);
  await dialog.locator("[data-action='cancelDialog']").click();
  await expect(dialog).toHaveCount(0);
  const range = (optimal: { min: string; max: string } | null) => page.evaluate(async ({ actorId, rifle, optimal }) => { await game.actors.get(actorId)!.items.get(rifle)!.update({ "system.range.optimal": optimal }); }, { actorId, rifle: ids.rifle, optimal });
  await range({ min: "5", max: "100" });
  await use(page, actorId, ids.rifle, RIFLE_ACTION);
  await dialog.locator("select[name='length']").selectOption("full");
  await change("range.max", "set", "10");
  await expect(dialog.locator("[data-overrides] .dos100-pills")).toContainText("= 10");
  await dialog.locator("input[name='distance'][data-row='0']").fill("15");
  await dialog.locator("input[name='distance'][data-row='0']").press("Tab");
  // 15 m, filled down, is now Long Range, within twice the maximum: -40.
  await expect(tns).toHaveText(["-10", "-10", "-10"]);
  await dialog.locator("[data-action='cancelDialog']").click();
  await expect(dialog).toHaveCount(0);
  expect(await state(page, { ...ids, box: mixed })).toEqual(before);

  // The kit's one delivery row names Stimmed, then Dulled, then Stimmed
  // again: two Effects, each itself, and the second Stimmed replaces.
  const dulled = await page.evaluate(async ({ actorId }) => {
    const [item] = await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [{ name: "Dulled", type: "effect", system: { statuses: [], duration: { kind: "counted", formula: "", value: 3, unit: "round", expiration: null, event: null, remaining: 3 } } }]);
    return item!.id;
  }, { actorId });
  const give = async (effect: string, amount: string, posted: number) => {
    await page.evaluate(async ({ actorId, kit, action, effect, amount }) => {
      const actor = game.actors.get(actorId)!;
      const item = actor.items.get(effect)!;
      const kitItem = actor.items.get(kit)!;
      const [row] = (kitItem.toObject().system as unknown as { actions: { items: Record<string, { deliveries: { duration: object }[] }> } }).actions.items[action]!.deliveries;
      await kitItem.update({ [`system.actions.items.${action}.deliveries`]: [{ ...row, effect: { uuid: item.uuid, name: item.name, img: item.img }, duration: { ...row!.duration, amount } }] });
    }, { actorId, kit: ids.kit, action: KIT_ACTION, effect, amount });
    await use(page, actorId, ids.kit, KIT_ACTION);
    await dialog.locator("[data-use-roll]").click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await cards(page, actorId)).length).toBe(posted);
    return page.evaluate(({ actorId, systemId }) => {
      const actor = game.actors.get(actorId)!;
      return actor.items.filter((i) => Boolean(i.getFlag(systemId, "delivered"))).map((i) => [i.name, actor.items.get((i.getFlag(systemId, "delivered") as { effectUuid: string }).effectUuid.split(".").at(-1)!)!.name, (i.system as unknown as { duration: { value: number } }).duration.value]).sort();
    }, { actorId, systemId: SYSTEM_ID });
  };
  expect(await give(ids.effect!, "2", 1)).toEqual([["Stimmed", "Stimmed", 2]]);
  expect(await give(dulled!, "5", 2)).toEqual([["Dulled", "Dulled", 5], ["Stimmed", "Stimmed", 2]]);
  expect(await give(ids.effect!, "7", 3)).toEqual([["Dulled", "Dulled", 5], ["Stimmed", "Stimmed", 7]]);

  // A use's own Delivered Effect takes this Action's triggers and
  // responses: no damage to wait for, no Evasion, and Shield Eyes by name.
  const stimmed = await page.evaluate(async ({ actorId, rifle, action, effect }) => {
    const actor = game.actors.get(actorId)!;
    const path = `system.actions.items.${action}`;
    const option = { id: "agi", basis: { type: "characteristic", characteristic: "agi" }, bonus: "", critical: { success: 1, failure: 100 } };
    await actor.items.get(rifle)!.update({ [`${path}.dealsDamage`]: false, [`${path}.evasion`]: { rangedAttack: { disabled: true } }, [`${path}.responses`]: [{ id: "eyes", name: "Shield Eyes", resolution: "resistance", options: [option] }] });
    return actor.items.get(effect)!.uuid;
  }, { actorId, rifle: ids.rifle, action: RIFLE_ACTION, effect: ids.effect! });
  await use(page, actorId, ids.rifle, RIFLE_ACTION);
  await edit();
  await overrides.locator("[data-drop-zone='delivery']").evaluate((zone, uuid) => {
    const data = new DataTransfer();
    data.setData("text/plain", JSON.stringify({ type: "Item", uuid }));
    zone.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  }, stimmed);
  const own = overrides.locator("tr[data-delivery-id]");
  await own.locator("[data-action='editDelivery']").click();
  const delivery = page.locator(".action-authoring-dialog");
  const values = (name: string) => delivery.locator(`select[name='${name}'] option`).evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
  expect(await values("trigger")).toEqual(["use", "success", "failure", "criticalSuccess", "criticalFailure", "hit", "responseSuccess", "responseFailure"]);
  await delivery.locator("select[name='trigger']").selectOption("responseFailure");
  expect(await values("response")).toEqual(["eyes"]);
  await delivery.locator("select[name='response']").selectOption("eyes");
  await delivery.locator("[data-action='saveDelivery']").click();
  await expect(delivery).toHaveCount(0);
  await expect(own).toContainText("Shield Eyes");
  await overrides.locator("[data-action='saveOverrides']").click();
  await expect(overrides).toHaveCount(0);
  await dialog.locator("[data-use-roll]").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await cards(page, actorId)).length).toBe(4);
  expect((await cards(page, actorId)).at(-1)!.flag.resolution!.pending).toMatchObject([{ trigger: "responseFailure", responseId: "eyes", effect: { name: "Stimmed" } }]);
  // And its one Test is all that was rolled: no stored damage.
  expect((await cards(page, actorId)).at(-1)!.rolls).toBe(1);
});
