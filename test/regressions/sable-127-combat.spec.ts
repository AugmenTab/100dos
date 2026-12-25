// Regression: Sable-127 in combat against independent copies of herself,
// with the equipment the owner authored (fixtures/sable-127/combat-items.json).
// What each case expects is worked out here from the authored figures, the
// fixed dice and the rules, never read back from the system. The canvas is
// off, as in every live spec; what only a board shows is captured and
// checked by hand (docs/regression-sable-127.md, "Combat").
//
// Sable: WFR 65, WFM 53 (+5 +5 on melee Attacks: 63), AGI 74, Evasion +10
// (Evade 84, Parry 63), STR modifier 9 and Mythic STR 7 (Full Strength 16),
// Shield 125, Wounds 102, DR 37 (legs) to 39 (torso) with Mythic TOU 5.
// She has no hit-location ranges, so a direct hit's location is chosen.
import { type Page } from "@playwright/test";
import { expect, test } from "../e2e/support/diagnostics.js";
import { fixDice, messages, press } from "../e2e/support/attack-fixture.js";
import { openPcSheet } from "../e2e/support/pc-sheet.js";
import { waitForGameReady } from "../e2e/support/foundry-session.js";
import { SYSTEM_ID } from "../e2e/support/constants.js";
import { COMBAT, type Card, type Combat, IDS, SHOOTER, cards, chooseLocations, condition, control, damageForm, dialogOf, openAction, responseForm, roll, rounds, select, setupCombat, target, teardownCombat } from "./support/sable-combat.js";

const B = "Sable-127 B";
const C = "Sable-127 C";
const D = "Sable-127 D";

// The world Items keep their ids and each case activates its own Scene: one
// after the other, though none needs the one before.
test.describe.configure({ mode: "default" });
test.afterEach(async ({ foundryPage: page, fixtureLane }) => teardownCombat(page, fixtureLane));

const tns = (page: Page) => dialogOf(page).locator("[data-use-row] [data-test-tooltip]").allTextContents().then((all) => all.map(Number));
const hitsOf = (card: Card) => card.flag.resolution.tests.flatMap((t) => t.hits.map((h) => [h.round.name?.replace("7.62x51mm ", "") ?? null, h.damage?.dice.length, h.damage?.total, h.damage?.pierce]));
// Every Attack form that has an Attack Count opens at a Half Action.
const half = (page: Page) => expect(dialogOf(page).locator("select[name='length']")).toHaveValue("half");

async function apply(page: Page): Promise<void> {
  await damageForm(page).locator("[data-damage-apply]").click();
  await expect(damageForm(page)).toHaveCount(0);
}

// Responds from a card's control and returns the response card.
async function respond(page: Page, card: Card, combat: Combat, name: string, method: string, dice: [number, number][], prepare?: () => Promise<void>): Promise<{ id: string; flag: { rows: { test: number; outcome: string; lands: boolean; attempt: { tn: number } | null }[] } }> {
  type Response = { responseCard?: { source: { messageId: string }; rows: { test: number; outcome: string; lands: boolean; attempt: { tn: number } | null }[] } };
  const all = async () => (await messages(page)).flatMap((m) => {
    const flag = (m.flags[SYSTEM_ID] as Response | undefined)?.responseCard;
    return flag?.source.messageId === card.id ? [{ id: m.id, flag }] : [];
  });
  const before = (await all()).length;
  await control(page, card, combat, name, `button[data-respond='${method}']`);
  await expect(responseForm(page)).toHaveCount(1);
  await prepare?.();
  await fixDice(page, dice);
  await press(page, responseForm(page).locator("[data-response-roll]"));
  await expect(responseForm(page)).toHaveCount(0);
  await expect.poll(async () => (await all()).length).toBe(before + 1);
  return (await all()).at(-1)!;
}

const responseApply = (page: Page, id: string) => press(page, page.locator(`#chat [data-message-id="${id}"] [data-response-actions] button[data-apply-damage]`));

test("Baseline: the owner's equipment weighs, costs and prepares as worked out by hand, twice over, and survives a reload", async ({ foundryPage: page, fixtureLane }) => {
  const combat = await setupCombat(page, fixtureLane, { [SHOOTER]: [10, 10], [B]: [12, 10] }, {}, true);
  const read = (name: string) => page.evaluate((id) => {
    const actor = game.actors.get(id)!;
    const s = actor.system as unknown as {
      encumbrance: { carried: number; felt: number; state: string; thresholds: { base: Record<"carry" | "lift" | "push", { value: number }> } }; finances: { carried: number };
      characteristics: Record<string, { value: number }>; mythicCharacteristics: Record<string, { value: number }>;
      energyShields: { primary: { integrity: number } }; wounds: { value: number; max: number }; dr: Record<string, { value: number }>;
    };
    const loaded = (item: string) => (actor.items.get(item)!.system as unknown as { storage: { sequence: { quantity: number }[] } }).storage.sequence.reduce((sum, run) => sum + run.quantity, 0);
    return {
      items: actor.items.filter(() => true).length,
      carried: s.encumbrance.carried, felt: s.encumbrance.felt, state: s.encumbrance.state, capacity: (["carry", "lift", "push"] as const).map((k) => s.encumbrance.thresholds.base[k].value), value: s.finances.carried,
      characteristics: ["str", "tou", "agi", "wfr", "wfm"].map((c) => s.characteristics[c]!.value),
      mythic: ["str", "tou", "agi"].map((c) => s.mythicCharacteristics[c]!.value),
      shield: s.energyShields.primary.integrity, wounds: [s.wounds.value, s.wounds.max],
      dr: ["head", "torso", "leftArm", "rightArm", "leftLeg", "rightLeg"].map((l) => s.dr[l]!.value),
      loaded: ["CS4aIhLbcGE0FbNv", "17tdzuaffVWMI8Zn", "qoZ4FHKG6Bg9NIWX", "eAdoHPT5eVoYoVIA"].map(loaded),
      pinned: actor.items.filter((i) => !!(i.system.actions as { pinned?: boolean } | undefined)?.pinned).map((i) => i.name).sort(),
    };
  }, combat.actors[name]!);
  const expected = {
    items: 35,
    // Armor 220 + four Magazines at 0.25 + 24 + 30 + 40 rounds at 0.025 +
    // the knife's 0.4; worn, the armor isn't felt.
    carried: 223.75, felt: 3.75, state: "normal",
    // Carry, Lift and Push.
    capacity: [211, 633, 1055],
    // Four at 7.5, 94 rounds at 0.1, the knife 15.
    value: 54.4,
    characteristics: [90, 61, 74, 65, 53], mythic: [7, 5, 5],
    shield: 125, wounds: [102, 102], dr: [38, 39, 39, 39, 37, 37],
    loaded: [24, 30, 0, 0],
    pinned: ["M1 Combat Knife", "Support Points"],
  };
  for (const name of [SHOOTER, B]) expect(await read(name)).toEqual(expected);

  const sheet = page.locator(`#${await openPcSheet(page, combat.actors[SHOOTER]!)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="settings"]').click();
  await sheet.locator('[data-action="validateActor"]').click();
  const validation = page.locator("[data-actor-validation]");
  await expect(validation.locator("[data-validation-success]")).toBeVisible();
  await validation.locator('[data-action="cancelDialog"]').click();
  // Combat: the rifle and grenade ranged, the hybrid knife melee, once.
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="combat"]').click();
  const group = (id: string) => sheet.locator(`[data-weapon-group="${id}"] tr[data-weapon]`);
  await expect(group("ranged")).toHaveCount(2);
  await expect(group("melee")).toHaveCount(1);
  await expect(group("melee")).toContainText("Toothpick");
  await sheet.locator("header [data-action='close']").click();

  await page.reload();
  await waitForGameReady(page);
  await page.evaluate(() => game.dos100.inventory.testing.setExecutorUser(game.user!.id));
  for (const name of [SHOOTER, B]) expect(await read(name)).toEqual(expected);
});

test("Rattlesnake: APHE and the AP/Tracer pattern fire as loaded, and Traced helps only ranged Attacks against its bearer", async ({ foundryPage: page, fixtureLane }) => {
  const combat = await setupCombat(page, fixtureLane, { [SHOOTER]: [10, 10], [B]: [60, 10], [C]: [60, 20] }, { [IDS.rattlesnake]: { "system.ammunition.magazineId": IDS.magC } });
  await target(page, combat, [B]);

  // APHE: 3D10 + 6 / P11 becomes 4D10 + 6 / P8, and nothing has a Blast.
  expect(await rounds(page, combat, IDS.magC)).toEqual(Array(30).fill("APHE"));
  // Authored prices: ordinary 0.1, AP 0.3, APHE 0.7, Tracer 0.5.
  expect([...COMBAT.actor, ...COMBAT.world].filter((i) => i["type"] === "ammunition").map((i) => (i.system as { price: { base: number } }).price.base)).toEqual([0.1, 0.3, 0.7, 0.5]);
  await openAction(page, combat, IDS.rattlesnake, IDS.fire);
  await half(page);
  // WFR 65, Semi-Automatic +10. Her Fire Action is authored with no range,
  // so the rifle's 35–325 m gives no band at any distance.
  expect(await tns(page)).toEqual([75, 75, 75]);
  await expect(dialogOf(page)).toContainText("Damage · 4D10 + 6 · Pierce 8");
  await expect(dialogOf(page).locator("[data-use-area]")).toHaveCount(0);
  const aphe = await roll(page, combat, [[100, 76], [10, 1], [10, 2], [10, 3], [10, 4], [100, 76], [10, 1], [10, 2], [10, 3], [10, 4], [100, 76], [10, 1], [10, 2], [10, 3], [10, 4]]);
  expect(hitsOf(aphe)).toEqual(Array(3).fill(["APHE", 4, 16, 8]));
  expect(aphe.flag.resolution.tests.map((t) => t.hit)).toEqual([false, false, false]);
  expect(await rounds(page, combat, IDS.magC)).toHaveLength(27);

  // Magazine D: AP ×4 then a Tracer. Two three-shot uses: 30 → 27 → 24.
  await page.evaluate(async ({ actor, weapon, magazine }) => { await game.actors.get(actor)!.items.get(weapon)!.update({ "system.ammunition.magazineId": magazine }); }, { actor: combat.actors[SHOOTER]!, weapon: IDS.rattlesnake, magazine: IDS.magD });
  const pattern = ["Armor-Piercing", "Armor-Piercing", "Armor-Piercing", "Armor-Piercing", "Tracer"];
  expect(await rounds(page, combat, IDS.magD)).toEqual(Array(6).fill(pattern).flat());
  await openAction(page, combat, IDS.rattlesnake, IDS.fire);
  await half(page);
  await expect(dialogOf(page).locator("[data-use-supply]")).toHaveText("Rounds 30 → 27");
  // AP: 11 + 4.
  const first = await roll(page, combat, [[100, 76], [10, 5], [10, 5], [10, 5], [100, 76], [10, 5], [10, 5], [10, 5], [100, 76], [10, 5], [10, 5], [10, 5]]);
  expect(hitsOf(first)).toEqual(Array(3).fill(["Armor-Piercing", 3, 21, 15]));
  await openAction(page, combat, IDS.rattlesnake, IDS.fire);
  await half(page);
  await expect(dialogOf(page).locator("[data-use-supply]")).toHaveText("Rounds 27 → 24");
  await expect(dialogOf(page).locator("[data-use-row] td:nth-child(4)")).toHaveText([/Armor-Piercing/, /Tracer/, /Armor-Piercing/]);
  // All hit for 10 + 6.
  const second = await roll(page, combat, Array(3).fill([[100, 50], [10, 2], [10, 3], [10, 5]]).flat() as [number, number][]);
  expect(hitsOf(second)).toEqual([["Armor-Piercing", 3, 16, 15], ["Tracer", 3, 16, 11], ["Armor-Piercing", 3, 16, 15]]);
  expect(await rounds(page, combat, IDS.magD)).toEqual([...pattern.slice(1), ...Array(4).fill(pattern).flat()].slice(-24));
  // Each hit says what it was.
  const shown = page.locator(`#chat [data-message-id="${second.id}"] [data-card-resolved]`);
  await expect(shown).toHaveText(["7.62x51mm Armor-Piercing · Universal · Pierce 15", "7.62x51mm Tracer · Universal · Pierce 11", "7.62x51mm Armor-Piercing · Universal · Pierce 15"]);

  // Applied: 48 of her Shield, and the one Tracer hit delivers Traced,
  // Temporary, to her alone.
  await control(page, second, combat, B, "button[data-apply-damage]");
  await chooseLocations(page, "Torso");
  await apply(page);
  await expect.poll(() => condition(page, combat, B)).toMatchObject({ wounds: 102, shield: 77, effects: [{ name: "Traced", active: true, owner: "delivered" }] });
  expect((await condition(page, combat, SHOOTER)).effects).toEqual([]);

  // Her bearing it: the next ranged Attack at her gains 5, one at C none,
  // and a melee Attack at her none.
  await target(page, combat, [B, C]);
  await openAction(page, combat, IDS.rattlesnake, IDS.fire);
  await half(page);
  const row = (i: number) => dialogOf(page).locator(`[data-use-row='${i}']`);
  await row(0).locator("select[name='target']").selectOption({ label: B });
  await row(1).locator("select[name='target']").selectOption({ label: B });
  await row(2).locator("select[name='target']").selectOption({ label: C });
  // The switch to C is −10.
  expect(await tns(page)).toEqual([80, 80, 65]);
  expect(await row(0).locator("[data-test-tooltip]").getAttribute("data-tooltip-html")).toMatch(/Traced.*\+5/);
  await dialogOf(page).locator("[data-action='cancelDialog']").click();
  await target(page, combat, [B]);
  await openAction(page, combat, IDS.knife, IDS.knifeAttack);
  expect(new Set(await tns(page))).toEqual(new Set([63]));
  await dialogOf(page).locator("[data-action='cancelDialog']").click();

  // A second Tracer hit replaces it: still one, still +5.
  await openAction(page, combat, IDS.rattlesnake, IDS.fire);
  await dialogOf(page).locator("select[name='length']").selectOption("custom");
  await dialogOf(page).locator("input[name='custom']").fill("5");
  await dialogOf(page).locator("input[name='custom']").press("Tab");
  await expect(dialogOf(page).locator("[data-use-row]")).toHaveCount(5);
  const again = await roll(page, combat, Array(5).fill([[100, 50], [10, 1], [10, 1], [10, 1]]).flat() as [number, number][]);
  await control(page, again, combat, B, "button[data-apply-damage]");
  await chooseLocations(page, "Torso");
  await apply(page);
  // 5 × 9 more from the Shield.
  await expect.poll(() => condition(page, combat, B)).toMatchObject({ shield: 32, effects: [{ name: "Traced", active: true }] });
  await openAction(page, combat, IDS.rattlesnake, IDS.fire);
  await half(page);
  expect(await tns(page)).toEqual([80, 80, 80]);
  await dialogOf(page).locator("[data-action='cancelDialog']").click();

  // Ended from her Medical-side control, it is gone, not switched off.
  const sheet = page.locator(`#${await openPcSheet(page, combat.actors[B]!)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="effects"]').click();
  await expect(sheet.locator("[data-tab='effects']").getByText("Traced").first()).toBeVisible();
  await page.evaluate(async (id) => { await game.actors.get(id)!.items.find((i) => i.name === "Traced")!.update({ "system.active": false }); }, combat.actors[B]!);
  await expect.poll(async () => (await condition(page, combat, B)).effects).toEqual([]);
  await sheet.locator("header [data-action='close']").click();
});

// The owner's other order for Magazine D, one Tracer then four AP; the case
// above keeps four AP then one Tracer.
test("Rattlesnake: a Tracer/AP pattern feeds Tracer first, and every form names the round it applies", async ({ foundryPage: page, fixtureLane }) => {
  const combat = await setupCombat(page, fixtureLane, { [SHOOTER]: [10, 10], [B]: [60, 10] }, { [IDS.rattlesnake]: { "system.ammunition.magazineId": IDS.magD } }, false, [[IDS.tracer, 1], [IDS.ap, 4]]);
  await target(page, combat, [B]);
  const [T, AP] = ["Tracer", "Armor-Piercing"];
  const loaded = Array(6).fill([T, AP, AP, AP, AP]).flat() as string[];
  expect(await rounds(page, combat, IDS.magD)).toEqual(loaded);
  // All hit for 10 + 6 = 16.
  const fire = async (supply: string) => {
    await openAction(page, combat, IDS.rattlesnake, IDS.fire);
    await half(page);
    await expect(dialogOf(page).locator("[data-use-supply]")).toHaveText(supply);
    await expect(dialogOf(page)).toContainText("First Half Action");
    await expect(dialogOf(page)).not.toContainText("Custom Group");
    return roll(page, combat, Array(3).fill([[100, 50], [10, 2], [10, 3], [10, 5]]).flat() as [number, number][]);
  };
  const first = await fire("Rounds 30 → 27");
  expect(hitsOf(first)).toEqual([[T, 3, 16, 11], [AP, 3, 16, 15], [AP, 3, 16, 15]]);
  const second = await fire("Rounds 27 → 24");
  expect(hitsOf(second)).toEqual([[AP, 3, 16, 15], [AP, 3, 16, 15], [T, 3, 16, 11]]);
  expect(await rounds(page, combat, IDS.magD)).toEqual(loaded.slice(6));

  // Apply Damage and the response form show each round's own abbreviation.
  for (const [card, labels] of [[first, ["T", "AP", "AP"]], [second, ["AP", "AP", "T"]]] as const) {
    await control(page, card, combat, B, "button[data-apply-damage]");
    const round = damageForm(page).locator("tr[data-damage-row] span[data-tooltip^='7.62x51mm']");
    await expect(round).toHaveText([...labels]);
    await expect(round.nth(labels.indexOf("T"))).toHaveAttribute("aria-label", "7.62x51mm Tracer");
    await damageForm(page).locator("[data-action='cancelDialog']").click();
    await expect(damageForm(page)).toHaveCount(0);
  }
});

// The owner's acceptance case: nobody targeted, the defender chosen after
// the roll.
test("Rattlesnake: six rounds at nobody are evaded and applied afterwards by whoever is chosen, with nothing fired, rolled or spent again", async ({ foundryPage: page, fixtureLane }) => {
  const combat = await setupCombat(page, fixtureLane, { [SHOOTER]: [10, 10], [B]: [60, 10], [C]: [60, 20] }, { [IDS.rattlesnake]: { "system.ammunition.magazineId": IDS.magD } }, false, [[IDS.tracer, 1], [IDS.ap, 4]]);
  await target(page, combat, []);
  await select(page, combat, []);
  const [T, AP] = ["Tracer", "Armor-Piercing"];
  await openAction(page, combat, IDS.rattlesnake, IDS.fire);
  await dialogOf(page).locator("select[name='length']").selectOption("full");
  await expect(dialogOf(page).locator("[data-use-row]")).toHaveCount(6);
  await expect(dialogOf(page).locator("[data-use-supply]")).toHaveText("Rounds 30 → 24");
  // Five hit for 10 + 6 = 16; #3 misses.
  const card = await roll(page, combat, [50, 50, 100, 50, 50, 50].flatMap((d) => [[100, d], [10, 2], [10, 3], [10, 5]]) as [number, number][]);
  expect(hitsOf(card)).toEqual([[T, 3, 16, 11], [AP, 3, 16, 15], [AP, 3, 16, 15], [AP, 3, 16, 15], [AP, 3, 16, 15], [T, 3, 16, 11]]);
  expect(card.flag.resolution.recipients).toEqual([]);
  const stored = () => page.evaluate((id) => JSON.stringify(game.messages.get(id)!.toObject()), card.id);
  const before = await stored();
  const shown = page.locator(`#chat [data-message-id="${card.id}"]`);
  await expect(shown.locator("[data-card-controls]")).toHaveCount(1);
  await expect(shown.locator("[data-card-controls] button")).toHaveText(["Evade", "Apply Damage"]);
  const evade = shown.locator("[data-card-controls] button[data-respond='evade']");
  const damage = shown.locator("[data-card-controls] button[data-apply-damage]");

  // Nobody selected: it asks for somebody.
  await press(page, damage);
  await expect(page.locator("#notifications .notification.warning", { hasText: "Select a token to apply damage." })).toHaveCount(1);
  await expect(damageForm(page)).toHaveCount(0);

  // B selected after the roll: each of the five hits is theirs to evade.
  await select(page, combat, [B]);
  await press(page, evade);
  await expect(responseForm(page).locator("[data-response-row][data-selected]")).toHaveCount(5);
  await fixDice(page, [[100, 5], [100, 100], [100, 100], [100, 100], [100, 100]]);
  await press(page, responseForm(page).locator("[data-response-roll]"));
  await expect(responseForm(page)).toHaveCount(0);
  const answered = async () => (await messages(page)).filter((m) => (m.flags[SYSTEM_ID] as { responseCard?: { source: { messageId: string } } } | undefined)?.responseCard?.source.messageId === card.id);
  await expect.poll(async () => (await answered()).length).toBe(1);
  const response = (await answered())[0]!;
  type Row = { test: number; outcome: string; lands: boolean };
  const { defender, rows } = (response.flags[SYSTEM_ID] as { responseCard: { defender: { name: string }; rows: Row[] } }).responseCard;
  expect([defender.name, rows.map((r) => [r.test, r.lands])]).toEqual([B, [[1, false], [2, true], [3, false], [4, true], [5, true], [6, true]]]);
  // The four still landing, at 16 each, from B's Shield; the last Tracer
  // delivers Traced.
  await responseApply(page, response.id);
  await chooseLocations(page, "Torso");
  await apply(page);
  await expect.poll(() => condition(page, combat, B)).toMatchObject({ wounds: 102, shield: 61, effects: [{ name: "Traced", owner: "delivered" }] });
  expect(await condition(page, combat, C)).toMatchObject({ wounds: 102, shield: 125, effects: [] });

  // Straight from the card, with two selected: one is chosen, never
  // assumed, and only that one takes the five original hits.
  await select(page, combat, [B, C]);
  await press(page, damage);
  await expect(damageForm(page).locator("[data-damage-apply]")).toBeDisabled();
  await expect(damageForm(page).locator("tr[data-damage-row]")).toHaveCount(0);
  await damageForm(page).getByLabel("Recipient").selectOption({ label: C });
  await expect(damageForm(page).locator(".window-title")).toContainText(C);
  await expect(damageForm(page).locator("tr[data-damage-row]")).toHaveCount(6);
  await expect(damageForm(page).locator("tr[data-damage-row][data-selected]")).toHaveCount(5);
  await chooseLocations(page, "Torso");
  await apply(page);
  await expect.poll(() => condition(page, combat, C)).toMatchObject({ wounds: 102, shield: 45, effects: [{ name: "Traced", owner: "delivered" }] });
  expect(await condition(page, combat, B)).toMatchObject({ wounds: 102, shield: 61 });
  // The same choice for a response.
  await press(page, evade);
  await expect(responseForm(page).locator("[data-response-roll]")).toBeDisabled();
  await responseForm(page).getByLabel("Responding As").selectOption({ label: C });
  await expect(responseForm(page).locator("[data-response-row][data-selected]")).toHaveCount(5);
  await responseForm(page).locator("[data-action='cancelDialog']").click();

  // One card, unchanged; 24 rounds left, as when it was fired.
  expect(await stored()).toBe(before);
  expect(await cards(page, combat)).toHaveLength(1);
  expect(await rounds(page, combat, IDS.magD)).toHaveLength(24);
});

// Two rounds at B and one at nobody, which B also takes; then a round that
// Supercombines, fired at nobody.
test("Rattlesnake: a mixed card keeps B's own hits apart from the one fired at nobody, and draws a Supercombine whoever it struck", async ({ foundryPage: page, fixtureLane }) => {
  const embedding = { needle: 1, spike: false, arrow: false, impaled: false };
  const combat = await setupCombat(page, fixtureLane, { [SHOOTER]: [10, 10], [B]: [60, 10], [C]: [60, 20] }, { [IDS.rattlesnake]: { "system.ammunition.magazineId": IDS.magD } });
  await target(page, combat, [B]);
  await openAction(page, combat, IDS.rattlesnake, IDS.fire);
  await half(page);
  await dialogOf(page).locator("[data-use-row='2'] select[name='target']").selectOption({ label: "No Token" });
  const card = await roll(page, combat, Array(3).fill([[100, 5], [10, 2], [10, 3], [10, 5]]).flat() as [number, number][]);
  expect(card.flag.resolution.tests.map((t) => [t.hit, t.target !== null])).toEqual([[true, true], [true, true], [true, false]]);
  await select(page, combat, [B]);
  const open = page.locator(`#chat [data-message-id="${card.id}"] [data-card-controls=""]`);
  await expect(open.locator("button")).toHaveText(["Evade", "Apply Damage"]);
  const chosen = responseForm(page).locator("[data-response-row][data-selected] td:nth-child(2)");
  await press(page, open.locator("button[data-respond='evade']"));
  await expect(responseForm(page).locator("[data-response-row]")).toHaveCount(1);
  await expect(chosen).toHaveText(["3"]);
  await responseForm(page).locator("[data-action='cancelDialog']").click();
  await expect(responseForm(page)).toHaveCount(0);
  await press(page, open.locator("button[data-apply-damage]"));
  await expect(damageForm(page).locator("tr[data-damage-row] td:nth-child(2)")).toHaveText(["3"]);
  await damageForm(page).locator("[data-action='cancelDialog']").click();
  await expect(damageForm(page)).toHaveCount(0);
  // B's own controls: the two aimed at B.
  await control(page, card, combat, B, "button[data-respond='evade']");
  await expect(chosen).toHaveText(["1", "2"]);
  await responseForm(page).locator("[data-action='cancelDialog']").click();
  await expect(responseForm(page)).toHaveCount(0);
  await control(page, card, combat, B, "button[data-apply-damage]");
  await expect(damageForm(page).locator("tr[data-damage-row] td:nth-child(2)")).toHaveText(["1", "2"]);
  await damageForm(page).locator("[data-action='cancelDialog']").click();
  await expect(damageForm(page)).toHaveCount(0);

  // The same Attack at nobody, its first round now a Needle that detonates
  // at one: posted as a card of its own. C is unlinked and unshielded.
  const supercombine = await page.evaluate(async ({ id, embedding, systemId, sceneId, name }) => {
    const source = game.messages.get(id)!;
    type Test = { test: number; target: string | null; open?: true; hits: { embedding: unknown }[] };
    const flags = JSON.parse(JSON.stringify(source.flags)) as Record<string, { actionCard: { execution: string; resolution: { execution: string; recipients: unknown[]; tests: Test[] } } }>;
    const flag = flags[systemId]!.actionCard;
    flag.execution = flag.resolution.execution = `e2eOpen${id}`;
    flag.resolution.recipients = [];
    flag.resolution.tests = flag.resolution.tests.map((t) => ({ ...t, target: null, open: true as const }));
    flag.resolution.tests[0]!.hits[0]!.embedding = embedding;
    const token = game.scenes.get(sceneId)!.tokens.getName(name) as unknown as { update(data: object): Promise<unknown>; actor: { toObject(): { system: unknown }; update(data: object): Promise<unknown> } };
    await token.update({ actorLink: false });
    const shields = Object.keys((token.actor.toObject().system as unknown as { energyShields: { sources: object } }).energyShields.sources);
    await token.actor.update(Object.fromEntries(shields.map((key) => [`system.energyShields.sources.${key}.integrity`, 0])));
    const { ChatMessage } = globalThis as unknown as { ChatMessage: { create(data: object): Promise<{ id: string }> } };
    return (await ChatMessage.create({ content: source.content, flags, speaker: source.speaker })).id;
  }, { id: card.id, embedding, systemId: SYSTEM_ID, sceneId: combat.sceneId, name: C });
  const line = page.locator(`#chat [data-message-id="${supercombine}"] [data-card-supercombine]`);
  await expect(line).toHaveCount(0);
  await select(page, combat, [C]);
  await press(page, page.locator(`#chat [data-message-id="${supercombine}"] [data-card-controls=""] button[data-apply-damage]`));
  await chooseLocations(page, "Torso");
  await fixDice(page, [[10, 8]]);
  await apply(page);
  await expect(line).toHaveCount(1);
  await expect(line).toContainText(`${C}`);
  await expect(line).toContainText("8 = 8");
  // Beneath the first Test, and not on the Attack it was copied from.
  expect(await line.evaluate((el) => { let at: Element | null = el; while (at && !at.matches("[data-card-row]")) at = at.previousElementSibling; return at?.getAttribute("data-card-row"); })).toBe("1");
  await expect(page.locator(`#chat [data-message-id="${card.id}"] [data-card-supercombine]`)).toHaveCount(0);
  // As a player sees it: shown, and not once C's token is hidden.
  const asPlayer = (hidden: boolean) => page.evaluate(async ({ id, sceneId, name, hidden }) => {
    const token = game.scenes.get(sceneId)!.tokens.getName(name) as unknown as { update(data: object): Promise<unknown> };
    await token.update({ hidden });
    const user = game.user!;
    Object.defineProperty(user, "isGM", { configurable: true, value: false });
    try {
      const element = await (game.messages.get(id) as unknown as { renderHTML(): Promise<HTMLElement> }).renderHTML();
      return element.querySelectorAll("[data-card-supercombine]").length;
    } finally {
      delete (user as { isGM?: boolean }).isGM;
    }
  }, { id: supercombine, sceneId: combat.sceneId, name: C, hidden });
  expect([await asPlayer(false), await asPlayer(true)]).toEqual([1, 0]);

  // The same detonation recorded on B, whose linked tokens go by two names
  // on several Scenes, in either Scene order: the token struck. Once that token
  // is deleted, or where none was recorded, the Actor and never its other
  // token; a player who can't see the Actor isn't told its name.
  const names = await page.evaluate(async ({ id, sceneId, b, c, systemId, lane }) => {
    type Token = { uuid: string; update(data: object): Promise<unknown>; actor: { toObject(): { system: unknown } } };
    const scene = game.scenes.get(sceneId)!;
    const ridge = scene.tokens.getName("Sable-127 B") as unknown as Token;
    await ridge.update({ name: "Ridge" });
    const alias = async (name: string) => {
      const other = (await Scene.create({ name: `[E2E] ${name}`, width: 1000, height: 1000, flags: { [systemId]: { e2eLane: lane } } }))!;
      await other.createEmbeddedDocuments("Token", [{ name, actorId: b, actorLink: true, x: 0, y: 0 }]);
      return { other, token: other.tokens.getName(name) as unknown as Token };
    };
    const { token: shade } = await alias("Shade");
    const { other: gone, token: echo } = await alias("Echo");
    const { events } = (((scene.tokens.getName(c) as unknown as Token).actor.toObject().system) as { embedded: { events: Record<string, { struck?: string | null }> } }).embedded;
    const event = Object.values(events)[0]!;
    const applied = event.struck === (scene.tokens.getName(c) as unknown as Token).uuid;
    const actor = game.actors.get(b)! as unknown as { testUserPermission: unknown; update(data: object): Promise<unknown> };
    const read = async (struck: string | null, player = false) => {
      await actor.update({ "system.embedded.events": { e2eAlias: { ...event, struck, results: [{ name: "", tokenUuid: shade.uuid, key: null, location: null, severity: 1 }] } } });
      const scenes = game.scenes.filter(() => true);
      const seen: (string | undefined)[] = [];
      for (const order of [scenes, [...scenes].reverse()]) {
        const own = Object.getOwnPropertyDescriptor(game, "scenes");
        Object.defineProperty(game, "scenes", { configurable: true, writable: true, value: order });
        if (player) Object.defineProperty(game.user!, "isGM", { configurable: true, value: false });
        const { testUserPermission } = actor;
        if (player) actor.testUserPermission = () => false;
        try {
          const element = await (game.messages.get(id) as unknown as { renderHTML(): Promise<HTMLElement> }).renderHTML();
          seen.push(Array.from(element.querySelectorAll("[data-card-supercombine]")).map((l) => l.textContent!.split(" · ")[1]!).find((name) => name !== c));
        } finally {
          if (own) Object.defineProperty(game, "scenes", own);
          else delete (game as { scenes?: unknown }).scenes;
          delete (game.user as { isGM?: boolean }).isGM;
          if (player) actor.testUserPermission = testUserPermission;
        }
      }
      return seen;
    };
    const placed = [await read(ridge.uuid), await read(shade.uuid), await read(ridge.uuid, true), await read(null), await read(null, true)];
    // With its Scene: deleting a token alone throws in Foundry, in every
    // client, while no canvas is drawn.
    const echoed = await read(echo.uuid);
    await gone.delete();
    return { applied, placed, echoed, deleted: [await read(echo.uuid), await read(echo.uuid, true)] };
  }, { id: supercombine, sceneId: combat.sceneId, b: combat.actors[B]!, c: C, systemId: SYSTEM_ID, lane: fixtureLane });
  expect(names).toEqual({
    applied: true,
    placed: [["Ridge", "Ridge"], ["Shade", "Shade"], ["Ridge", "Ridge"], [B, B], ["Unknown", "Unknown"]],
    echoed: ["Echo", "Echo"],
    deleted: [[B, B], ["Unknown", "Unknown"]],
  });
  await page.evaluate((id) => game.messages.get(id)!.delete(), supercombine);
});

test("Toothpick: Full Strength on damage and Half on Pierce, chosen from Quick Use, against Evade, Parry and no defense", async ({ foundryPage: page, fixtureLane }) => {
  const combat = await setupCombat(page, fixtureLane, { [SHOOTER]: [10, 10], [B]: [12, 10] });
  await target(page, combat, [B]);

  // Pinned with two Actions: Quick Use asks, and dismissing it uses none.
  const sheet = page.locator(`#${await openPcSheet(page, combat.actors[SHOOTER]!)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="dashboard"]').click();
  const quick = sheet.locator(`[data-action="useQuickItem"][data-item-id="${IDS.knife}"]`);
  const chooser = page.locator("dialog.application, .application.dialog").filter({ hasText: "Which Action?" });
  // Its hover names the knife as she does; its label stays the Item's.
  await expect(quick).toHaveAttribute("data-tooltip", /^Toothpick/);
  await expect(quick).toHaveAttribute("aria-label", "M1 Combat Knife");
  await quick.click();
  await expect(chooser.locator("footer button, .form-footer button")).toHaveText(["Knife Attack", "Thrown Attack"]);
  await chooser.locator("[data-action='close']").click();
  await expect(chooser).toHaveCount(0);
  await expect(dialogOf(page)).toHaveCount(0);
  await quick.click();
  await chooser.getByRole("button", { name: "Knife Attack" }).click();
  await expect(dialogOf(page)).toHaveCount(1);

  // Two melee Attacks per Half Action (WFM modifier 5, halved), at 63;
  // 2D10 + 4 + 16 and Pierce 5 + half of 16.
  await half(page);
  expect(await tns(page)).toEqual([63, 63]);
  await expect(dialogOf(page)).toContainText("Damage · 2D10 + 20 · Pierce 13");
  // 29 and 30: 125 → 66 with both undefended.
  const dice: [number, number][] = [[100, 30], [10, 5], [10, 4], [100, 40], [10, 5], [10, 5]];
  const card = await roll(page, combat, dice);
  expect(hitsOf(card)).toEqual([[null, 2, 29, 13], [null, 2, 30, 13]]);

  // Evade then Parry: 84, then 63 with an Evade before it at −10. The
  // first evades better than 3 DoS; the second fails.
  const mixed = await respond(page, card, combat, B, "evade", [[100, 5], [100, 99]], async () => {
    await responseForm(page).locator("[data-row-method='2'][data-method='parry']").click();
    await expect(responseForm(page).locator("[data-response-tn]")).toHaveText(["84", "53"]);
  });
  expect(mixed.flag.rows.map((r) => [r.outcome, r.lands, r.attempt!.tn])).toEqual([["evaded", false, 84], ["hit", true, 53]]);
  await responseApply(page, mixed.id);
  await expect(damageForm(page).locator("input[name='damageSelect']:checked")).toHaveCount(1);
  await chooseLocations(page, "Torso");
  await expect(damageForm(page).locator("[data-damage-pool='0'] span")).toHaveText("125 → 95 / 125");
  await damageForm(page).locator("[data-action='cancelDialog']").click();
  expect((await condition(page, combat, B)).shield).toBe(125);

  // Both defenses failed: both land.
  const failed = await respond(page, card, combat, B, "evade", [[100, 99], [100, 98]]);
  expect(failed.flag.rows.map((r) => r.lands)).toEqual([true, true]);
  await responseApply(page, failed.id);
  await chooseLocations(page, "Torso");
  await apply(page);
  await expect.poll(() => condition(page, combat, B)).toMatchObject({ shield: 66, wounds: 102 });
  await sheet.locator("header [data-action='close']").click();

  // Full, Half and None, separately for damage and Pierce: half of 16 is 8.
  const scaled = async (base: string, pierce: string) => {
    await page.evaluate(async ({ actor, item, action, base, pierce }) => {
      await game.actors.get(actor)!.items.get(item)!.update({ [`system.actions.items.${action}.damage`]: { base: "4", pierce: "5", strength: { base, pierce } } });
    }, { actor: combat.actors[SHOOTER]!, item: IDS.knife, action: IDS.knifeAttack, base, pierce });
    await openAction(page, combat, IDS.knife, IDS.knifeAttack);
    const summary = await dialogOf(page).locator("details[data-use-payload] > summary").textContent();
    await dialogOf(page).locator("[data-action='cancelDialog']").click();
    await expect(dialogOf(page)).toHaveCount(0);
    return summary!.trim();
  };
  expect(await scaled("full", "full")).toBe("Damage · 2D10 + 20 · Pierce 21");
  expect(await scaled("full", "half")).toBe("Damage · 2D10 + 20 · Pierce 13");
  expect(await scaled("none", "full")).toBe("Damage · 2D10 + 4 · Pierce 21");
});

test("Thrown knife: 25% Handle Strike decides type and Pierce, never damage, on the card and in Apply Damage", async ({ foundryPage: page, fixtureLane }) => {
  for (const [outcome, resolved, types, pierce] of [[26, "Thrown Attack · Piercing · Pierce 13", ["piercing"], 13], [25, "Handle Strike · Bludgeoning · Pierce 0", ["bludgeoning"], 0]] as const) {
    const combat = await setupCombat(page, fixtureLane, { [SHOOTER]: [10, 10], [B]: [30, 10] });
    await target(page, combat, [B]);
    await openAction(page, combat, IDS.knife, IDS.knifeThrow);
    // One throw is one Test: nothing to count.
    await expect(dialogOf(page).locator("select[name='length']")).toHaveCount(0);
    // The melee +5s aren't a throw's: 53. Dual Wielding costs 10, which
    // Mythic STR can't bring under 10; braced, it is halved to 5.
    expect(await tns(page)).toEqual([53]);
    const dual = dialogOf(page).locator("input[name='dual']");
    const braced = dialogOf(page).locator("input[name='braced']");
    await dialogOf(page).locator("summary", { hasText: "Wielding" }).click();
    // The Action itself is held in one hand.
    await expect(dialogOf(page).locator("select[name='hands']")).toHaveValue("1");
    await dual.check();
    await expect.poll(() => tns(page)).toEqual([43]);
    await braced.check();
    await expect.poll(() => tns(page)).toEqual([48]);
    await braced.uncheck();
    await dual.uncheck();
    await expect.poll(() => tns(page)).toEqual([53]);
    // 5 + 6 + 20 = 31 either way.
    const card = await roll(page, combat, [[100, 20], [100, outcome], [10, 5], [10, 6]]);
    const hit = card.flag.resolution.tests[0]!.hits[0]!;
    expect(hit.damage).toMatchObject({ total: 31, pierce, types });
    expect(hit.outcome).toBe(outcome === 25 ? "Handle Strike" : undefined);
    await expect(page.locator(`#chat [data-message-id="${card.id}"] [data-card-resolved]`)).toHaveText(resolved);
    // Thrown: out of hand, still hers.
    expect(await page.evaluate(({ actor, item }) => { const s = game.actors.get(actor)!.items.get(item)!.system; return [s["carried"], s["equipped"]]; }, { actor: combat.actors[SHOOTER]!, item: IDS.knife })).toEqual([false, false]);
    await control(page, card, combat, B, "button[data-apply-damage]");
    await expect(damageForm(page).locator("[data-damage-resolved]")).toHaveText(outcome === 25 ? "Handle Strike · Bludgeoning" : "Piercing");
    await chooseLocations(page, "Torso");
    await expect(damageForm(page).locator("tr[data-damage-row] td:nth-child(7)")).toHaveText(String(pierce));
    await apply(page);
    await expect.poll(() => condition(page, combat, B)).toMatchObject({ shield: 94, wounds: 102 });
  }
});

test("M9 Frag: Kill doubles, Blast doesn't, everyone is caught once wherever the miss lands", async ({ foundryPage: page, fixtureLane }) => {
  // Aimed 40 m east: B at the aim and C 1 m off in Kill, D 5 m off in Blast.
  const line: Record<string, [number, number]> = { [SHOOTER]: [10, 10], [B]: [50, 10], [C]: [51, 10], [D]: [50, 15] };
  let combat = await setupCombat(page, fixtureLane, line);
  await target(page, combat, [B]);
  const aim = async () => {
    await openAction(page, combat, IDS.frag, IDS.fragThrow);
    await dialogOf(page).locator("input[name='aimRange']").fill("40");
    await dialogOf(page).locator("input[name='aimRange']").press("Tab");
    await expect(dialogOf(page).locator("[data-use-area-count]")).toHaveText("Projected Area · 3");
  };
  await aim();
  // 3 + 5 + 6 + 9 = 23, doubled to 46 in Kill.
  const hit = await roll(page, combat, [[100, 20], [10, 3], [10, 5], [10, 6]]);
  const caught = (card: Card) => card.flag.resolution.areas.flatMap((a) => a.recipients.map((r) => [card.flag.resolution.recipients.find((x) => x.tokenUuid === r.target)?.name, r.zone, r.amount]));
  expect(caught(hit)).toEqual([[B, "kill", 46], [C, "kill", 46], [D, "blast", 23]]);
  // One response and damage row each, targeted or not, with their token.
  const shown = page.locator(`#chat [data-message-id="${hit.id}"]`);
  await expect(shown.locator("[data-card-area-recipient] strong")).toHaveText([B, C, D]);
  await expect(shown.locator("[data-card-area-recipient] img")).toHaveCount(3);
  await expect(shown.locator("[data-card-controls]")).toHaveCount(3);
  await expect(shown.locator("[data-card-area-recipient] + [data-card-controls]")).toHaveCount(3);
  // An explosive's Pierce also strikes a Shield, three times over: 36.
  // Kill: 125 − 36 − 46 = 43. Blast: 125 − 36 − 23 = 66. Each once.
  for (const [name, shield] of [[B, 43], [C, 43], [D, 66]] as const) {
    await control(page, hit, combat, name, "button[data-apply-damage]");
    await expect(damageForm(page).locator("tr[data-damage-row]")).toHaveCount(1);
    await apply(page);
    await expect.poll(async () => (await condition(page, combat, name)).shield).toBe(shield);
  }
  expect((await condition(page, combat, SHOOTER)).shield).toBe(125);

  // Untargeted, missed by 1 DoF (53 vs 63): face 4 is right, 3 + 2 = 5 m
  // halved for a WFM throw: 2.5 m south of the aim. D is 2.5 m from it.
  combat = await setupCombat(page, fixtureLane, line);
  await target(page, combat, []);
  await aim();
  await fixDice(page, [[100, 63], [10, 5], [10, 6], [10, 10], [10, 4], [10, 3], [10, 2]]);
  await dialogOf(page).locator("[data-use-roll]").click();
  const landing = dialogOf(page).locator("[data-use-landing='0']");
  await expect(landing).toContainText("Missed · Scatter 4 · Right");
  await expect(landing).toContainText("2.5 m");
  const listed = landing.locator("[data-use-landing-recipients] tr");
  // 5 + 6 + 10 + 9 = 30.
  await expect(listed).toHaveCount(3);
  await expect(landing).not.toContainText("Kill ×2");
  // Moved 2.5 m on by hand, the impact is at D: hers doubles.
  await landing.locator("input[name='moveMetres']").fill("2.5");
  await landing.locator("input[name='moveBearing']").fill("90");
  await landing.locator("[data-move]").click();
  await expect(landing).toContainText("Corrected by hand");
  await expect(listed.filter({ hasText: D })).toContainText("Kill ×2");
  await landing.locator("[data-restore-landing]").click();
  await expect(landing).not.toContainText("Kill ×2");
  await dialogOf(page).locator("[data-use-roll]").click();
  await expect(dialogOf(page)).toHaveCount(0);
  const missed = (await cards(page, combat)).at(-1)!;
  expect(caught(missed).map(([name, zone, amount]) => [name, zone, amount]).sort()).toEqual([[B, "blast", 30], [C, "blast", 30], [D, "blast", 30]]);
  expect(missed.flag.resolution.tests[0]!.hits[0]!.damage).toMatchObject({ dice: [5, 6, 10], total: 30 });
  await expect(page.locator(`#chat [data-message-id="${missed.id}"] [data-card-controls]`)).toHaveCount(3);
});

test("Flashbang: a failed Shield Eyes blinds and deafens that recipient alone; a success, or no response, doesn't", async ({ foundryPage: page, fixtureLane }) => {
  // For this test only (docs/regression-sable-127.md): the authored On Hit
  // delivery becomes Failed Resistance to Shield Eyes, for a fixed 3 Half
  // Actions, and the thrown grenade is carried again.
  const [authored] = COMBAT.token;
  const action = (authored!.system as { actions: { items: Record<string, { deliveries: object[] }> } }).actions.items[IDS.flashThrow]!;
  expect(action.deliveries).toEqual([expect.objectContaining({ trigger: "hit", responseId: null, duration: expect.objectContaining({ choice: "default" }) })]);
  const path = `system.actions.items.${IDS.flashThrow}`;
  const combat = await setupCombat(page, fixtureLane, { [SHOOTER]: [10, 10], [B]: [50, 10], [C]: [51, 10], [D]: [50, 15] }, {
    [IDS.flash]: {
      "system.carried": true,
      "system.equipped": true,
      [`${path}.deliveries`]: [{ ...action.deliveries[0]!, trigger: "responseFailure", responseId: IDS.shieldEyes, duration: { choice: "halfAction", amount: "3", expiration: null, anchor: null } }],
    },
  });
  await target(page, combat, [B]);
  await openAction(page, combat, IDS.flash, IDS.flashThrow);
  await expect(dialogOf(page)).toContainText("Damage · 1D5 · Pierce 0");
  await dialogOf(page).locator("input[name='aimRange']").fill("40");
  await dialogOf(page).locator("input[name='aimRange']").press("Tab");
  const card = await roll(page, combat, [[100, 20], [5, 4]]);
  expect(card.flag.resolution.areas[0]!.recipients.map((r) => [r.zone, r.amount])).toEqual([["blast", 4], ["blast", 4], ["blast", 4]]);
  const none = { effects: [], statuses: [] };
  for (const name of [B, C, D]) expect(await condition(page, combat, name)).toMatchObject(none);

  // B fails (AGI 74): both statuses at once, before any damage is applied.
  const failed = await respond(page, card, combat, B, `named:${IDS.shieldEyes}`, [[100, 90]]);
  expect(failed.flag.rows).toMatchObject([{ outcome: "unresisted", lands: true, attempt: { tn: 74 } }]);
  const flashed = { effects: [{ name: "Flashbanged", active: true, owner: "delivered" }], statuses: ["blinded", "deafened"] };
  await expect.poll(() => condition(page, combat, B)).toMatchObject({ ...flashed, shield: 125 });
  await responseApply(page, failed.id);
  await apply(page);
  await expect.poll(() => condition(page, combat, B)).toMatchObject({ ...flashed, shield: 121 });

  // C succeeds, and D evades: neither has it. A Resistance answers only
  // the Effect: C still takes the damage, and still isn't blinded by it.
  const resisted = await respond(page, card, combat, C, `named:${IDS.shieldEyes}`, [[100, 10]]);
  expect(resisted.flag.rows).toMatchObject([{ outcome: "resisted", lands: true }]);
  const evaded = await respond(page, card, combat, D, "evade", [[100, 2]]);
  expect(evaded.flag.rows).toMatchObject([{ outcome: "evaded", lands: false }]);
  for (const name of [C, D]) expect(await condition(page, combat, name)).toMatchObject({ ...none, shield: 125 });
  await responseApply(page, resisted.id);
  await apply(page);
  await expect.poll(() => condition(page, combat, C)).toMatchObject({ ...none, shield: 121 });

  // D takes it from the Attack's own card instead: damage, no Effect, for
  // Apply Damage isn't a response.
  await control(page, card, combat, D, "button[data-apply-damage]");
  await apply(page);
  await expect.poll(() => condition(page, combat, D)).toMatchObject({ ...none, shield: 121 });

  // As it stands: each card applies when asked. B's response already did;
  // the Attack's own card would do it again, so nothing is applied unseen.
  await control(page, card, combat, B, "button[data-apply-damage]");
  await expect(damageForm(page).locator("[data-damage-pool='0'] span")).toHaveText("121 → 117 / 125");
  await apply(page);
  await expect.poll(() => condition(page, combat, B)).toMatchObject({ ...flashed, shield: 117 });

  // Another, dealing nothing: a failed response still delivers.
  await page.evaluate(async ({ actor, item }) => { await game.actors.get(actor)!.items.get(item)!.update({ "system.carried": true, "system.equipped": true }); }, { actor: combat.actors[SHOOTER]!, item: IDS.flash });
  await openAction(page, combat, IDS.flash, IDS.flashThrow);
  await dialogOf(page).locator("input[name='aimRange']").fill("40");
  await dialogOf(page).locator("input[name='aimRange']").press("Tab");
  await dialogOf(page).locator("details[data-use-payload] > summary").click();
  await dialogOf(page).locator("input[name='damageOverride']").fill("0");
  await dialogOf(page).locator("input[name='damageOverride']").press("Tab");
  const harmless = await roll(page, combat, [[100, 20]]);
  expect(harmless.flag.resolution.areas[0]!.recipients.map((r) => r.amount)).toEqual([0, 0, 0]);
  await respond(page, harmless, combat, C, `named:${IDS.shieldEyes}`, [[100, 90]]);
  await expect.poll(() => condition(page, combat, C)).toMatchObject({ ...flashed, shield: 121 });
  expect(await condition(page, combat, D)).toMatchObject(none);

  // Reloaded, B still has one Effect with its fixed duration.
  await page.reload();
  await waitForGameReady(page);
  await page.evaluate(() => game.dos100.inventory.testing.setExecutorUser(game.user!.id));
  expect(await condition(page, combat, B)).toMatchObject(flashed);
  expect(await page.evaluate((id) => (game.actors.get(id)!.items.find((i) => i.name === "Flashbanged")!.system as unknown as { duration: object }).duration, combat.actors[B]!)).toMatchObject({ kind: "counted", unit: "halfAction", value: 3, remaining: 3 });
  // Its last Half Action spent by hand: gone, and its statuses with it.
  await page.evaluate(async (id) => { await game.actors.get(id)!.items.find((i) => i.name === "Flashbanged")!.update({ "system.duration.remaining": 0 }); }, combat.actors[B]!);
  await expect.poll(() => condition(page, combat, B)).toMatchObject(none);
});
