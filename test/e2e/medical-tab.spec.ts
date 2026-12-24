import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { e2ePlayerUserLabel } from "./support/e2e-users.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { collectPageErrors, openPlayerClient } from "./support/second-client.js";

// Phase 18C in a live world: the Medical tab's writes. Each control writes
// its one value, refusing blank or malformed input and any value changed
// since it was shown; the Dashboard shows the same resources; the controls
// keep their episode rules and Statuses; Body Location fields write one
// field each, a destroyed part included; Effects open, toggle, add and
// delete through the ordinary Item flow; and a second client sees and
// keeps it all.

const at = (type: string, label: string, placement: string, order: number) => ({ type, label, placement, order });
// Nine locations; four legs share a label.
const CENTAUR = {
  head: at("head", "Head", "none", 0),
  torso: at("torso", "Human Torso", "none", 0),
  body: at("torso", "Horse Body", "none", 1),
  leftArm: at("arm", "Arm", "left", 0),
  rightArm: at("arm", "Arm", "right", 0),
  fl: at("leg", "Leg", "left", 0),
  fr: at("leg", "Leg", "right", 0),
  hl: at("leg", "Leg", "left", 1),
  hr: at("leg", "Leg", "right", 1),
};
const LINEUP = { str: 40, tou: 54, agi: 40, wfr: 40, wfm: 40, int: 40, per: 40, crg: 40, cha: 40, ldr: 40 };

type Source = { wounds: { value: number; temp: number }; fatigue: { value: number }; medical: { bleedout: { state: string; rate: number | null }; consciousness: { state: string; unit: string; remaining: number | null } }; bodyState: Record<string, Record<string, { condition: string; bone: string; splinted: boolean }>> };

const source = (page: Page, actorId: string) => page.evaluate((actorId) => JSON.parse(JSON.stringify(game.actors.get(actorId)!.toObject().system)) as unknown, actorId) as Promise<Source>;

async function enter(field: Locator, value: string): Promise<void> {
  await field.fill(value);
  await field.press("Tab");
}

async function setUp(page: Page, fixtureLane: number, owner: boolean) {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(
    async ({ actorId, body, lineup, playerName, owner }) => {
      const actor = game.actors.get(actorId)!;
      const player = game.users.find((u) => u.name === playerName)!;
      if (owner) await actor.update({ ownership: { default: 0, [player.id]: 3 } });
      await actor.update({ "system.wounds.value": 50 });
      const [race] = await actor.createEmbeddedDocuments("Item", [
        { name: "Centaur", type: "race", system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: null, tou: null, agi: null }, baseSize: "normal", bodyLocations: body } },
      ]);
      const race1 = race!.id;
      const medical = (location: object, extra: object = {}) => ({ enabled: true, urgent: false, treatment: "", location, ...extra });
      await actor.createEmbeddedDocuments("Item", [
        {
          name: "Arterial Bleeding From A Very Long And Unpleasantly Descriptive Wound",
          type: "effect",
          system: { active: true, medical: medical({ scope: "location", sourceItemId: race1, locationId: "leftArm" }, { urgent: true, treatment: "Tourniquet" }), duration: { kind: "counted", value: 3, unit: "round" } },
        },
        { name: "Burn", type: "effect", system: { active: true, medical: medical({ scope: "location", sourceItemId: race1, locationId: "leftArm" }) } },
        { name: "Fever", type: "effect", system: { active: false, statuses: ["stunned"], medical: medical({ scope: "wholeBody", sourceItemId: null, locationId: null }) } },
        { name: "Wing Graze", type: "effect", system: { active: true, medical: medical({ scope: "location", sourceItemId: "goneSource000001", locationId: "wing" }) } },
      ]);
      const id = (name: string) => actor.items.getName(name)!.id;
      return { race1, arterial: id("Arterial Bleeding From A Very Long And Unpleasantly Descriptive Wound"), burn: id("Burn"), fever: id("Fever"), graze: id("Wing Graze") };
    },
    { actorId, body: CENTAUR, lineup: LINEUP, playerName: e2ePlayerUserLabel(fixtureLane), owner },
  );
  return { actorId, ...ids };
}

// An owned Item's sheet window, once it has rendered.
async function itemSheet(page: Page, actorId: string, name: string): Promise<Locator> {
  let id = "";
  await expect
    .poll(async () => {
      id = await page.evaluate(({ actorId, name }) => {
        const sheet = game.actors.get(actorId)!.items.getName(name)?.sheet as unknown as { id: string; rendered: boolean } | undefined;
        return sheet?.rendered ? sheet.id : "";
      }, { actorId, name });
      return id;
    })
    .not.toBe("");
  return page.locator(`#${id}`);
}

const openMedical = async (page: Page, actorId: string, viewOnly = false) => {
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  // A view-only sheet disables every form control, its tab buttons too
  // (core's DocumentSheetV2), so there the tab is switched directly.
  if (viewOnly) {
    await page.evaluate((actorId) => (game.actors.get(actorId)!.sheet as unknown as { changeTab(tab: string, group: string): void }).changeTab("medical", "primary"), actorId);
  } else {
    await sheet.locator('[role="tab"][data-group="primary"][data-tab="medical"]').click();
  }
  const tab = sheet.locator('.tab[data-tab="medical"]');
  await expect(tab).toHaveClass(/active/);
  return { sheet, tab };
};

test("Medical writes one checked value per control, through the ordinary Item flow for Effects", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setUp(page, fixtureLane, false);
  const { actorId } = ids;
  const errors = collectPageErrors(page);
  const { sheet, tab } = await openMedical(page, actorId);
  const wounds = tab.getByRole("group", { name: "Wounds" }).getByRole("spinbutton", { name: "Current Wounds" });
  const temp = tab.getByRole("group", { name: "Wounds" }).getByRole("spinbutton", { name: "Temporary Wounds" });
  const fatigue = tab.getByRole("group", { name: "Fatigue" }).getByRole("spinbutton", { name: "Current Fatigue" });
  const dashboardWounds = sheet.locator('[data-tab="dashboard"] input[data-medical-field="system.wounds.value"]');

  // TOU 54, no Mythic TOU: 50 Wounds, a −50 death threshold; the figures
  // the rules reference starts from.
  await expect(wounds).toHaveValue("50");
  await expect(tab.locator("[data-threshold='deathThreshold'] > :last-child")).toHaveText(/^≤ [−-]50$/);
  await expect(tab.locator("[data-recovery='assistedHealing'] > :last-child")).toHaveText("5 / day");
  await expect(tab.locator("[data-medical-concern='respiration'] [data-medical-reference]")).toHaveText("Capacity: 10 Turns");

  // 1. A resource writes only itself; the Dashboard shows the same value.
  await enter(wounds, "-3");
  await expect.poll(async () => (await source(page, actorId)).wounds.value).toBe(-3);
  await expect(dashboardWounds).toHaveValue("-3");
  await expect(tab.locator("[data-medical-warnings]")).toContainText("unconsciousness");
  await enter(temp, "4");
  await expect.poll(async () => (await source(page, actorId)).wounds).toMatchObject({ value: -3, temp: 4 });

  // 2. Blank and malformed values are refused, not read as 0.
  for (const bad of ["", "1.5"]) {
    await enter(fatigue, bad);
    await expect(page.getByText("That isn't a valid value here").first()).toBeVisible();
    await expect(fatigue).toHaveValue("0");
  }
  await enter(wounds, "");
  await expect(wounds).toHaveValue("-3");
  expect((await source(page, actorId)).wounds.value).toBe(-3);

  // 3. Changed since shown (written without this view re-rendering, as
  // another window's edit lands): refused, and the stored value shown.
  await page.evaluate(async (actorId) => {
    await (game.actors.get(actorId)! as unknown as { update(data: object, options: object): Promise<unknown> }).update({ "system.wounds.value": 20 }, { render: false });
  }, actorId);
  await enter(wounds, "7");
  await expect(page.getByText("This changed since the sheet showed it").first()).toBeVisible();
  await expect(wounds).toHaveValue("20");
  expect((await source(page, actorId)).wounds.value).toBe(20);
  // The Dashboard's copy of a stale value is refused the same way.
  await page.evaluate(async (actorId) => {
    await (game.actors.get(actorId)! as unknown as { update(data: object, options: object): Promise<unknown> }).update({ "system.wounds.value": 25 }, { render: false });
  }, actorId);
  await dashboardWounds.evaluate((input: HTMLInputElement) => {
    input.value = "1";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect.poll(async () => (await source(page, actorId)).wounds.value).toBe(25);
  await expect(wounds).toHaveValue("25");

  // 4. A control's state, with its Status, reveals its labelled fields;
  // a blank rate is "default" (null), not 0.
  const bleedout = tab.getByRole("group", { name: "Bleedout" });
  await bleedout.getByRole("combobox", { name: "Bleedout" }).selectOption("active");
  await expect.poll(() => page.evaluate((actorId) => [...game.actors.get(actorId)!.statuses], actorId)).toContain("bleedingOut");
  const rate = bleedout.getByLabel("Rate");
  await enter(rate, "3");
  await expect.poll(async () => (await source(page, actorId)).medical.bleedout.rate).toBe(3);
  await enter(rate, "");
  await expect.poll(async () => (await source(page, actorId)).medical.bleedout.rate).toBeNull();
  const consciousness = tab.getByRole("group", { name: "Consciousness" });
  await consciousness.getByRole("combobox", { name: "Consciousness" }).selectOption("unconscious");
  await consciousness.getByLabel("Unit").selectOption("hour");
  await expect.poll(async () => (await source(page, actorId)).medical.consciousness).toMatchObject({ state: "unconscious", unit: "hour" });
  // Focus stays on the edited field through the re-render.
  await enter(consciousness.getByLabel("Remaining"), "2");
  await expect.poll(async () => (await source(page, actorId)).medical.consciousness.remaining).toBe(2);
  // Tab moved focus to the next field, which it keeps through the re-render.
  await expect(consciousness.getByLabel("Unit")).toBeFocused();
  await consciousness.getByRole("combobox", { name: "Consciousness" }).selectOption("conscious");
  await bleedout.getByRole("combobox", { name: "Bleedout" }).selectOption("inactive");
  await expect.poll(() => page.evaluate((actorId) => [...game.actors.get(actorId)!.statuses], actorId)).not.toContain("bleedingOut");

  // 5. Body Locations: repeated labels apart, one field per write; a
  // destroyed part stays editable; the other fields are kept.
  await expect(tab.locator("[data-medical-locations] tbody th")).toHaveText(["Head", "Human Torso", "Horse Body", "Left Arm", "Right Arm", "Leg 1", "Leg 2", "Leg 3", "Leg 4"]);
  const leftArm = tab.locator("tr[data-location='leftArm']");
  await leftArm.locator("select[data-body-field='bone']").selectOption("fracture");
  await expect.poll(async () => (await source(page, actorId)).bodyState[ids.race1]?.["leftArm"]).toEqual({ condition: "healthy", bone: "fracture", splinted: false });
  await leftArm.locator("select[data-body-field='condition']").selectOption("destroyed");
  await expect(leftArm.locator("select[data-body-field='condition']")).toBeEnabled();
  await leftArm.locator("input[data-body-field='splinted']").check();
  await expect.poll(async () => (await source(page, actorId)).bodyState[ids.race1]?.["leftArm"]).toEqual({ condition: "destroyed", bone: "fracture", splinted: true });
  await tab.locator("tr[data-location='hl'] select[data-body-field='condition']").selectOption("broken");
  await expect.poll(async () => (await source(page, actorId)).bodyState[ids.race1]?.["hl"]?.condition).toBe("broken");
  expect((await source(page, actorId)).bodyState[ids.race1]?.["fl"]).toBeUndefined();
  // By category: a Head has no Broken, bone injury or splint; a Torso
  // takes a Shatter with no limb condition, and no splint.
  const head = tab.locator("tr[data-location='head']");
  await expect(head.locator("select[data-body-field='condition'] option")).toHaveText(["Healthy", "Destroyed", "Lost"]);
  await expect(head.locator("[data-body-inapplicable]")).toHaveText(["—", "—"]);
  const torso = tab.locator("tr[data-location='torso']");
  await torso.locator("select[data-body-field='bone']").selectOption("shatter");
  await expect.poll(async () => (await source(page, actorId)).bodyState[ids.race1]?.["torso"]).toEqual({ condition: "healthy", bone: "shatter", splinted: false });
  await expect(torso.locator("[data-body-inapplicable='splinted']")).toHaveText("—");
  // A forged Broken Head is refused, and nothing written.
  await head.locator("select[data-body-field='condition']").evaluate((select: HTMLSelectElement) => {
    select.add(new Option("Broken", "broken"));
    select.value = "broken";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.getByText("That isn't a valid value here").first()).toBeVisible();
  expect((await source(page, actorId)).bodyState[ids.race1]?.["head"]).toBeUndefined();
  await expect(head.locator("select[data-body-field='condition'] option")).toHaveCount(3);
  // Lost disables the arm's bone injury and splint, keeping them; a write
  // to either is refused; Destroyed again restores them as they were.
  const leftArmCondition = leftArm.locator("select[data-body-field='condition']");
  await leftArmCondition.selectOption("lost");
  await expect(leftArm.locator("select[data-body-field='bone']")).toBeDisabled();
  await expect(leftArm.locator("select[data-body-field='bone']")).toHaveValue("fracture");
  await expect(leftArm.locator("input[data-body-field='splinted']")).toBeDisabled();
  await expect(leftArm.locator("input[data-body-field='splinted']")).toBeChecked();
  await leftArm.locator("select[data-body-field='bone']").evaluate((select: HTMLSelectElement) => {
    select.disabled = false;
    select.value = "none";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.getByText("This changed since the sheet showed it").first()).toBeVisible();
  expect((await source(page, actorId)).bodyState[ids.race1]?.["leftArm"]).toEqual({ condition: "lost", bone: "fracture", splinted: true });
  await leftArmCondition.selectOption("destroyed");
  await expect.poll(async () => (await source(page, actorId)).bodyState[ids.race1]?.["leftArm"]).toEqual({ condition: "destroyed", bone: "fracture", splinted: true });
  await expect(leftArm.locator("select[data-body-field='bone']")).toBeEnabled();
  await expect(leftArm.locator("input[data-body-field='splinted']")).toBeEnabled();
  // Combat reads the same state: Damage Resistance as before, the
  // shattered Torso still counted.
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="combat"]').click();
  await expect(sheet.locator("[data-combat-dr] tr[data-dr-location='leftArm']")).toHaveAttribute("data-dr-disabled", "destroyed");
  await expect(sheet.locator("[data-combat-dr] tr[data-dr-location='torso']")).not.toHaveAttribute("data-dr-disabled");
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="medical"]').click();
  // The two injuries on the arm link to their own Effects, not a copy.
  await expect(leftArm.locator("[data-location-injuries] button")).toHaveCount(2);
  await leftArm.locator("[data-location-injuries] button", { hasText: "Burn" }).click();
  const burnSheet = await itemSheet(page, actorId, "Burn");
  await expect(burnSheet).toBeVisible();
  await burnSheet.locator('header [data-action="close"]').click();
  // Healthy heals the arm whole in one write: Bone Injury None, splint off;
  // the broken Leg and the shattered Torso are untouched.
  const before = (await source(page, actorId)).bodyState[ids.race1]!;
  await leftArmCondition.selectOption("healthy");
  await expect.poll(async () => (await source(page, actorId)).bodyState[ids.race1]?.["leftArm"]).toEqual({ condition: "healthy", bone: "none", splinted: false });
  const after = (await source(page, actorId)).bodyState[ids.race1]!;
  expect([after["hl"], after["torso"]]).toEqual([before["hl"], before["torso"]]);
  await expect(leftArm.locator("select[data-body-field='bone']")).toHaveValue("none");
  await expect(leftArm.locator("input[data-body-field='splinted']")).not.toBeChecked();

  // 6. Urgent: listed while active; deactivated here, it leaves the list
  // and stays in the table; reactivated from the Effects tab, it returns.
  const urgent = tab.locator("[data-medical-urgent] button");
  await expect(urgent).toHaveCount(1);
  await expect(urgent).toContainText("Left Arm");
  const arterialRow = tab.locator(`tr[data-item-id='${ids.arterial}']`);
  await arterialRow.locator("input[data-action='toggleEffectActive']").uncheck();
  await expect(urgent).toHaveCount(0);
  await expect(arterialRow.locator(".depleted")).toBeVisible();
  // Fever grants Stunned: activated from the Effects tab, Medical and the
  // Actor's Statuses (which tokens show) follow.
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="effects"]').click();
  const effectsTab = sheet.locator('.tab[data-tab="effects"]');
  for (const name of ["Arterial Bleeding", "Fever"]) {
    await effectsTab.locator("tr", { hasText: name }).locator("input[data-action='toggleEffectActive']").check();
  }
  await expect.poll(() => page.evaluate((actorId) => [...game.actors.get(actorId)!.statuses], actorId)).toContain("stunned");
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="medical"]').click();
  await expect(urgent).toHaveCount(1);
  await expect(tab.locator(`tr[data-item-id='${ids.fever}'] input[data-action='toggleEffectActive']`)).toBeChecked();
  await expect(tab.locator(`tr[data-item-id='${ids.graze}'] [data-location-unavailable]`)).toBeVisible();
  // Clicking the concern opens the owned Effect.
  await urgent.click();
  const arterialSheet = await itemSheet(page, actorId, "Arterial Bleeding From A Very Long And Unpleasantly Descriptive Wound");
  await expect(arterialSheet).toBeVisible();

  // 7. Deleted while its sheet is open: the sheet closes, the row goes.
  await page.evaluate(async ({ actorId, id }) => { await game.actors.get(actorId)!.items.get(id)!.delete(); }, { actorId, id: ids.arterial });
  await expect(arterialSheet).toHaveCount(0);
  await expect(arterialRow).toHaveCount(0);
  await expect(urgent).toHaveCount(0);

  // 8. Add makes a medical Effect through the Item flow and opens it.
  await tab.locator("button[data-action='createEffect'][data-group='medical']").click();
  const created = await itemSheet(page, actorId, "New Injury");
  await expect(created).toBeVisible();
  await expect.poll(() => page.evaluate((actorId) => (game.actors.get(actorId)!.items.getName("New Injury")?.system as { medical?: { enabled: boolean } } | undefined)?.medical?.enabled, actorId)).toBe(true);
  await created.locator('header [data-action="close"]').click();
  await expect(tab.locator("[data-medical-effects] tbody tr")).toHaveCount(4);

  expect(errors).toEqual([]);
  await page.evaluate(async (actorId) => { await game.actors.get(actorId)?.delete(); }, actorId);
});

test("a second client sees and keeps Medical edits, and without ownership can't make any", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setUp(page, fixtureLane, true);
  const { actorId } = ids;
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const client = player.page;
    const errors = collectPageErrors(client);
    // Both windows open on the same Actor.
    const gm = await openMedical(page, actorId);
    let mine = await openMedical(client, actorId);
    const woundsOf = (tab: Locator) => tab.getByRole("group", { name: "Wounds" }).getByRole("spinbutton", { name: "Current Wounds" });
    await enter(woundsOf(mine.tab), "11");
    await expect(woundsOf(gm.tab)).toHaveValue("11");
    await mine.tab.locator("tr[data-location='fr'] input[data-body-field='splinted']").check();
    await expect(gm.tab.locator("tr[data-location='fr'] input[data-body-field='splinted']")).toBeChecked();
    // The GM's edit lands in the player's window too.
    await gm.tab.getByRole("group", { name: "Respiration" }).getByRole("combobox", { name: "Respiration" }).selectOption("holdingBreath");
    await expect(mine.tab.getByRole("group", { name: "Respiration" }).getByLabel("Breath Left")).toBeVisible();

    // After a reload, everything stands.
    await player.reload();
    mine = await openMedical(client, actorId);
    await expect(woundsOf(mine.tab)).toHaveValue("11");
    await expect(mine.tab.locator("tr[data-location='fr'] input[data-body-field='splinted']")).toBeChecked();
    await expect(mine.tab.getByRole("group", { name: "Respiration" }).getByRole("combobox", { name: "Respiration" })).toHaveValue("holdingBreath");
    expect(errors).toEqual([]);

    // Ownership taken away: the controls are disabled and nothing writes.
    await page.evaluate(async ({ actorId, userId }) => { await game.actors.get(actorId)!.update({ ownership: { [userId]: 2 } }); }, { actorId, userId: player.userId });
    await player.reload();
    mine = await openMedical(client, actorId, true);
    await expect(woundsOf(mine.tab)).toBeDisabled();
    await expect(mine.tab.locator("select[data-body-field]").first()).toBeDisabled();
    await expect(mine.tab.locator("select[data-medical-control]").first()).toBeDisabled();
    await mine.tab.locator("select[data-body-field='condition']").first().evaluate((select: HTMLSelectElement) => {
      select.disabled = false;
      select.value = "lost";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect((await source(page, actorId)).bodyState[ids.race1]?.["head"]).toBeUndefined();
  } finally {
    await player.close();
    await page.evaluate(async (actorId) => { await game.actors.get(actorId)?.delete(); }, actorId);
  }
});

test("Dead is core's Status: a lethal entry prompts once, Mark Dead and Revive change only that Status, and the HUD and Combat Tracker set it as in any system", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setUp(page, fixtureLane, false);
  const { actorId } = ids;
  const errors = collectPageErrors(page);
  // Core's Dead stays in the registry, first, for the token HUD.
  const registry = await page.evaluate(() => ({ defeated: CONFIG.specialStatusEffects.DEFEATED, ids: CONFIG.statusEffects.map((status) => status.id) }));
  expect(registry.defeated).toBe("dead");
  expect(registry.ids[0]).toBe("dead");
  expect(registry.ids.filter((id) => id === "dead")).toHaveLength(1);

  // Temporary Wounds and an unrelated native effect, to see kept.
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    await actor.update({ "system.wounds.temp": 4 });
    await actor.createEmbeddedDocuments("ActiveEffect", [{ name: "Blinded", img: "icons/svg/blind.svg", statuses: ["blinded"] }]);
  }, actorId);
  const { sheet, tab } = await openMedical(page, actorId);
  const wounds = tab.getByRole("group", { name: "Wounds" }).getByRole("spinbutton", { name: "Current Wounds" });
  const prompt = tab.locator("[data-medical-death-prompt]");
  const causes = prompt.locator("li:not(.dos100-button-row)");
  const warnings = tab.locator("[data-medical-warnings]");
  const bodyPart = (locationId: string, condition: string) =>
    page.evaluate(async ({ actorId, race1, locationId, condition }) => { await game.actors.get(actorId)!.update({ [`system.bodyState.${race1}.${locationId}.condition`]: condition }); }, { actorId, race1: ids.race1, locationId, condition });
  const dismiss = async () => {
    await prompt.getByRole("button", { name: "Dismiss" }).click();
    await expect(prompt).toHaveCount(0);
  };

  // 1. Alive and well: no death control at all.
  await expect(tab.locator("[data-medical-dead], [data-medical-death-prompt], [data-action='markDead'], [data-action='reviveActor']")).toHaveCount(0);

  // 2. One above the threshold (−50): nothing. At it: the prompt, carrying
  // the Wounds warning, which isn't repeated below.
  await enter(wounds, "-49");
  await expect(warnings).toContainText("unconsciousness");
  await expect(prompt).toHaveCount(0);
  await enter(wounds, "-50");
  await expect(causes).toHaveText([/^Wounds [−-]50 are at or below the death threshold \([−-]50\)\.$/]);
  await expect(prompt.getByRole("button")).toHaveText(["Mark Dead", "Dismiss"]);
  await expect(tab.getByText("death threshold")).toHaveCount(1);
  await expect(warnings).toHaveCount(0);

  // 3. Dismissed, it stays dismissed through a re-render and a reopened
  // sheet; the passive warning remains.
  await dismiss();
  await expect(warnings).toContainText("death threshold");
  await page.evaluate(async (actorId) => { await game.actors.get(actorId)!.sheet.render(); }, actorId);
  await sheet.locator('header [data-action="close"]').click();
  const reopened = await openMedical(page, actorId);
  await expect(reopened.tab.locator("[data-medical-death-prompt]")).toHaveCount(0);
  await expect(reopened.tab.locator("[data-medical-warnings]")).toContainText("death threshold");

  // 4. Cleared, then entered again: it prompts again.
  const again = reopened.tab.getByRole("group", { name: "Wounds" }).getByRole("spinbutton", { name: "Current Wounds" });
  const prompt2 = reopened.tab.locator("[data-medical-death-prompt]");
  await enter(again, "-49");
  await enter(again, "-50");
  await expect(prompt2).toHaveCount(1);
  await prompt2.getByRole("button", { name: "Dismiss" }).click();
  await expect(prompt2).toHaveCount(0);

  // 5. Every Head Lost: a new cause, alone in the prompt. Every Torso: one
  // Lost is not enough; one Lost and one Destroyed is.
  const causes2 = prompt2.locator("li:not(.dos100-button-row)");
  await bodyPart("head", "lost");
  await expect(causes2).toHaveText(["Every Head is Lost or Destroyed."]);
  await prompt2.getByRole("button", { name: "Dismiss" }).click();
  await bodyPart("torso", "lost");
  await expect(prompt2).toHaveCount(0);
  await bodyPart("body", "destroyed");
  await expect(causes2).toHaveText(["Every Torso is Lost or Destroyed."]);
  await prompt2.getByRole("button", { name: "Dismiss" }).click();

  // 6. No anatomy, no Head or Torso to have lost: nothing offered. The
  // causes cleared, so the anatomy's return enters them again. (The Race
  // also carries TOU, so the Wounds threshold may go and return with it.)
  const race = (active: boolean) => page.evaluate(async ({ actorId, race1, active }) => { await game.actors.get(actorId)!.items.get(race1)!.update({ "system.active": active }); }, { actorId, race1: ids.race1, active });
  await race(false);
  await expect(reopened.tab.locator("[data-medical-locations] tbody")).toContainText("No anatomy");
  await expect(prompt2).toHaveCount(0);
  await race(true);
  await expect(causes2.filter({ hasText: "Every Head is Lost or Destroyed." })).toHaveCount(1);
  await expect(causes2.filter({ hasText: "Every Torso is Lost or Destroyed." })).toHaveCount(1);

  // 7. Mark Dead: the Status, and nothing else. Negative and temporary
  // Wounds, the body, the controls, the injuries (active and timed) and
  // the unrelated effect stay exactly as recorded.
  const record = () => page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
    const strip = (source: Record<string, unknown>) => {
      delete source["_stats"];
      return source;
    };
    return plain({
      system: actor.toObject().system,
      items: actor.items.map((item) => strip(item.toObject())),
      effects: [...actor.effects].filter((effect) => !effect.statuses.has("dead")).map((effect) => strip(effect.toObject())),
      statuses: [...actor.statuses].filter((id) => id !== "dead").sort(),
    });
  }, actorId);
  const before = await record();
  expect(before).toMatchObject({ system: { wounds: { value: -50, temp: 4 } }, statuses: ["blinded"] });
  await prompt2.getByRole("button", { name: "Mark Dead" }).click();
  const dead2 = reopened.tab.locator("[data-medical-dead]");
  await expect(dead2.locator("strong")).toHaveText("Dead");
  await expect(prompt2).toHaveCount(0);
  expect(await page.evaluate((actorId) => game.actors.get(actorId)!.statuses.has("dead"), actorId)).toBe(true);
  expect(await record()).toEqual(before);

  // 8. Revive: the Status goes, nothing returns, and the unchanged causes
  // don't prompt again.
  await dead2.getByRole("button", { name: "Revive" }).click();
  await expect(dead2).toHaveCount(0);
  await expect(prompt2).toHaveCount(0);
  expect(await page.evaluate((actorId) => game.actors.get(actorId)!.statuses.has("dead"), actorId)).toBe(false);
  expect(await record()).toEqual(before);

  // 9. Set elsewhere (the token HUD's and a macro's call), Medical follows.
  const toggleDead = (active: boolean) => page.evaluate(async ({ actorId, active }) => { await game.actors.get(actorId)!.toggleStatusEffect("dead", { active, overlay: true }); }, { actorId, active });
  await toggleDead(true);
  await expect(dead2).toHaveCount(1);
  await toggleDead(false);
  await expect(dead2).toHaveCount(0);
  await expect(prompt2).toHaveCount(0);

  // 10. The stock Combat Tracker: core's skull handler and isDefeated, run
  // on a Combatant of this Actor. It is kept in this page's memory, its
  // update applied to its own source, because a world Combat would reach
  // every lane's clients. A combatant's own Defeated flag is not Dead; the
  // skull sets both, and clears both.
  const tracker = (step: "defeat" | "undefeat" | "skull" | "read") =>
    page.evaluate(async ({ actorId, step }) => {
      type Probe = E2ECombatantDocument & { updateSource(data: object): unknown };
      const holder = window as unknown as { e2eCombatant?: Probe };
      if (!holder.e2eCombatant) {
        const Combatant = (CONFIG as unknown as { Combatant: { documentClass: new (data: object) => Probe } }).Combatant.documentClass;
        const combatant = new Combatant({ actorId });
        combatant.update = async (data: Record<string, unknown>) => combatant.updateSource(data);
        holder.e2eCombatant = combatant;
      }
      const combatant = holder.e2eCombatant;
      if (step === "defeat") await combatant.update({ defeated: true });
      if (step === "undefeat") await combatant.update({ defeated: false });
      if (step === "skull") await ui.combat._onToggleDefeatedStatus(combatant);
      return { defeated: combatant.defeated, isDefeated: combatant.isDefeated, dead: game.actors.get(actorId)!.statuses.has("dead") };
    }, { actorId, step });
  try {
    expect(await tracker("defeat")).toEqual({ defeated: true, isDefeated: true, dead: false });
    await expect(dead2).toHaveCount(0);
    expect(await tracker("undefeat")).toEqual({ defeated: false, isDefeated: false, dead: false });
    expect(await tracker("skull")).toEqual({ defeated: true, isDefeated: true, dead: true });
    await expect(dead2).toHaveCount(1);
    expect(await tracker("skull")).toEqual({ defeated: false, isDefeated: false, dead: false });
    await expect(dead2).toHaveCount(0);
    expect(await record()).toEqual(before);
    expect(errors).toEqual([]);
  } finally {
    await page.evaluate(async (actorId) => {
      delete (window as unknown as { e2eCombatant?: unknown }).e2eCombatant;
      await game.actors.get(actorId)?.delete();
    }, actorId);
  }
});

test("open windows and independent sources: authored control-Status effects survive the control, stale grant and location edits are refused, a copied injury leaves its location", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setUp(page, fixtureLane, true);
  const { actorId } = ids;
  const errors = collectPageErrors(page);
  const notifications = page.locator("#notifications");
  const statusState = (target: Page) => target.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    const medical = (actor.system as unknown as { medical: { consciousness: { state: string } } }).medical;
    const sources: Record<string, string[]> = {};
    for (const [id, list] of actor.statusSources()) sources[id] = list.map((source) => (source.kind === "control" ? "control" : `${source.kind}:${source.label}`)).sort();
    const own: Record<string, object> = {};
    for (const effect of actor.effects) {
      if (effect.flags["100dos"]?.["statusTracker"]) continue;
      const source = effect.toObject() as { duration: { value: number | null; units: string }; system: { changes: { key: string; value: unknown }[] }; statuses: string[]; flags: Record<string, unknown> };
      own[effect.name] = { id: effect.id, duration: [source.duration.value, source.duration.units], changes: source.system.changes.map((change) => [change.key, change.value]), statuses: source.statuses, flags: Object.keys(source.flags) };
    }
    return { consciousness: medical.consciousness.state, statuses: [...actor.statuses].sort(), sources, own };
  }, actorId);

  // 1. Independent sources of Unconscious: an authored Knockout Gas effect
  // with a timer and a Change (two years, so another lane's world-time
  // advance, status-grants.spec.ts, can't expire it mid-test, as core's
  // designated GM would); a module's effect carrying only
  // Unconscious, named exactly as the Status, with nothing but its own
  // flags; and an Item granting it. Blinded is unrelated.
  const own = await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [{ name: "Sedative", type: "effect", system: { active: true, statuses: ["unconscious"], duration: { kind: "treatment" } } }]);
    const created = await actor.createEmbeddedDocuments("ActiveEffect", [
      { name: "Unconscious", img: "icons/svg/unconscious.svg", statuses: ["unconscious"], flags: { e2eModule: { applied: true } } },
      { name: "Blinded", img: "icons/svg/blind.svg", statuses: ["blinded"] },
      { name: "Knockout Gas", img: "icons/svg/poison.svg", statuses: ["unconscious"], duration: { value: 2, units: "years" }, system: { changes: [{ key: "flags.100dos.e2eGas", type: "override", value: 1 }] } },
    ]);
    return Object.fromEntries(created.map((effect) => [effect.name, effect.id]));
  }, actorId);
  const settled = {
    consciousness: "conscious",
    statuses: ["blinded", "unconscious"],
    sources: { blinded: ["manual:Blinded"], unconscious: ["item:Sedative", "manual:Knockout Gas", "manual:Unconscious"] },
    own: {
      Unconscious: { id: own["Unconscious"], changes: [], statuses: ["unconscious"], flags: ["e2eModule"] },
      Blinded: { id: own["Blinded"], changes: [], statuses: ["blinded"] },
      "Knockout Gas": { id: own["Knockout Gas"], duration: [2, "years"], changes: [["flags.100dos.e2eGas", 1]], statuses: ["unconscious"] },
    },
  };
  await expect.poll(async () => (await statusState(page)).sources["unconscious"]).toEqual(settled.sources.unconscious);
  expect(await statusState(page)).toMatchObject({ consciousness: "conscious", own: settled.own });

  // 2. Opening the sheet changes nothing. The control is recorded and
  // rested from Medical: it joins the sources, then leaves them; every
  // native effect stays as authored.
  const { tab } = await openMedical(page, actorId);
  const consciousness = tab.locator('select[data-medical-control="consciousness"]');
  await expect(consciousness).toHaveValue("conscious");
  await consciousness.selectOption("unconscious");
  await expect.poll(async () => (await statusState(page)).sources["unconscious"]).toEqual(["control", ...settled.sources.unconscious]);
  await consciousness.selectOption("conscious");
  await expect.poll(async () => (await statusState(page)).consciousness).toBe("conscious");
  expect(await statusState(page)).toMatchObject(settled);

  // 3. Recorded again, then cleared from the HUD: the control rests and
  // nothing native is deleted; the notice names what still supplies it.
  await consciousness.selectOption("unconscious");
  await expect.poll(async () => (await statusState(page)).consciousness).toBe("unconscious");
  await page.evaluate(async (actorId) => { await game.actors.get(actorId)!.toggleStatusEffect("unconscious", { active: false }); }, actorId);
  await expect(notifications).toContainText(/Unconscious remains: granted by .*Knockout Gas.*Sedative\./);
  await expect.poll(async () => (await statusState(page)).consciousness).toBe("conscious");
  expect(await statusState(page)).toMatchObject(settled);

  // 4. A fresh client loads the same.
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    expect(await statusState(player.page)).toMatchObject(settled);
  } finally {
    await player.close();
  }

  // 5. The location selector of an Effect sheet left open while the Actor
  // changed anatomy to one reusing every location id: the former limb is
  // refused; the new source's own limb is written.
  const twin = await page.evaluate(async ({ actorId, body, lineup, fever }) => {
    const actor = game.actors.get(actorId)!;
    const [race] = await actor.createEmbeddedDocuments("Item", [{ name: "Twin", type: "race", system: { active: false, baseCharacteristics: lineup, baseMythicCharacteristics: { str: null, tou: null, agi: null }, baseSize: "normal", bodyLocations: body } }]);
    await actor.items.get(fever)!.sheet.render(true);
    return race!.id;
  }, { actorId, body: CENTAUR, lineup: LINEUP, fever: ids.fever });
  const fever = await itemSheet(page, actorId, "Fever");
  await fever.locator('[data-tab="details"]').first().click();
  const location = fever.getByLabel("Location");
  await expect(location.locator(`option[value="location:${ids.race1}:hl"]`)).toHaveCount(1);
  await page.evaluate(async ({ actorId, twin }) => game.actors.get(actorId)!.items.get(twin)!.update({ "system.active": true }), { actorId, twin });
  const feverLocation = () => page.evaluate(({ actorId, fever }) => JSON.parse(JSON.stringify((game.actors.get(actorId)!.items.get(fever)!.toObject().system as { medical: { location: object } }).medical.location)) as object, { actorId, fever: ids.fever });
  await location.selectOption(`location:${ids.race1}:hl`);
  await expect(notifications).toContainText("no longer part of the character's anatomy");
  expect(await feverLocation()).toEqual({ scope: "wholeBody", sourceItemId: null, locationId: null });
  await expect(location.locator(`option[value="location:${twin}:hl"]`)).toHaveCount(1);
  await location.selectOption(`location:${twin}:hl`);
  await expect.poll(feverLocation).toEqual({ scope: "location", sourceItemId: twin, locationId: "hl" });

  // 6. The Status picker saved after another window changed the grants is
  // refused, keeping that window's grant; one saved after the Effect was
  // deleted writes nothing.
  const grants = () => page.evaluate(({ actorId, fever }) => [...(game.actors.get(actorId)!.items.get(fever)?.toObject().system as { statuses: string[] } | undefined)?.statuses ?? []], { actorId, fever: ids.fever });
  const dialog = page.locator(".application.dos100-list-editor-dialog");
  const pick = async () => {
    const at = await dialog.locator("li select").count();
    await dialog.locator('[data-action="addRow"]').click();
    await dialog.locator("li select").nth(at).selectOption({ label: "Blinded" });
  };
  await fever.locator('[data-action="editGrantedStatuses"]').click();
  await page.evaluate(async ({ actorId, fever }) => game.actors.get(actorId)!.items.get(fever)!.update({ "system.statuses": ["stunned", "deafened"] }), { actorId, fever: ids.fever });
  await pick();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(notifications).toContainText("Fever's granted Statuses changed while the picker was open");
  expect(await grants()).toEqual(["stunned", "deafened"]);
  await expect(dialog).toHaveCount(0);
  await fever.locator('[data-action="editGrantedStatuses"]').click();
  await pick();
  await page.evaluate(async ({ actorId, fever }) => game.actors.get(actorId)!.items.get(fever)!.delete(), { actorId, fever: ids.fever });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(notifications).toContainText("Fever was deleted while the picker was open");
  await expect(dialog).toHaveCount(0);

  // 7. A duplicate of the Actor keeps its injuries' locations (the same
  // anatomy keys, intentionally); an injury dropped on it from the
  // original leaves its specific location behind and says so.
  const copied = await page.evaluate(async ({ actorId, burn }) => {
    const source = game.actors.get(actorId)!;
    const copy = (await Actor.create({ ...source.toObject(), _id: undefined, name: "[E2E] Medical Copy" }))!;
    const dropped = await copy.sheet._onDropItem(new DragEvent("drop"), source.items.get(burn)!);
    const location = (item: { toObject(): Record<string, unknown> } | undefined) => JSON.parse(JSON.stringify((item!.toObject()["system"] as { medical: { location: object } }).medical.location)) as object;
    return { copyId: copy.id, duplicated: location(copy.items.get(burn)), dropped: location(dropped ?? undefined), original: location(source.items.get(burn)), burns: copy.items.filter((item) => item.name === "Burn").length };
  }, { actorId, burn: ids.burn });
  try {
    expect(copied.duplicated).toEqual({ scope: "location", sourceItemId: ids.race1, locationId: "leftArm" });
    expect(copied.original).toEqual(copied.duplicated);
    expect(copied.dropped).toEqual({ scope: "none", sourceItemId: null, locationId: null });
    expect(copied.burns).toBe(2);
    await expect(notifications).toContainText("Burn came from another character, so its Body Location was cleared");
    expect(errors).toEqual([]);
  } finally {
    await page.evaluate(async ({ actorId, copyId }) => {
      await game.actors.get(copyId)?.delete();
      await game.actors.get(actorId)?.delete();
    }, { actorId, copyId: copied.copyId });
  }
});
