// Regression: Sable-127 fighting independent copies of herself with the
// Items the owner tested by hand (fixtures/sable-127/combat.json), one fresh
// table per case. Every expected number is worked out in the comment beside
// it from the export and the rules, never read back from a run. Dice are
// fixed in the browser. The suite runs without a canvas, so ranges are
// typed; drawing is sable-127.canvas.ts. See
// docs/regression-sable-127.md.
//
// Her figures (expected-derived.json): WFM 53, WFR 65, AGI 74, Evasion 84,
// STR 90 (Modifier 9) with Mythic STR 7, Shield 125, Wounds 102, and DR 39
// at the Torso (28 armor + 6 TOU Modifier + 5 Mythic TOU).
import { readFileSync } from "node:fs";
import { type Locator, type Page } from "@playwright/test";
import { expect } from "../e2e/support/diagnostics.js";
import { test } from "../e2e/support/session.js";
import {
  ACTORS, type Card, IDS, SCENE, type Who, body, cardsOf, clear, damageWindow, fill, fixDice, formulaKnife, onCard, openUse, press, responseWindow, roll, selectorKnife, setTheTable, simplifiedFlashbang, stored, target, targetNumber, useWindow, writeItem,
} from "./support/combat.js";

const expected = JSON.parse(readFileSync("test/regressions/fixtures/sable-127/expected-derived.json", "utf8")) as { system: Record<string, Record<string, Record<string, unknown>>> };

// One table at a time: the world's Effects keep the export's ids.
test.describe.configure({ mode: "default" });
test.afterAll(async ({ foundryPage: page }) => clear(page));

const payload = (dialog: Locator) => dialog.locator("[data-use-payload] summary");
const facts = (page: Page, card: Card) => onCard(page, card).locator("[data-card-hit-facts]");
const buttons = (page: Page, card: Card, name: string) => onCard(page, card).getByRole("button", { name, exact: true });
const cancel = async (dialog: Locator) => {
  await dialog.locator("[data-action='cancelDialog']").click();
  await expect(dialog).toHaveCount(0);
};

/** Reviews and applies the damage a control opens, every hit to the Torso. */
async function apply(page: Page, control: Locator, review?: (form: Locator) => Promise<void>): Promise<void> {
  await press(page, control);
  const form = damageWindow(page);
  await expect(form).toHaveCount(1);
  for (const row of await form.locator("tr[data-damage-row]:has(input:checked)").all()) {
    if (!(await row.locator("[data-damage-location] em").count())) continue;
    const key = (await row.getAttribute("data-damage-row"))!;
    await row.locator("[data-damage-toggle]").click();
    await form.locator(`select[name='damageLocation'][data-damage-row='${key}']`).selectOption({ label: "Torso" });
  }
  await review?.(form);
  await form.locator("[data-damage-apply]").click();
  await expect(form).toHaveCount(0);
}

const setShield = (page: Page, who: Who, integrity: number) =>
  page.evaluate(async ({ id, integrity }) => {
    const actor = game.actors.get(id)!;
    const [source] = Object.keys((actor.system as unknown as { energyShields: { sources: object } }).energyShields.sources);
    await actor.update({ [`system.energyShields.sources.${source}.integrity`]: integrity });
  }, { id: ACTORS[who], integrity });

const useMagazine = (page: Page, magazine: string) => writeItem(page, "shooter", IDS.rifle, { "system.ammunition.magazineId": magazine });

test("Baseline: Sable and her opponents derive the reference's figures; weight, value, Quick Use and storage hold", async ({ foundryPage: page }) => {
  await setTheTable(page, { items: [selectorKnife()] });
  const read = (who: Who) =>
    page.evaluate((id) => {
      const actor = game.actors.get(id)! as unknown as { system: Record<string, Record<string, Record<string, unknown>>>; derivation: { diagnostics: unknown[]; physical: { carriedPrice: number } } };
      const s = actor.system;
      const values = (of: Record<string, Record<string, unknown>>) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, v["value"]]));
      return { characteristics: values(s["characteristics"]!), mythic: values(s["mythicCharacteristics"]!), dr: values(s["dr"]!), skills: values(s["skills"]!), wounds: s["wounds"]!["max"], shield: s["energyShields"]!["available"], load: s["encumbrance"] as Record<string, unknown>, diagnostics: actor.derivation.diagnostics, price: actor.derivation.physical.carriedPrice };
    }, ACTORS[who]);
  const values = (key: string) => Object.fromEntries(Object.entries(expected.system[key]!).map(([k, v]) => [k, v["value"]]));
  for (const who of ["shooter", "foe", "other"] as const) {
    const sable = await read(who);
    expect(sable).toMatchObject({ characteristics: values("characteristics"), mythic: values("mythicCharacteristics"), dr: values("dr"), skills: values("skills"), wounds: 102, shield: 125, diagnostics: [] });
  }
  // The Compass is 220 kg, none of it felt. Added: 4 Magazines at .25,
  // 24 + 30 + 30 + 30 loaded and 40 loose rounds at .025, the knife's .4:
  // 1 + 2.85 + 1 + .4 = 5.25, all felt; under her Carry Weight of 211.
  const sable = await read("shooter");
  expect(sable.load).toMatchObject({ total: 225.25, felt: 5.25, state: "normal" });
  // Magazines 30; ordinary rounds 94 × .1; APHE 30 × .7; AP 24 × .3; Tracer
  // 6 × .5; the knife 15: 85.6 beyond the armor (as authored: the round's
  // own prices).
  const armor = await page.evaluate(({ id }) => (game.actors.get(id)!.items.find((i) => i.type === "armor")!.system["price"] as { total: number }).total, { id: ACTORS.shooter });
  expect(sable.price - armor).toBeCloseTo(85.6, 6);

  // The server holds the same Items, and the pattern as loaded.
  const saved = await stored(page, "shooter");
  expect(saved.items).toHaveLength(35);
  const storage = saved.items.find((i) => i._id === IDS.magD)!.system["storage"] as { sequence: { ammunitionId: string; quantity: number }[]; pattern: { position: number; entries: { quantity: number }[] } };
  expect(storage.sequence.map((s) => s.quantity)).toEqual(Array.from({ length: 12 }, (_, i) => (i % 2 ? 1 : 4)));
  expect(storage.pattern).toMatchObject({ position: 0, entries: [{ quantity: 4 }, { quantity: 1 }] });
  expect((saved.items.find((i) => i._id === IDS.magC)!.system["storage"] as typeof storage).sequence).toMatchObject([{ quantity: 30 }]);

  // Quick Use: the pinned knife has two Actions and asks which.
  await page.evaluate((id) => game.actors.get(id)!.sheet.render(true), ACTORS.shooter);
  await page.locator(`[data-action='useQuickItem'][data-item-id='${IDS.knife}']`).click();
  const chooser = page.locator(".action-choice-dialog");
  await expect(chooser.locator("[data-choice]")).toHaveCount(2);
  await expect(chooser).toContainText("Knife Attack");
  await expect(chooser).toContainText("Thrown Attack");
  expect(await cardsOf(page, "actionCard")).toEqual([]);
  await chooser.getByRole("button", { name: "Use Thrown Attack" }).click();
  await expect(useWindow(page).locator("[data-action-use]")).toContainText("Thrown Attack");
  await cancel(useWindow(page));
  await page.evaluate((id) => game.actors.get(id)!.sheet.close(), ACTORS.shooter);
});

test("Rattlesnake: ordinary, APHE and the 4 AP + 1 Tracer pattern resolve per shot; Traced helps ranged Attacks on its target alone", async ({ foundryPage: page }) => {
  await setTheTable(page, { items: [selectorKnife()], where: { foe: [40, 0], other: [42, 0] } });
  await target(page, ["foe"]);
  const open = async (length: "Half Action" | "Full Action" = "Half Action") => {
    const dialog = await openUse(page, "shooter", IDS.rifle, IDS.fire);
    await dialog.locator("select[name='length']").selectOption({ label: length });
    // Assign Tests covers every Test until a shorter range is chosen.
    await expect(dialog.locator("select[name='through']")).toHaveValue(String((await dialog.locator("select[name='target']").count()) - 1));
    await fill(dialog.locator("input[name='distance'][data-row='0']"), "40");
    return dialog;
  };
  // Three shots of three dice (5 + 6 + 7 = 18), all hits.
  const shots = (count: number, dice: number[]) => Array.from({ length: count }, () => [[100, 20], ...dice.map((d) => [10, d])] as [number, number][]).flat();

  // Mag A, ordinary: 18 + 6 = 24, Pierce 11. WFR 65 + 10 (Semi-Automatic).
  let dialog = await open();
  await expect(payload(dialog)).toHaveText("Damage · 3D10 + 6 · Pierce 11");
  await expect(dialog.locator("[data-use-supply]")).toHaveText("Rounds 24 → 21");
  await expect(dialog.locator("[data-use-area]")).toHaveCount(0);
  expect(await targetNumber(dialog)).toBe(75);
  let card = await roll(page, shots(3, [5, 6, 7]));
  await expect(facts(page, card)).toHaveText(Array(3).fill("7.62x51mm · Universal · Pierce 11"));

  // Mag C, APHE: a fourth die (8) and Pierce 11 − 3. Still no Blast.
  await useMagazine(page, IDS.magC);
  dialog = await open();
  await expect(payload(dialog)).toHaveText("Damage · 4D10 + 6 · Pierce 8");
  await expect(dialog.locator("[data-use-area]")).toHaveCount(0);
  card = await roll(page, shots(3, [5, 6, 7, 8]));
  await expect(facts(page, card)).toHaveText(Array(3).fill("7.62x51mm APHE · Universal · Pierce 8"));
  expect(await damages(card)).toEqual([[32, 8], [32, 8], [32, 8]]);

  // Mag D: AP AP AP, then AP Tracer AP; AP is Pierce 11 + 4.
  await useMagazine(page, IDS.magD);
  const rounds = (d: Locator) => d.locator("[data-use-row] td:nth-child(4)");
  const [ap, tracer] = ["7.62x51mm Armor-Piercing", "7.62x51mm Tracer"];
  dialog = await open();
  await expect(rounds(dialog)).toHaveText([`#1 ${ap}`, `#2 ${ap}`, `#3 ${ap}`]);
  await expect(dialog.locator("[data-use-supply]")).toHaveText("Rounds 30 → 27");
  card = await roll(page, shots(3, [5, 6, 7]));
  expect(await damages(card)).toEqual([[24, 15], [24, 15], [24, 15]]);
  await apply(page, buttons(page, card, "Apply Damage"));
  // 3 × 24 = 72 from 125.
  await expect.poll(() => body(page, "foe")).toEqual({ wounds: 102, shield: [53], effects: [], statuses: [] });

  dialog = await open();
  expect(await targetNumber(dialog)).toBe(75);
  await expect(rounds(dialog)).toHaveText([`#1 ${ap}`, `#2 ${tracer}`, `#3 ${ap}`]);
  await expect(dialog.locator("[data-use-supply]")).toHaveText("Rounds 27 → 24");
  card = await roll(page, shots(3, [5, 6, 7]));
  expect(await damages(card)).toEqual([[24, 15], [24, 11], [24, 15]]);
  await expect(facts(page, card).nth(1)).toHaveText(`${tracer} · Universal · Pierce 11`);
  await apply(page, buttons(page, card, "Apply Damage"));
  // 53 − 24 − 24 leaves 5; the last 19 stop against DR 39.
  await expect.poll(() => body(page, "foe")).toEqual({ wounds: 102, shield: [0], effects: ["Traced"], statuses: [] });
  expect((await body(page, "other")).effects).toEqual([]);
  const saved = await stored(page, "shooter");
  const storage = saved.items.find((i) => i._id === IDS.magD)!.system["storage"] as { sequence: { quantity: number }[]; pattern: { position: number } };
  // Six fired of a five-round cycle: phase 1, twenty-four left.
  expect([storage.sequence.reduce((n, s) => n + s.quantity, 0), storage.pattern.position]).toEqual([24, 1]);

  // Traced is Temporary, and the next ranged Attack on the foe gains +5;
  // one on the other opponent, her own, and a melee Attack on her don't.
  const traced = (await stored(page, "foe")).items.filter((i) => i.type === "effect");
  expect(traced).toMatchObject([{ system: { active: true, deleteOnExpire: true, stackingRule: "replace" } }]);
  await target(page, ["foe", "other"]);
  dialog = await open("Full Action");
  expect(await targetNumber(dialog)).toBe(80);
  await dialog.locator("select[name='target'][data-row='1']").selectOption({ label: "Sable-127 (C)" });
  // The other opponent's shot has no +5, and −10 for switching targets.
  expect([await targetNumber(dialog), await targetNumber(dialog, 1)]).toEqual([80, 65]);
  await dialog.locator("select[name='target'][data-row='1']").selectOption({ label: "Sable-127 (B)" });
  // The fourth of these six is the next Tracer: Traced is replaced, not
  // added to, so the bonus stays +5.
  card = await roll(page, shots(6, [5, 6, 7]));
  expect((await damages(card)).map(([, pierce]) => pierce)).toEqual([15, 15, 15, 11, 15, 15]);
  await apply(page, buttons(page, card, "Apply Damage"));
  expect((await body(page, "foe")).effects).toEqual(["Traced"]);
  await target(page, ["foe"]);
  dialog = await open();
  expect(await targetNumber(dialog)).toBe(80);
  await cancel(dialog);
  dialog = await openUse(page, "shooter", IDS.knife, IDS.stab);
  await fill(dialog.locator("input[name='distance'][data-row='0']"), "1");
  expect(await targetNumber(dialog)).toBe(63);
  await cancel(dialog);
  await target(page, ["other"]);
  dialog = await openUse(page, "foe", IDS.rifle, IDS.fire);
  await fill(dialog.locator("input[name='distance'][data-row='0']"), "40");
  expect(await targetNumber(dialog)).toBe(75);
  await cancel(dialog);

  // Its time up, a Temporary Effect is deleted, and the bonus with it; one
  // added to the Actor as Permanent stays.
  await page.evaluate(async ({ foe, traced }) => {
    const actor = game.actors.get(foe)!;
    const [effect] = actor.items.filter((i) => i.type === "effect");
    const { _id, ...copy } = game.items.get(traced)!.toObject() as { _id: string; name: string; system: Record<string, unknown> };
    void _id;
    await actor.createEmbeddedDocuments("Item", [{ ...copy, name: "Kept", system: { ...copy.system, active: false, deleteOnExpire: false } }]);
    for (const item of [effect!, actor.items.getName("Kept")!]) await item.update({ "system.duration.remaining": 0 });
  }, { foe: ACTORS.foe, traced: IDS.traced });
  await expect.poll(async () => (await body(page, "foe")).effects).toEqual(["Kept"]);
  await target(page, ["foe"]);
  dialog = await open();
  expect(await targetNumber(dialog)).toBe(75);
  await cancel(dialog);
});

test("Toothpick: Strength scales Damage and Pierce apart; two melee Attacks meet Evade and Parry in every combination", async ({ foundryPage: page }) => {
  await setTheTable(page, { items: [selectorKnife()], where: { foe: [1, 0], other: [2, 0] } });
  await target(page, ["foe"]);
  const open = async () => {
    const dialog = await openUse(page, "shooter", IDS.knife, IDS.stab);
    await fill(dialog.locator("input[name='distance'][data-row='0']"), "1");
    return dialog;
  };
  // Full is 9 + 7 = 16, Half ⌊16 / 2⌋ = 8, on a base of 4 and Pierce 5.
  for (const [base, pierce, text] of [
    ["none", "none", "Damage · 2D10 + 4 · Pierce 5"],
    ["half", "full", "Damage · 2D10 + 12 · Pierce 21"],
    ["full", "half", "Damage · 2D10 + 20 · Pierce 13"],
    ["full", "full", "Damage · 2D10 + 20 · Pierce 21"],
  ] as const) {
    await writeItem(page, "shooter", IDS.knife, { [`system.actions.items.${IDS.stab}.damage.strength`]: { base, pierce } });
    const dialog = await open();
    await expect(payload(dialog)).toHaveText(text);
    await cancel(dialog);
  }
  // The export's own formulas (4 + @str.mod + @mythic.str) still read the
  // same, with nothing added twice.
  const formulas = (formulaKnife().system as unknown as { actions: { items: Record<string, { damage: { base: string; pierce: string } }> } }).actions.items[IDS.stab]!.damage;
  await writeItem(page, "shooter", IDS.knife, { [`system.actions.items.${IDS.stab}.damage`]: { base: formulas.base, pierce: formulas.pierce, strength: { base: "none", pierce: "none" } } });
  const authored = await open();
  await expect(payload(authored)).toHaveText("Damage · 2D10 + 20 · Pierce 21");
  await cancel(authored);

  // Two Attacks, 4 + 4 + 20 = 28 and 5 + 6 + 20 = 31. Evade is Evasion 84;
  // a Parry (WFM 53 + 5 + 5) after an Evade is 63 − 10 = 53.
  const swing = async () => {
    const dialog = await open();
    await dialog.locator("select[name='length']").selectOption({ label: "Half Action" });
    await expect(dialog.locator("[data-use-row]")).toHaveCount(2);
    // WFM 53 + 5 (Modern Army Combative) + 5 (Hand-To-Hand Basic).
    expect([await targetNumber(dialog), await targetNumber(dialog, 1)]).toEqual([63, 63]);
    const card = await roll(page, [[100, 20], [10, 4], [10, 4], [100, 30], [10, 5], [10, 6]]);
    expect(await damages(card)).toEqual([[28, 21], [31, 21]]);
    return card;
  };
  const defend = async (card: Card, evade: number, parry: number) => {
    const before = (await cardsOf(page, "responseCard")).length;
    await press(page, buttons(page, card, "Evade"));
    const form = responseWindow(page);
    await form.locator("[data-row-method='2'][data-method='parry']").click();
    await expect(form.locator("[data-response-tn]")).toHaveText(["84", "53"]);
    await fixDice(page, [[100, evade], [100, parry]]);
    await form.locator("[data-response-roll]").click();
    await expect(form).toHaveCount(0);
    await expect.poll(async () => (await cardsOf(page, "responseCard")).length).toBe(before + 1);
    return (await cardsOf(page, "responseCard")).at(-1)!;
  };
  // Both fail: 125 − 28 − 31 = 66, the manual test's own figure.
  let card = await swing();
  await apply(page, buttons(page, await defend(card, 95, 95), "Apply Damage"));
  await expect.poll(async () => (await body(page, "foe")).shield).toEqual([66]);
  // KNOWN: the Attack's own Apply Damage doesn't know the response's was
  // used. It offers both hits again, and applies them: 66 − 59 = 7.
  await apply(page, buttons(page, card, "Apply Damage"), async (form) => {
    await expect(form.locator("input[name='damageSelect']:checked")).toHaveCount(2);
  });
  await expect.poll(async () => (await body(page, "foe")).shield).toEqual([7]);
  // Mixed: whichever got through is applied alone, and both stopped is none.
  for (const [evade, parry, left] of [[10, 95, 125 - 31], [95, 10, 125 - 28]] as const) {
    await setShield(page, "foe", 125);
    card = await swing();
    await apply(page, buttons(page, await defend(card, evade, parry), "Apply Damage"));
    await expect.poll(async () => (await body(page, "foe")).shield).toEqual([left]);
  }
  await setShield(page, "foe", 125);
  const both = await defend(await swing(), 10, 10);
  await expect(onCard(page, both)).toContainText("Evaded");
  await expect(onCard(page, both)).toContainText("Parried");
  expect(await body(page, "foe")).toEqual({ wounds: 102, shield: [125], effects: [], statuses: [] });
});

test("Thrown Toothpick: the 25% Handle Strike keeps the damage and loses the Pierce, on the card and in the damage review alike", async ({ foundryPage: page }) => {
  // The Outcome's d100: 25 is the last that strikes with the handle.
  for (const [outcome, name, type, pierce, wounds] of [
    [26, "Thrown Attack", "Piercing", 21, 102 - 13],
    [25, "Handle Strike", "Bludgeoning", 0, 102],
  ] as const) {
    await setTheTable(page, { items: [selectorKnife()] });
    await target(page, ["foe"]);
    const dialog = await openUse(page, "shooter", IDS.knife, IDS.throwKnife);
    await fill(dialog.locator("input[name='distance'][data-row='0']"), "10");
    // A thrown [DW] knife is at −5 (Weapons, Daggers and Knives). The
    // export's Action doesn't author it, so it is entered as the manual
    // test had to: WFM 53 − 5.
    expect(await targetNumber(dialog)).toBe(53);
    await fill(dialog.locator("input[name='situational']"), "-5");
    expect(await targetNumber(dialog)).toBe(48);
    // 5 + 6 + 20 = 31 either way.
    const card = await roll(page, [[100, 20], [100, outcome], [10, 5], [10, 6]]);
    expect(await damages(card)).toEqual([[31, pierce]]);
    await expect(onCard(page, card)).toContainText("Full Action");
    await expect(facts(page, card)).toHaveText(`${name} · ${type} · Pierce ${pierce}`);
    const saved = (await stored(page, "shooter")).items.find((i) => i._id === IDS.knife)!;
    expect([saved.system["carried"], saved.system["equipped"]]).toEqual([false, false]);
    const agrees = async (form: Locator) => {
      const row = form.locator("tr[data-damage-row]").first();
      await expect(row.locator("td").nth(3)).toHaveText(outcome === 25 ? "Handle Strike · Bludgeoning" : "Piercing");
      await expect(row.locator("td").nth(5)).toHaveText("31");
      await expect(row.locator("td").nth(6)).toHaveText(String(pierce));
    };
    // The shield takes the damage whatever its type: 125 − 31.
    await apply(page, buttons(page, card, "Apply Damage"), agrees);
    await expect.poll(() => body(page, "foe")).toEqual({ wounds: 102, shield: [94], effects: [], statuses: [] });
    // Unshielded, only Pierce gets through: 31 − (39 − 21) = 13; 31 < 39.
    await setShield(page, "foe", 0);
    await apply(page, buttons(page, card, "Apply Damage"), agrees);
    await expect.poll(async () => (await body(page, "foe")).wounds).toBe(wounds);
  }
});

test("M9 Frag: a hit doubles in Kill for each recipient; an untargeted miss scatters by itself, moves by hand and applies once each", async ({ foundryPage: page }) => {
  const regions = () => page.evaluate((s) => game.scenes.get(s)!.regions.contents.map((r) => (r.flags["100dos"]?.["area"] as { zone: string }).zone).sort(), SCENE);
  await setTheTable(page, { where: { foe: [10, 0], other: [11, 0] } });
  await target(page, ["foe"]);
  let dialog = await openUse(page, "shooter", IDS.frag, IDS.throwFrag);
  await expect(payload(dialog)).toHaveText("Damage · 3D10 + 9 · Pierce 12");
  await expect(dialog.locator("[data-use-area]")).toContainText("Blast 8 m · Kill 2 m");
  await fill(dialog.locator("input[name='aimRange']"), "10");
  await expect(dialog.locator("[data-use-area-recipients] tr")).toHaveText([/\(B\)\s*Kill ×2\s*0 m/, /\(C\)\s*Kill ×2\s*1 m/]);
  // 4 + 5 + 5 + 9 = 23, doubled to 46 for both, the untargeted one too.
  let card = await roll(page, [[100, 20], [10, 4], [10, 5], [10, 5]]);
  const areas = (c: Card) => onCard(page, c).locator("[data-card-area-recipient]");
  await expect(areas(card)).toHaveText([/\(B\)\s*Kill ×2 · 0 m · 46/, /\(C\)\s*Kill ×2 · 1 m · 46/]);
  expect(await regions()).toEqual(["blast", "kill"]);
  await expect(buttons(page, card, "Apply Damage")).toHaveCount(2);
  await apply(page, buttons(page, card, "Apply Damage").first());
  // Against a shield an explosive's Pierce is tripled and added (Energy
  // Shields, Explosive Damage to Shields): 46 + 12 × 3 = 82 of 125.
  await expect.poll(async () => [(await body(page, "foe")).shield, (await body(page, "other")).shield]).toEqual([[43], [125]]);
  await apply(page, buttons(page, card, "Apply Damage").last());
  await expect.poll(async () => [(await body(page, "foe")).shield, (await body(page, "other")).shield]).toEqual([[43], [43]]);

  // No target: aimed 12 m east and missed by 4 Degrees. Direction 5 is Back
  // Right (135°); 1 + 10 + 6 + 4 + 8 = 29 m, halved for a throw: 14.5. It
  // lands at (12 − 10.253, 10.253) = (1.747, 10.253), so (2, 4) is 6.3 m
  // away and (5, 4) 7.0 m: both in Blast 8, neither in Kill 2.
  await setTheTable(page, { where: { foe: [2, 4], other: [5, 4] } });
  await target(page, []);
  dialog = await openUse(page, "shooter", IDS.frag, IDS.throwFrag);
  await fill(dialog.locator("input[name='aimRange']"), "12");
  await fixDice(page, [[100, 97], [10, 7], [10, 7], [10, 7], [10, 5], [10, 1], [10, 10], [10, 6], [10, 4], [10, 8]]);
  await dialog.locator("[data-use-roll]").click();
  const landing = dialog.locator("[data-use-landing='0']");
  const caught = landing.locator("[data-use-landing-recipients] tr");
  await expect(landing).toContainText("Scatter 5 · Back Right · 1 + 10 + 6 + 4 + 8 = 14.5 m");
  await expect(caught).toHaveText([/\(B\)\s*Blast · 6.3 m · 30/, /\(C\)\s*Blast · 7 m · 30/]);
  // 2 m further south both are outside the Blast; 1 m north from the roll's
  // own landing they are 5.3 and 6.2 m away. The dice stay.
  const move = async (metres: string, bearing: string) => {
    await landing.locator("input[name='moveMetres']").fill(metres);
    await landing.locator("input[name='moveBearing']").fill(bearing);
    await landing.locator("[data-move]").click();
  };
  await move("2", "90");
  await expect(landing).toContainText("Corrected by hand");
  await expect(caught).toHaveCount(0);
  await landing.locator("[data-restore-landing]").click();
  await expect(caught).toHaveCount(2);
  await move("1", "270");
  await expect(caught).toHaveText([/\(B\)\s*Blast · 5.3 m · 30/, /\(C\)\s*Blast · 6.2 m · 30/]);
  expect(await cardsOf(page, "actionCard")).toEqual([]);
  await dialog.locator("[data-use-roll]").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await cardsOf(page, "actionCard")).length).toBe(1);
  [card] = (await cardsOf(page, "actionCard")) as [Card];
  await expect(onCard(page, card)).toContainText("1 + 10 + 6 + 4 + 8 = 14.5 m");
  await expect(onCard(page, card)).toContainText("Corrected by hand · original dice kept");
  await expect(areas(card)).toHaveText([/\(B\)\s*Blast · 5.3 m · 30/, /\(C\)\s*Blast · 6.2 m · 30/]);
  await apply(page, buttons(page, card, "Apply Damage").first());
  await apply(page, buttons(page, card, "Apply Damage").last());
  // 30 + 36 = 66 of 125, once each.
  await expect.poll(async () => [(await body(page, "foe")).shield, (await body(page, "other")).shield]).toEqual([[59], [59]]);
  expect(await regions()).toEqual(["blast", "kill"]);
});

test("Flashbang (test-only delivery): a failed Shield Eyes blinds and deafens its own recipient, whatever the damage", async ({ foundryPage: page }) => {
  const throwIt = async (override?: string) => {
    await setTheTable(page, { items: [simplifiedFlashbang()] });
    await target(page, ["foe"]);
    const dialog = await openUse(page, "shooter", IDS.flash, IDS.throwFlash);
    await fill(dialog.locator("input[name='aimRange']"), "10");
    await expect(payload(dialog)).toHaveText("Damage · 1D5 · Pierce 0");
    if (override) {
      await payload(dialog).click();
      await fill(dialog.locator("input[name='damageOverride']"), override);
    }
    return roll(page, [[100, 20], [5, 3]]);
  };
  const respond = async (card: Card, who: "foe" | "other", name: string, face: number) => {
    await press(page, buttons(page, card, name).nth(who === "foe" ? 0 : 1));
    const form = responseWindow(page);
    // Evasion 84; Shield Eyes is an AGI Test, 74.
    await expect(form.locator("[data-response-tn]")).toHaveText([name === "Evade" ? "84" : "74"]);
    await fixDice(page, [[100, face]]);
    await form.locator("[data-response-roll]").click();
    await expect(form).toHaveCount(0);
  };
  const blinded = { effects: ["Flashbanged"], statuses: ["blinded", "deafened"] };
  const clearEyed = { effects: [], statuses: [] };

  // One fails, one succeeds; then both take the 3 damage on the shield.
  let card = await throwIt();
  await respond(card, "foe", "Shield Eyes", 90);
  await respond(card, "other", "Shield Eyes", 10);
  await expect.poll(async () => (await cardsOf(page, "namedResponse")).length + (await cardsOf(page, "responseCard")).length).toBeGreaterThanOrEqual(2);
  await expect.poll(() => body(page, "foe")).toMatchObject(blinded);
  expect(await body(page, "other")).toMatchObject(clearEyed);
  await apply(page, buttons(page, card, "Apply Damage").first());
  await apply(page, buttons(page, card, "Apply Damage").last());
  await expect.poll(() => body(page, "foe")).toEqual({ wounds: 102, shield: [122], ...blinded });
  await expect.poll(() => body(page, "other")).toEqual({ wounds: 102, shield: [122], ...clearEyed });
  // Stored as Temporary for the test's three Half Actions; ended, it goes
  // and takes both statuses along.
  const [effect] = (await stored(page, "foe")).items.filter((i) => i.type === "effect");
  expect(effect).toMatchObject({ system: { active: true, deleteOnExpire: true, statuses: ["blinded", "deafened"], duration: { kind: "counted", value: 3, remaining: 3, unit: "halfAction" } } });
  await writeItem(page, "foe", effect!._id, { "system.duration.remaining": 0 });
  await expect.poll(() => body(page, "foe")).toMatchObject(clearEyed);

  // No damage at all still blinds who failed; who evaded never had to.
  card = await throwIt("0");
  await respond(card, "foe", "Shield Eyes", 90);
  await respond(card, "other", "Evade", 10);
  await expect.poll(() => body(page, "foe")).toEqual({ wounds: 102, shield: [125], ...blinded });
  expect(await body(page, "other")).toEqual({ wounds: 102, shield: [125], ...clearEyed });
});

/** Each hit's rolled damage and Pierce, from the card's snapshot. */
async function damages(card: Card): Promise<[number, number][]> {
  const { resolution } = card.flags["100dos"]!["actionCard"] as { resolution: { tests: { hits: { damage: { total: number; pierce: number } }[] }[] } };
  return resolution.tests.flatMap((t) => t.hits.map((h): [number, number] => [h.damage.total, h.damage.pierce]));
}
