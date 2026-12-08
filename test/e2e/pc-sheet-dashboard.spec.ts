import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet, rerenderPcSheet, resizePcSheet } from "./support/pc-sheet.js";
import { type Page } from "@playwright/test";

// system.dr is a keyed collection of arbitrary locations, empty by
// default — nothing assumes a humanoid shape at the schema level. This is
// a representative humanoid set for tests that
// need real DR data to render against; rightArm is destroyed to exercise
// that state. Object literal (not per-field dot-paths): a location's
// required fields (type/label/placement/order/destroyed) have their own
// schema defaults, so a dot-path dr.leftArm.value update silently backfills
// leftArm's type to the schema default ("head") instead of leaving it
// unset — passing an assertion that only checks the value text exists
// somewhere on the page, while actually miscategorizing the location.
const HUMANOID_DR = {
  head: { type: "head", label: "Head", placement: "none", order: 0, destroyed: false, value: 8, contributions: [] },
  torso: { type: "torso", label: "Torso", placement: "none", order: 0, destroyed: false, value: 12, contributions: [] },
  leftArm: { type: "arm", label: "Left Arm", placement: "left", order: 0, destroyed: false, value: 9, contributions: [] },
  rightArm: { type: "arm", label: "Right Arm", placement: "right", order: 0, destroyed: true, value: 11, contributions: [] },
  leftLeg: { type: "leg", label: "Left Leg", placement: "left", order: 0, destroyed: false, value: 9, contributions: [] },
  rightLeg: { type: "leg", label: "Right Leg", placement: "right", order: 0, destroyed: false, value: 9, contributions: [] },
};
const DR_LOCATION_IDS = Object.keys(HUMANOID_DR);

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
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: 0, tou: null, agi: null }, baseSize: "normal", bodyLocations: {} } },
      { name: "Rookie", type: "template", system: { active: true, advances: { ...none, str: 1 } } },
      {
        name: "Belt",
        type: "ability",
        system: { active: true, changes: { computed: [{ id: "belt", enabled: true, target: "str", mode: "add", formula: "5", source: { id: "", name: "" } }], conditional: [] } },
      },
    ]);
    await actor.update({ "system.characteristics.str": { creation: 10, advances: 1, temp: -3 } });
  }, actorId);

  // 30 + 10 + 5 + 5 − 3 + 5
  await expect(strButton).toHaveText("52");
  // Foundry's TooltipManager only activates on real pointer hover.
  const tooltip = page.locator("#tooltip");
  await strButton.hover();
  await expect(tooltip).toHaveClass(/active/, { timeout: 3000 });
  expect(await tooltip.locator(".dos100-tooltip-row-label").allTextContents()).toEqual([
    "Human (Base)",
    "Creation Points",
    "Rookie (Advances)",
    "Purchased Advances",
    "Temporary",
    "Belt",
  ]);
  expect((await tooltip.locator(".dos100-tooltip-row-value").allTextContents()).map(Number)).toEqual([30, 10, 5, 5, -3, 5]);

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
  await expect(strButton).toHaveText("47");
  const after = await page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    return { ledger: (actor.system["xp"] as { ledger: unknown[] }).ledger.length, stored: actor.toObject().system["characteristics"] as Record<string, object> };
  }, actorId);
  expect(after.ledger).toBe(ledgerBefore);
  expect(after.stored["str"]).toEqual({ creation: 10, advances: 1, temp: -3 });
});

test("Initiative, Luck, Wounds and Fatigue derive their maxima while current values stay as entered, and all six Damage Resistance locations render", async ({
  foundryPage: page,
  fixtureLane,
}) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const ids = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];
    const lineup = Object.fromEntries(ids.map((id) => [id, id === "tou" ? 50 : id === "agi" ? 45 : 30]));
    await actor.createEmbeddedDocuments("Item", [
      { name: "Spartan", type: "race", system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: null, tou: 2, agi: 3 }, baseSize: "normal", bodyLocations: {} } },
      {
        name: "Hardy",
        type: "ability",
        system: { active: true, changes: { computed: [{ id: "hardy", enabled: true, target: "wounds", mode: "add", formula: "2", source: { id: "", name: "" } }], conditional: [] } },
      },
    ]);
  }, actorId);
  await updateActor(page, actorId, {
    "system.luck": { value: 2, purchased: 2, burnt: 1 },
    "system.wounds": { value: 66, temp: 0, upgrades: 1 },
    "system.fatigue": { value: 1 },
    "system.dr": HUMANOID_DR,
  });
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);

  // AGI mod 4 + half Mythic AGI 1 − 5 for one Fatigue level.
  await expect(sheet.getByRole("group", { name: "Initiative" })).toContainText("+0");

  // 6 + 2 purchased − 1 burnt.
  const luckGroup = sheet.getByRole("group", { name: "Luck" });
  await expect(luckGroup.locator('input[name="system.luck.value"]')).toHaveValue("2");
  await expect(luckGroup).toContainText("7");

  // 40 + 2 × (5 + 2) + 10 per upgrade + 2.
  const woundsGroup = sheet.getByRole("group", { name: "Wounds" });
  await expect(woundsGroup.locator('input[name="system.wounds.value"]')).toHaveValue("66");
  await expect(woundsGroup).toContainText("66");

  const fatigueGroup = sheet.getByRole("group", { name: "Fatigue" });
  await expect(fatigueGroup.locator('input[name="system.fatigue.value"]')).toHaveValue("1");
  await expect(fatigueGroup).toContainText("10");

  // Disabling the Ability lowers the maximum below current Wounds; nothing
  // heals or trims current Wounds to fit.
  await page.evaluate(async (actorId) => {
    await game.actors.get(actorId)!.items.getName("Hardy")!.update({ "system.active": false });
  }, actorId);
  await expect(woundsGroup).toContainText("64");
  await expect(woundsGroup.locator('input[name="system.wounds.value"]')).toHaveValue("66");
  const stored = await page.evaluate((actorId) => game.actors.get(actorId)!.toObject().system["wounds"], actorId);
  expect(stored).toEqual({ value: 66, temp: 0, upgrades: 1 });

  for (const [id, location] of Object.entries(HUMANOID_DR)) {
    await expect(sheet.locator(`[data-dr-location-id="${id}"]`)).toHaveText(String(location.value));
  }

  // Left/right pairs land in the same category cell, sorted left before
  // right — not one column per location.
  const armCategory = sheet.locator('[data-dr-location-id="leftArm"]').locator("..");
  const armLocationIds = await armCategory
    .locator("[data-dr-location-id]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-dr-location-id")));
  expect(armLocationIds).toEqual(["leftArm", "rightArm"]);

  // Destroyed locations stay visible (never deleted) but read struck out.
  await expect(sheet.locator('[data-dr-location-id="rightArm"]')).toHaveClass(/destroyed/);
  await expect(sheet.locator('[data-dr-location-id="leftArm"]')).not.toHaveClass(/destroyed/);

  // WING and TAIL have no locations in this seed data — their category
  // cells shouldn't render at all.
  const drSection = sheet.locator(".pc-dashboard-dr-movement-row");
  await expect(drSection).not.toContainText("Wing");
  await expect(drSection).not.toContainText("Tail");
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

test("only active Effects appear in the active-Effects Dashboard region", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId);
    if (!actor) throw new Error(`Fixture actor ${actorId} not found.`);
    await actor.createEmbeddedDocuments("Item", [
      { name: "[E2E] Active Effect", type: "effect", system: { active: true } },
      { name: "[E2E] Inactive Effect", type: "effect", system: { active: false } },
    ]);
  }, actorId);
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);

  const effectsList = sheet.locator(".pc-dashboard-effects-list");
  await expect(effectsList.locator("li")).toHaveCount(1);
  await expect(effectsList).toContainText("[E2E] Active Effect");
  await expect(effectsList).not.toContainText("[E2E] Inactive Effect");
});

test("Dashboard remains usable, without overlap or overflow, at representative sheet widths", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  // DR is empty by default now — seed it so the DR/Movement row (whose
  // content, not just presence, matters for overflow testing) has
  // something to actually wrap/overflow-check against.
  await updateActor(page, actorId, { "system.dr": HUMANOID_DR });
  const sheetId = await openPcSheet(page, actorId);
  const sheet = page.locator(`#${sheetId}`);
  const dashboard = sheet.locator(".pc-dashboard");

  // Characteristic tile order (data-characteristic-id sequence) is not
  // checked per-width here: resizing only affects layout/CSS
  // (setPosition()), never DOM order, and that exact assertion is already
  // proven once by the lightweight tier's "all ten Characteristics render
  // in order..." (test/browser/pc-sheet-dashboard.spec.ts) — re-asserting
  // an already-covered, width-invariant fact 3 more times added no
  // coverage. DR-location presence/visibility and the overflow measurement
  // stay at every width: unlike tile order, they interact with the same
  // auto-fit/minmax responsive grid flagged below as capable of behaving
  // differently as columns reflow.
  const widths = [1000, 720, 360];
  for (const width of widths) {
    await resizePcSheet(page, sheetId, width);

    await expect(sheet.locator("[data-dr-location-id]")).toHaveCount(DR_LOCATION_IDS.length);
    for (const id of DR_LOCATION_IDS) {
      await expect(sheet.locator(`[data-dr-location-id="${id}"]`)).toBeVisible();
    }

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

    // Was previously guarded by `width === 900`, which never matches any
    // value in `widths` — this alignment check has never actually run.
    // Found while reviewing this test for this pass; fixed alongside it
    // since it's a one-line correction directly in the code being touched.
    if (width === 1000) {
      const tops = await sheet
        .locator("[data-characteristic-id]")
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
    }
  }
});
