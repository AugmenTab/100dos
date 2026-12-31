import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet, rerenderPcSheet, resizePcSheet } from "./support/pc-sheet.js";
import { type Page } from "@playwright/test";
import { fixDice } from "./support/attack-fixture.js";
import { SYSTEM_ID } from "./support/constants.js";

// Damage Resistance is derived from the selected Race's Body Locations
// (arbitrary keys; nothing assumes a humanoid shape), Toughness and worn
// Armor. This is a representative humanoid anatomy for tests that need
// real DR to render against.
const HUMANOID_BODY = {
  head: { type: "head", label: "Head", placement: "none", order: 0 },
  torso: { type: "torso", label: "Torso", placement: "none", order: 0 },
  leftArm: { type: "arm", label: "Left Arm", placement: "left", order: 0 },
  rightArm: { type: "arm", label: "Right Arm", placement: "right", order: 0 },
  leftLeg: { type: "leg", label: "Left Leg", placement: "left", order: 0 },
  rightLeg: { type: "leg", label: "Right Leg", placement: "right", order: 0 },
};
const DR_LOCATION_IDS = Object.keys(HUMANOID_BODY);

async function updateActor(page: Page, actorId: string, data: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    async ({ actorId, data }) => {
      const actor = game.actors.get(actorId);
      if (!actor) throw new Error(`Fixture actor ${actorId} not found.`);
      await actor.update(data);
    },
    { actorId, data },
  );
}

test("Characteristics derive from composition, creation, advances, temp and Changes, explain themselves in order, and read as unavailable without a profile", async ({
  foundryPage: page,
  fixtureLane,
}) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  const strButton = sheet.locator('[data-characteristic-id="str"] button');

  // No Race or Soldier Type: an incomplete character, not ten zeroes.
  await expect(strButton).toHaveText("—");
  await expect(sheet.getByRole("group", { name: "Mythic", exact: true })).toHaveCount(0);

  const ledgerBefore = await page.evaluate((actorId) => (game.actors.get(actorId)!.system["xp"] as { ledger: unknown[] }).ledger.length, actorId);
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, 30]));
    const none = Object.fromEntries(Object.keys(lineup).map((id) => [id, 0]));
    await actor.createEmbeddedDocuments("Item", [
      {
        name: "Human",
        type: "race",
        system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: 0, tou: null, agi: null }, baseSize: "normal", bodyLocations: {}, advances: { ...none, str: 1 } },
      },
      { name: "Rookie", type: "template", system: { active: true, advances: { ...none, str: 1 } } },
      {
        name: "Belt",
        type: "ability",
        system: { active: true, changes: { computed: [{ id: "belt", enabled: true, target: "str", mode: "add", formula: "5", source: { id: "", name: "" } }], conditional: [] } },
      },
    ]);
    await actor.update({ "system.characteristics.str": { creation: 10, advances: 1, temp: -3 } });
  }, actorId);

  // 30 + 10 + 5 + 5 + 5 − 3 + 5
  await expect(strButton).toHaveText("57");
  // Foundry's TooltipManager only activates on real pointer hover.
  const tooltip = page.locator("#tooltip");
  await strButton.hover();
  await expect(tooltip).toHaveClass(/active/, { timeout: 3000 });
  expect(await tooltip.locator(".dos100-tooltip-row-label").allTextContents()).toEqual([
    "Human (Base)",
    "Creation Points",
    "Human (Advances)",
    "Rookie (Advances)",
    "Purchased Advances",
    "Temporary",
    "Belt",
  ]);
  expect((await tooltip.locator(".dos100-tooltip-row-value").allTextContents()).map(Number)).toEqual([30, 10, 5, 5, 5, -3, 5]);

  // The pips are the applied count from every source, and say which.
  const pips = sheet.locator('[data-characteristic-id="str"] .pc-dashboard-characteristic-pips');
  await expect(pips.locator(".filled")).toHaveCount(3);
  await pips.hover();
  await expect(tooltip).toContainText("Strength Advancements");
  expect(await tooltip.locator(".dos100-tooltip-row-label").allTextContents()).toEqual(["Race: Human", "Template: Rookie", "Purchased Advances"]);
  expect((await tooltip.locator(".dos100-tooltip-row-value").allTextContents()).map(Number)).toEqual([1, 1, 1]);

  // Mythic STR of 0 is a real value; the absent axes read as a dash.
  const mythic = sheet.getByRole("group", { name: "Mythic", exact: true });
  await expect(mythic).toContainText("+0");
  await expect(mythic).toContainText("—");

  // Deactivating the Template takes its advance away; nothing was charged,
  // and nothing derived is stored.
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    await actor.items.getName("Rookie")!.update({ "system.active": false });
  }, actorId);
  await expect(strButton).toHaveText("52");
  await expect(pips.locator(".filled")).toHaveCount(2);
  const after = await page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    return { ledger: (actor.system["xp"] as { ledger: unknown[] }).ledger.length, stored: actor.toObject().system["characteristics"] as Record<string, object> };
  }, actorId);
  expect(after.ledger).toBe(ledgerBefore);
  expect(after.stored["str"]).toEqual({ creation: 10, advances: 1, temp: -3 });
});

test("Initiative, Perceptive Range, Luck, Wounds and Fatigue show derived values while current values stay as entered; Damage Resistance derives off the Dashboard", async ({
  foundryPage: page,
  fixtureLane,
}) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const { raceId, vestId } = await page.evaluate(async (body) => {
    const actor = game.actors.get(body.actorId)!;
    const ids = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];
    const lineup = Object.fromEntries(ids.map((id) => [id, id === "tou" ? 50 : id === "agi" ? 45 : 30]));
    await actor.createEmbeddedDocuments("Item", [
      { name: "Spartan", type: "race", system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: null, tou: 2, agi: 3 }, baseSize: "normal", bodyLocations: body.locations } },
      {
        name: "Hardy",
        type: "ability",
        system: { active: true, changes: { computed: [{ id: "hardy", enabled: true, target: "wounds", mode: "add", formula: "2", source: { id: "", name: "" } }], conditional: [] } },
      },
      // A malformed formula: ignored, and said so on the Dashboard.
      {
        name: "Broken",
        type: "ability",
        system: { active: true, changes: { computed: [{ id: "broken", enabled: true, target: "wounds", mode: "add", formula: "2 +", source: { id: "", name: "" } }], conditional: [] } },
      },
      {
        name: "Vest",
        type: "armor",
        system: {
          equipped: true,
          protection: {
            chest: { location: { type: "torso", label: "Chest", placement: "none", order: 0 }, rating: { piercing: 12, slashing: 18, bludgeoning: 9 }, permutationHardpoints: 0 },
            // This body has no wing: the region protects nothing, visibly.
            wing: { location: { type: "wing", label: "Wing", placement: "left", order: 0 }, rating: { piercing: 4, slashing: 4, bludgeoning: 4 }, permutationHardpoints: 0 },
          },
        },
      },
    ]);
    // By name: the documents a create returns aren't the identity contract.
    return { raceId: actor.items.getName("Spartan")!.id, vestId: actor.items.getName("Vest")!.id };
  }, { actorId, locations: HUMANOID_BODY });
  await updateActor(page, actorId, {
    "system.luck": { value: 2, purchased: 2, burnt: 1 },
    "system.wounds": { value: 66, temp: 0, upgrades: 1 },
    "system.fatigue": { value: 1 },
    [`system.bodyState.${raceId}`]: { rightArm: { condition: "destroyed", bone: "none", splinted: false } },
  });
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);

  // What the preparation couldn't use is named on the Dashboard, with the
  // owning Item and target, rather than silently ignored.
  const notices = sheet.locator("[data-derivation-notices]");
  await expect(notices).toBeVisible();
  await expect(notices).toHaveAttribute("data-tooltip-html", /Broken.{0,20}Change to wounds/);
  await expect(notices).toHaveAttribute("data-tooltip-html", /Vest.{0,20}region Wing matches no Body Location/);

  // Beside Movement now: AGI mod 4 + half Mythic AGI 1 − 5 for one
  // Fatigue level; Perceptive Range 2 × PER 30.
  const secondary = sheet.locator(".pc-dashboard-secondary-row");
  await expect(secondary.getByRole("group", { name: "Initiative" })).toContainText("+0");
  await expect(secondary.getByRole("group", { name: "Perceptive Range" })).toContainText("60 m");

  // Initiative's d10 posts 1d10 + this Actor's Initiative at once, as this
  // Actor, and writes nothing to it. Unfatigued first, so it adds a 5.
  await updateActor(page, actorId, { "system.fatigue": { value: 0 } });
  const initiative = secondary.getByRole("group", { name: "Initiative" });
  await expect(initiative).toContainText("+5");
  const posted = () => page.evaluate(({ actorId, systemId }) => game.messages.contents.flatMap((m) => {
    const flag = (m.flags[systemId] as { initiativeCard?: { actorUuid: string } } | undefined)?.initiativeCard;
    return flag?.actorUuid === `Actor.${actorId}` ? [{ id: m.id!, speaker: m.speaker.actor, rolls: (m.rolls as unknown as { formula: string; total: number; dice: { results: { result: number }[] }[] }[]).map((r) => [r.formula, r.dice[0]!.results[0]!.result, r.total]) }] : [];
  }), { actorId, systemId: SYSTEM_ID });
  const actorData = () => page.evaluate((id) => JSON.stringify(game.actors.get(id)!.toObject()), actorId);
  const before = await actorData();
  await page.evaluate(() => game.settings.set("core", "messageMode", "public"));
  await fixDice(page, [[10, 7]]);
  await initiative.getByRole("button", { name: "Roll Initiative" }).click();
  await expect.poll(async () => (await posted()).length).toBe(1);
  const [card] = await posted();
  expect(card).toMatchObject({ speaker: actorId, rolls: [["1d10 + 5", 7, 12]] });
  await page.evaluate(() => ui.sidebar.changeTab("chat", "primary"));
  await expect(page.locator(`#chat [data-message-id="${card!.id}"] .dos100-test-card-score > div`)).toHaveText([/Roll\s*7/, /Modifier\s*\+5/, /Total\s*12/]);
  expect(await actorData()).toBe(before);
  await page.evaluate(async (id) => {
    const holder = window as unknown as { originalUniform?: () => number };
    if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
    await game.messages.get(id)!.delete();
  }, card!.id);
  await updateActor(page, actorId, { "system.fatigue": { value: 1 } });

  // 6 + 2 purchased − 1 burnt.
  const luckGroup = sheet.getByRole("group", { name: "Luck" });
  await expect(luckGroup.locator('input[name="system.luck.value"]')).toHaveValue("2");
  await expect(luckGroup).toContainText("7");

  // 40 + 2 × (5 + 2) + 10 per upgrade + 2.
  const woundsGroup = sheet.getByRole("group", { name: "Wounds" });
  await expect(woundsGroup.locator('input[data-medical-field="system.wounds.value"]')).toHaveValue("66");
  await expect(woundsGroup).toContainText("66");

  const fatigueGroup = sheet.getByRole("group", { name: "Fatigue" });
  await expect(fatigueGroup.locator('input[data-medical-field="system.fatigue.value"]')).toHaveValue("1");
  await expect(fatigueGroup).toContainText("10");

  // Disabling the Ability lowers the maximum below current Wounds; nothing
  // heals or trims current Wounds to fit.
  await page.evaluate(async (actorId) => {
    await game.actors.get(actorId)!.items.getName("Hardy")!.update({ "system.active": false });
  }, actorId);
  await expect(woundsGroup).toContainText("64");
  await expect(woundsGroup.locator('input[data-medical-field="system.wounds.value"]')).toHaveValue("66");
  const stored = await page.evaluate((actorId) => game.actors.get(actorId)!.toObject().system["wounds"], actorId);
  expect(stored).toEqual({ value: 66, temp: 0, upgrades: 1 });

  // Damage Resistance is no longer on the Dashboard (the Combat tab will
  // show all three types per location), but it still derives, with its
  // diagnostics (the Vest's unfitted Wing, above) still on the Dashboard.
  await expect(sheet.locator("[data-dr-location-id]")).toHaveCount(0);
  await expect(sheet.getByRole("region", { name: "Damage Resistance" })).toHaveCount(0);
  type Track = { value: number | null };
  type Location = { value: number | null; condition: string; operational: boolean; piercing: Track; slashing: Track; bludgeoning: Track; armorSources: { label: string }[] };
  const dr = () => page.evaluate((actorId) => game.actors.get(actorId)!.system["dr"] as Record<string, Location>, actorId);

  // TOU mod 5 + Mythic TOU 2 everywhere; the Vest's 12/18/9 on the torso
  // gives 19/25/16, Universal 16. The destroyed arm has no figure.
  const initial = await dr();
  expect(Object.fromEntries(Object.entries(initial).map(([id, location]) => [id, location.value]))).toEqual({
    head: 7,
    torso: 16,
    leftArm: 7,
    rightArm: null,
    leftLeg: 7,
    rightLeg: 7,
  });
  expect([initial["torso"]!.piercing.value, initial["torso"]!.slashing.value, initial["torso"]!.bludgeoning.value]).toEqual([19, 25, 16]);
  expect(initial["torso"]!.armorSources.map((source) => source.label)).toEqual(["Vest (Chest)"]);
  expect([initial["rightArm"]!.condition, initial["rightArm"]!.operational, initial["leftArm"]!.condition, initial["leftArm"]!.operational]).toEqual(["destroyed", false, "healthy", true]);

  // Editing the region, then taking the Vest off, change the torso alone.
  await page.evaluate(async ({ actorId, vestId }) => {
    await game.actors.get(actorId)!.items.get(vestId)!.update({ "system.protection.chest.rating.bludgeoning": 14 });
  }, { actorId, vestId });
  await expect.poll(async () => (await dr())["torso"]!.value).toBe(19);
  await page.evaluate(async ({ actorId, vestId }) => {
    await game.actors.get(actorId)!.items.get(vestId)!.update({ "system.equipped": false });
  }, { actorId, vestId });
  await expect.poll(async () => (await dr())["torso"]!.value).toBe(7);
  expect((await dr())["head"]!.value).toBe(7);

  // The location's condition is authored data: it survives every
  // preparation, unrecorded locations stay unwritten, and nothing derived
  // is stored.
  const storedBody = await page.evaluate((actorId) => {
    const system = game.actors.get(actorId)!.toObject().system as Record<string, unknown>;
    return { bodyState: system["bodyState"], dr: system["dr"] };
  }, actorId);
  expect(storedBody).toEqual({ bodyState: { [raceId]: { rightArm: { condition: "destroyed", bone: "none", splinted: false } } }, dr: undefined });
  // The anatomy is exactly the Race's: no invented wing or tail.
  expect(Object.keys(await dr()).sort()).toEqual([...DR_LOCATION_IDS].sort());
});

test("pinning an Ability surfaces it as a quick-use control that delegates to the existing Action-use path", async ({
  foundryPage: page,
  fixtureLane,
}) => {
  const { actorId, itemId } = await resetFixtures(page, fixtureLane);
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);

  await expect(sheet.locator(".pc-dashboard-quick-use-item")).toHaveCount(0);

  await page.evaluate(
    async ({ actorId, itemId }) => {
      const actor = game.actors.get(actorId);
      const item = actor?.items.get(itemId);
      if (!item) throw new Error(`Fixture ability ${itemId} not found.`);
      await item.update({
        "system.actions.pinned": true,
        "system.actions.items": {
          action1: {
            id: "action1",
            name: "Test Action",
            activation: { type: "free", cost: null },
            uses: { per: "encounter", value: 1, max: 1, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
          },
        },
      });
    },
    { actorId, itemId },
  );
  await rerenderPcSheet(page, actorId);

  const control = sheet.locator(".pc-dashboard-quick-use-item");
  await expect(control).toHaveCount(1);
  await expect(control).toHaveAttribute("aria-label", "[E2E] Ability");

  await control.click();

  await expect
    .poll(async () =>
      page.evaluate(
        ({ actorId, itemId }) => {
          const actor = game.actors.get(actorId);
          const item = actor?.items.get(itemId);
          const items = item?.system.actions as { items: Record<string, { uses: { value: number } }> };
          return items?.items.action1?.uses.value;
        },
        { actorId, itemId },
      ),
    )
    .toBe(0);
});

test("a pinned child of an inactive granting Item stays visible but can't be used, and spends nothing", async ({
  foundryPage: page,
  fixtureLane,
}) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const { harnessId, drillId } = await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [
      { name: "Harness", type: "armor", system: { equipped: false } },
      {
        name: "Drill",
        type: "ability",
        system: {
          active: true,
          actions: {
            pinned: true,
            items: {
              go: {
                id: "go",
                name: "Go",
                activation: { type: "free", cost: null },
                uses: { per: "encounter", value: 1, max: 1, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
              },
            },
          },
        },
      },
    ]);
    const harness = actor.items.getName("Harness")!;
    const drill = actor.items.getName("Drill")!;
    // A reciprocal child grant: the Drill follows the Harness's activation.
    await harness.update({ [`flags.${game.system.id}.childItemIds`]: [drill.id] });
    await drill.update({ [`flags.${game.system.id}.grantedBy`]: harness.id });
    return { harnessId: harness.id!, drillId: drill.id! };
  }, actorId);
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  const uses = () =>
    page.evaluate(({ actorId, drillId }) => {
      const actions = game.actors.get(actorId)!.items.get(drillId)!.system.actions as { items: Record<string, { uses: { value: number } }> };
      return actions.items["go"]!.uses.value;
    }, { actorId, drillId });

  // Pinned, so still shown, but reads unavailable and says why; the
  // Harness isn't worn, so using it is refused.
  const control = sheet.locator(".pc-dashboard-quick-use-item");
  await expect(control).toHaveCount(1);
  await expect(control).toHaveAttribute("data-unavailable", "");
  await expect(control).toHaveAttribute("data-tooltip", /Not available now/);
  await control.click();
  await expect(page.locator("#notifications")).toContainText("Not available now");
  expect(await uses()).toBe(1);

  // Wearing the Harness makes the same control available, and it spends
  // the use.
  await page.evaluate(async ({ actorId, harnessId }) => {
    await game.actors.get(actorId)!.items.get(harnessId)!.update({ "system.equipped": true });
  }, { actorId, harnessId });
  await expect(sheet.locator(".pc-dashboard-quick-use-item")).not.toHaveAttribute("data-unavailable");
  await sheet.locator(".pc-dashboard-quick-use-item").click();
  await expect.poll(uses).toBe(0);
});

test("pinned Skills and pinned Educations render as two separate alphabetized clusters, not merged, in the Dashboard's Pinned Skills & Educations region", async ({
  foundryPage: page,
  fixtureLane,
}) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await expect(sheet.locator(".pc-dashboard-pinned-skills .pc-dashboard-empty-state")).toBeVisible();

  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId);
    await actor?.update({
      "system.skills": {
        pilotGround: {
          name: "Pilot (Ground)",
          difficulty: "advanced",
          type: ["fieldcraft"],
          training: "plus10",
          characteristic: "agi",
          characteristics: ["agi"],
          value: 62,
          pinned: true,
          description: "",
          contributions: [],
        },
        athletics: {
          name: "Athletics",
          difficulty: "basic",
          type: ["movement"],
          training: "none",
          characteristic: "agi",
          characteristics: ["agi"],
          value: 30,
          pinned: true,
          description: "",
          contributions: [],
        },
      },
      "system.educations": {
        engineering: {
          name: "Engineering",
          difficulty: "advanced",
          training: "plus10",
          selected: "int",
          options: ["int"],
          value: 55,
          pinned: true,
          description: "",
          contributions: [],
        },
      },
    });
  }, actorId);
  await rerenderPcSheet(page, actorId);

  await expect(sheet.locator(".pc-dashboard-pinned-skills .pc-dashboard-empty-state")).toHaveCount(0);

  const lists = sheet.locator(".pc-dashboard-pinned-skills-list");
  await expect(lists).toHaveCount(2);
  await expect(lists.nth(0).locator("li")).toHaveText(["Athletics", "Pilot (Ground)"]);
  await expect(lists.nth(1).locator("li")).toHaveText(["Engineering"]);
});

test("only effectively active Effects appear in the active-Effects Dashboard region, and a pinned Effect still toggles", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId);
    if (!actor) throw new Error(`Fixture actor ${actorId} not found.`);
    await actor.createEmbeddedDocuments("Item", [
      { name: "[E2E] Active Effect", type: "effect", system: { active: true } },
      { name: "[E2E] Inactive Effect", type: "effect", system: { active: false } },
      { name: "[E2E] Stim Pack", type: "ability", system: { active: false } },
      // On by its own flag, but granted by the inactive Stim Pack; pinned.
      { name: "[E2E] Stimmed", type: "effect", system: { active: true, actions: { pinned: true, items: {} } } },
    ]);
    const parent = actor.items.getName("[E2E] Stim Pack")!;
    const child = actor.items.getName("[E2E] Stimmed")!;
    await parent.update({ [`flags.${game.system.id}.childItemIds`]: [child.id] });
    await child.update({ [`flags.${game.system.id}.grantedBy`]: parent.id });
  }, actorId);
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);

  const effectsList = sheet.locator(".pc-dashboard-effects-list");
  await expect(effectsList.locator("li")).toHaveCount(1);
  await expect(effectsList).toContainText("[E2E] Active Effect");
  await expect(effectsList).not.toContainText("[E2E] Inactive Effect");
  await expect(effectsList).not.toContainText("[E2E] Stimmed");

  // Its pinned control toggles its own switch while the Ability holds it
  // off, and says so: what is chosen, and what a click does.
  const stimmed = sheet.locator('.pc-dashboard-quick-use-item[aria-label^="[E2E] Stimmed"]');
  const says = async (text: string) => {
    await expect(stimmed).toHaveAttribute("aria-label", text);
    await expect(stimmed).toHaveAttribute("data-tooltip", text);
  };
  const stimPack = (active: boolean) => page.evaluate(async ({ actorId, active }) => { await game.actors.get(actorId)!.items.getName("[E2E] Stim Pack")!.update({ "system.active": active }); }, { actorId, active });
  const enabled = "[E2E] Stimmed: Enabled, suppressed by [E2E] Stim Pack. Click to keep off when [E2E] Stim Pack returns.";
  await says(enabled);
  await expect(stimmed.locator("img")).toHaveClass("suppressed");
  await stimmed.click();
  await expect
    .poll(() => page.evaluate((actorId) => (game.actors.get(actorId)!.items.getName("[E2E] Stimmed")!.system as unknown as { active: boolean }).active, actorId))
    .toBe(false);

  await says("[E2E] Stimmed: Disabled, and [E2E] Stim Pack, which grants it, is off. Click to enable when [E2E] Stim Pack returns.");
  await expect(stimmed.locator("img")).toHaveClass("depleted");

  // Kept off when the Ability returns; clicked again while it is off, on.
  await stimPack(true);
  await says("[E2E] Stimmed: Disabled. Click to enable.");
  await expect(effectsList.locator("li")).toHaveCount(1);
  await stimPack(false);
  await stimmed.click();
  await says(enabled);
  await stimPack(true);
  await expect(effectsList.locator("li")).toHaveCount(2);
  await expect(effectsList).toContainText("[E2E] Stimmed");
  await expect(stimmed).not.toHaveAttribute("data-unavailable");
});

test("Rest asks first, then applies one day's healing, daily Action uses and positive-Recharge shields once; Cancel changes nothing", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const strike = "restaction000001";
  await page.evaluate(async ({ actorId, strike }) => {
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, id === "tou" ? 50 : 30]));
    const pool = (per: string, value: number, max: number, formula = "") => ({ actions: { uses: { per, value, max, formula } } });
    const action = {
      id: strike,
      name: "Strike",
      type: "other",
      range: { type: "none" },
      activation: { type: "full", cost: null },
      uses: { per: "day", value: 0, max: 2, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
    };
    const shield = (stacking: string, integrity: number, rechargeRate: number) => ({ energyShield: { stacking, integrity, rechargeDelay: 0, rechargeRate } });
    await actor.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: null, tou: null, agi: null }, baseSize: "normal", bodyLocations: {} } },
      // Its maximum (3) comes from its formula, which is all the sheet edits.
      { name: "Daily", type: "ability", system: { active: true, ...pool("day", 0, 0, "@tou.mod - 2") } },
      { name: "Hourly", type: "ability", system: { active: true, ...pool("hour", 1, 2) } },
      { name: "Battery", type: "ability", system: { active: true, ...pool("charges", 0, 4) } },
      // An individual Action's own daily pool (the Item's shared pool unused).
      { name: "Fighter", type: "ability", system: { active: true, actions: { items: { [strike]: action } } } },
      { name: "Harness", type: "gear", system: { equipped: true, energyShield: { stacking: "exclusive", integrity: 50, rechargeDelay: 2, rechargeRate: 5 } } },
      { name: "Decaying", type: "trait", system: { active: true, ...shield("overshieldOnly", 8, -1) } },
      { name: "Booster", type: "trait", system: { active: true, ...shield("overshieldOnly", 12, 2) } },
      { name: "Spent", type: "trait", system: { active: true, ...shield("overshieldOnly", 6, 0) } },
    ]);
    await game.dos100.energyShields.settled(actor);
  }, { actorId, strike });
  // Sets Wounds, the Strike's uses and each shield's Integrity directly.
  const seed = (values: { wounds?: number; daily?: number; strike?: number; shields?: Record<string, number> }) =>
    page.evaluate(async ({ actorId, strike, values }) => {
      const actor = game.actors.get(actorId)!;
      const update: Record<string, unknown> = {};
      if (values.wounds !== undefined) update["system.wounds.value"] = values.wounds;
      for (const [name, integrity] of Object.entries(values.shields ?? {})) update[`system.energyShields.sources.${actor.items.getName(name)!.id}`] = { integrity, remainingDelay: 1 };
      if (Object.keys(update).length > 0) await actor.update(update);
      if (values.daily !== undefined) await actor.items.getName("Daily")!.update({ "system.actions.uses.value": values.daily });
      if (values.strike !== undefined) await actor.items.getName("Fighter")!.update({ [`system.actions.items.${strike}.uses.value`]: values.strike });
    }, { actorId, strike, values });
  await seed({ wounds: 10, shields: { Harness: 20, Decaying: 3, Booster: 4, Spent: 1 } });
  const read = () =>
    page.evaluate(({ actorId, strike }) => {
      const actor = game.actors.get(actorId)!;
      const uses = (name: string) => (actor.items.getName(name)!.system as unknown as { actions: { uses: { value: number } } }).actions.uses.value;
      const shields = (actor.toObject().system as unknown as { energyShields: { sources: Record<string, { integrity: number }> } }).energyShields.sources;
      const integrity = (name: string) => shields[actor.items.getName(name)!.id]?.integrity;
      const fighter = actor.items.getName("Fighter")!.system as unknown as { actions: { items: Record<string, { uses: { value: number } }> } };
      return {
        wounds: (actor.system as unknown as { wounds: { value: number } }).wounds.value,
        daily: uses("Daily"),
        hourly: uses("Hourly"),
        battery: uses("Battery"),
        strike: fighter.actions.items[strike]!.uses.value,
        harness: integrity("Harness"),
        decaying: integrity("Decaying"),
        booster: integrity("Booster"),
        spent: integrity("Spent"),
      };
    }, { actorId, strike });
  const before = { wounds: 10, daily: 0, hourly: 1, battery: 0, strike: 0, harness: 20, decaying: 3, booster: 4, spent: 1 };
  await expect.poll(read).toEqual(before);

  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  const dialog = page.locator("[data-rest-dialog]");
  // Each healing option shows its daily amount: 1 natural, TOU mod 5 assisted.
  await sheet.getByRole("button", { name: "Rest", exact: true }).click();
  const healing = dialog.getByRole("combobox", { name: "Healing" });
  await expect(healing.locator("option")).toHaveText(["Natural Healing (+1 Wounds)", "Assisted Healing (+5 Wounds)"]);
  await expect(healing).toHaveValue("natural");
  await expect(dialog.getByRole("checkbox", { name: "Restore Action Charges" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "Recharge Energy Shields" })).toBeChecked();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await read()).toEqual(before);

  // Assisted, everything restored: once, within maximums. The positive
  // Overshield refills; zero and negative Rates stay as they are.
  await sheet.getByRole("button", { name: "Rest", exact: true }).click();
  await healing.selectOption("assisted");
  await dialog.getByRole("button", { name: "Rest", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const rested = { wounds: 15, daily: 3, hourly: 2, battery: 0, strike: 2, harness: 50, decaying: 3, booster: 12, spent: 1 };
  await expect.poll(read).toEqual(rested);

  // Each restoration alone. Shields only: the Action pools stay spent.
  const rest = async (options: { actions: boolean; shields: boolean }) => {
    await sheet.getByRole("button", { name: "Rest", exact: true }).click();
    await dialog.getByRole("checkbox", { name: "Restore Action Charges" }).setChecked(options.actions);
    await dialog.getByRole("checkbox", { name: "Recharge Energy Shields" }).setChecked(options.shields);
    await dialog.getByRole("button", { name: "Rest", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  await seed({ daily: 1, strike: 0, shields: { Harness: 20, Booster: 4 } });
  await rest({ actions: false, shields: true });
  await expect.poll(read).toEqual({ ...rested, wounds: 16, daily: 1, strike: 0 });
  // Actions only: the shields stay depleted.
  await seed({ shields: { Harness: 20, Booster: 4 } });
  await rest({ actions: true, shields: false });
  await expect.poll(read).toEqual({ ...rested, wounds: 17, harness: 20, booster: 4 });
  // Neither: healing alone.
  await seed({ daily: 1 });
  await rest({ actions: false, shields: false });
  await expect.poll(read).toEqual({ ...rested, wounds: 18, daily: 1, harness: 20, booster: 4 });

  // The manual refresh keeps its own rule: every nonzero Rate, decaying
  // sources included; zero still untouched.
  await sheet.locator('.pc-dashboard [data-action="refreshEnergyShields"]').click();
  await expect.poll(read).toEqual({ ...rested, wounds: 18, daily: 1, decaying: 8 });

  // Rest decides eligibility at its turn in the shield lane. With a shield
  // write held at the executor, Rest queues behind it; meanwhile the
  // Booster turns decaying and the Spent cell starts recharging. On release
  // Rest refills the Spent cell and leaves the Booster as it is.
  await seed({ shields: { Harness: 20, Booster: 4 } });
  const ids = await page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    return { harness: actor.items.getName("Harness")!.id, decaying: actor.items.getName("Decaying")!.id };
  }, actorId);
  try {
    await page.evaluate(() => {
      const gate = window as unknown as { __arrived?: boolean; __release?: () => void };
      gate.__arrived = false;
      const held = new Promise<void>((resolve) => (gate.__release = resolve));
      game.dos100.energyShields.testing.setCommitBarrier(async () => {
        if (gate.__arrived) return;
        gate.__arrived = true;
        await held;
      });
    });
    const outcomes = page.evaluate(async ({ actorId, ids }) => {
      const actor = game.actors.get(actorId)!;
      const held = game.dos100.energyShields.manage(actor, { shownPrimary: ids.harness, primary: null, edits: [{ itemId: ids.decaying, field: "integrity", from: 8, to: 7 }] });
      await new Promise<void>((resolve) => {
        const wait = () => ((window as unknown as { __arrived?: boolean }).__arrived ? resolve() : setTimeout(wait, 10));
        wait();
      });
      const rest = game.dos100.energyShields.rest(actor);
      (window as unknown as { __restQueued?: boolean }).__restQueued = true;
      return Promise.all([held, rest]);
    }, { actorId, ids });
    await page.waitForFunction(() => (window as unknown as { __restQueued?: boolean }).__restQueued === true);
    await page.evaluate(async (actorId) => {
      const actor = game.actors.get(actorId)!;
      await actor.items.getName("Booster")!.update({ "system.energyShield.rechargeRate": -2 });
      await actor.items.getName("Spent")!.update({ "system.energyShield.rechargeRate": 3 });
    }, actorId);
    await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
    expect(await outcomes).toEqual(["applied", "applied"]);
    await page.evaluate((actorId) => game.dos100.energyShields.settled(game.actors.get(actorId)!), actorId);
    await expect.poll(read).toEqual({ ...rested, wounds: 18, daily: 1, decaying: 7, booster: 4, spent: 6 });
  } finally {
    await page.evaluate(() => game.dos100.energyShields.testing.setCommitBarrier(null)).catch(() => {});
  }
});

test("Dashboard remains usable, without overlap or overflow, at representative sheet widths", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  // Populated enough to stress the rows that wrap: Mythic joins the
  // resource row, flight with Sprint widens Movement, and a malformed
  // Change puts the calculation-problems line beside the name.
  await page.evaluate(async ({ actorId, locations }) => {
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, 30]));
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: 1, tou: 1, agi: 1 }, baseSize: "normal", bodyLocations: locations } },
      {
        name: "Broken",
        type: "ability",
        system: { active: true, changes: { computed: [{ id: "broken", enabled: true, target: "wounds", mode: "add", formula: "2 +", source: { id: "", name: "" } }], conditional: [] } },
      },
    ]);
    const speed = { formula: "" };
    await actor.update({ "system.movement.base.sprint": { formula: "20" }, "system.movement.fly": { half: speed, full: speed, charge: speed, run: speed, sprint: { formula: "40" } } });
  }, { actorId, locations: HUMANOID_BODY });
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  const dashboard = sheet.locator(".pc-dashboard");

  // Characteristic tile order (data-characteristic-id sequence) is not
  // checked per-width here: resizing only affects layout/CSS
  // (setPosition()), never DOM order, and that exact assertion is already
  // proven once by the lightweight tier's "all ten Characteristics render
  // in order..." (test/browser/pc-sheet-dashboard.spec.ts). The secondary
  // statistics and the overflow measurement stay at every width: they wrap
  // as the window narrows.
  const widths = [1000, 720, 360];
  for (const width of widths) {
    await resizePcSheet(page, sheetId, width);

    for (const name of ["Mythic", "Wounds", "Fatigue", "Luck", "Initiative", "Perceptive Range"]) {
      await expect(sheet.getByRole("group", { name, exact: true })).toBeVisible();
    }
    await expect(sheet.getByRole("region", { name: "Movement" })).toBeVisible();
    await expect(sheet.locator("[data-derivation-notices]")).toBeVisible();
    // Combined values (Movement's speeds) stay on one line, never wrapped.
    const speeds = sheet.getByRole("region", { name: "Movement" }).locator("> div > div > span:last-child").first();
    expect(await speeds.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(30);

    // .pc-dashboard-characteristics-grid uses `repeat(auto-fit, minmax(4rem,
    // max-content))` + `justify-content: space-between` — a combination
    // that can round a column's computed width down by a couple of px
    // relative to its actual (fractional) content width. Confirmed via
    // direct measurement at 720px: the TEMP+input modifier row is the
    // offender, and the input itself renders at exactly its intended
    // 2.35rem — nothing is actually oversized, it's sub-pixel Grid
    // rounding. Tolerating a few px here rather than restructuring the
    // Characteristics grid's sizing strategy, which is its own concept and
    // was deliberately left out of the Dashboard's CSS cleanup pass.
    const overflow = await dashboard.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(4);

    if (width === 1000) {
      const tops = await sheet
        .locator("[data-characteristic-id]")
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
      // At the default width each statistics row is a single line: the
      // four resources share one, Movement/Initiative/Perceptive Range
      // the next, and the notice sits beside the name.
      for (const row of [".pc-dashboard-resources", ".pc-dashboard-secondary-row"]) {
        const rowTops = await sheet.locator(`${row} > *`).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
        expect(new Set(rowTops).size).toBe(1);
      }
      const nameTop = await sheet.locator(".pc-dashboard-name-xp > h1").evaluate((el) => el.getBoundingClientRect().bottom);
      const noticeTop = await sheet.locator("[data-derivation-notices]").evaluate((el) => el.getBoundingClientRect().top);
      expect(noticeTop).toBeLessThan(nameTop);
    }
  }
});
