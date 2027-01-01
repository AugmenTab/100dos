// Lightweight-tier Dashboard tests: template output against hand-built
// contexts shaped like PcActorSheet._prepareContext(). What the context
// computes privately (which Effects are effectively active, which pinned
// Items are available, alphabetized pins) is proven in live Foundry or by
// the context builders' own unit tests (quick-use-context.test.ts), not
// here.
import { expect, test } from "@playwright/test";
import { type DamageResistanceLocation } from "../../src/module/damage-resistance.js";
import { buildDashboardContext } from "./support/dashboard-context.js";
import { renderFragment, renderPage } from "./support/render.js";

const CHARACTERISTIC_IDS = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];

const render = (context: Record<string, unknown>) => renderPage("actors/pc/dashboard.hbs", context, { wrapperClass: "pc-sheet-body", partials: ["actors/pc/shared/movement.hbs", "actors/pc/shared/resources.hbs"] });

test("Dashboard renders identity, resources, Movement, Initiative, Perceptive Range and empty pinned sections, and no Damage Resistance", async ({
  page,
}) => {
  // The original test's trailing name-fill-and-persist check is not
  // reproduced here — that's Foundry form-submit persistence, and it's
  // already independently covered by system-smoke.spec.ts's "PC name
  // persists through the sheet" test.
  const context = buildDashboardContext({
    actor: {
      system: {
        initiative: { value: 4, contributions: [{ label: "Agility modifier", value: 4 }] },
        perceptiveRange: { value: 70, contributions: [{ label: "2 × Perception", value: 70 }] },
      },
    },
  });
  await page.setContent(render(context));

  await expect(page.locator(".pc-dashboard-portrait")).toBeVisible();
  await expect(page.locator('input[name="name"]')).toHaveValue("[Browser] PC");
  await expect(page.locator("[data-composition-select]")).toHaveCount(2);

  const luckGroup = page.getByRole("group", { name: "Luck" });
  await expect(luckGroup.locator('input[name="system.luck.value"]')).toHaveValue("0");
  const woundsGroup = page.getByRole("group", { name: "Wounds" });
  // The shared resources (shared/resources.hbs): unnamed, so the form never
  // resubmits them, each with the value it shows to check against.
  await expect(woundsGroup.locator('input[data-medical-field="system.wounds.value"]')).toHaveValue("0");
  await expect(woundsGroup.locator('input[data-medical-field="system.wounds.value"]')).toHaveAttribute("data-shown", "0");
  await expect(woundsGroup.locator('input[data-medical-field="system.wounds.temp"]')).toHaveValue("0");
  await expect(page.getByRole("group", { name: "Fatigue" }).locator('input[data-medical-field="system.fatigue.value"]')).toHaveValue("0");
  await expect(page.locator('input[name^="system.wounds"], input[name^="system.fatigue"]')).toHaveCount(0);
  await expect(woundsGroup.locator('input[data-medical-field="system.wounds.value"]')).toHaveAttribute("id", /-dashboard-wounds-value$/);

  // The resource row holds only resources; Initiative and Perceptive Range
  // sit with Movement.
  const resources = page.locator(".pc-dashboard-resources");
  await expect(resources.getByRole("group", { name: "Initiative" })).toHaveCount(0);
  const secondary = page.locator(".pc-dashboard-secondary-row");
  await expect(secondary.locator("> *")).toHaveCount(3);
  await expect(secondary.getByRole("region", { name: "Movement" })).toBeVisible();
  const initiative = secondary.getByRole("group", { name: "Initiative" });
  await expect(initiative).toContainText("+4");
  // Initiative rolls from its header's d10 control alone, the system's roll
  // glyph; the header itself isn't a control. All three headers share one
  // height.
  const roll = initiative.getByRole("button", { name: "Roll Initiative" });
  await expect(roll).toHaveClass(/icon-button/);
  await expect(roll).toBeEnabled();
  await expect(roll).toHaveAttribute("data-action", "rollInitiative");
  await expect(roll).not.toHaveAttribute("data-tooltip");
  await expect(roll.locator("i")).toHaveClass(/fa-dice-d10/);
  await expect(initiative.locator("h3")).not.toHaveAttribute("role");
  const headerHeights = await secondary.locator("> * > h3").evaluateAll((headers) => headers.map((h) => h.getBoundingClientRect().height));
  expect(new Set(headerHeights).size).toBe(1);
  const range = secondary.getByRole("group", { name: "Perceptive Range" });
  await expect(range).toContainText("70 m");
  const rangeTooltip = await range.locator("[data-tooltip-html]").getAttribute("data-tooltip-html");
  for (const text of ["Perceptive Range", "70 m", "2 × Perception"]) expect(rangeTooltip).toContain(text);

  // Damage Resistance moved to the Combat tab: no table, no locations.
  await expect(page.getByRole("region", { name: "Damage Resistance" })).toHaveCount(0);
  await expect(page.locator("[data-dr-location-id]")).toHaveCount(0);

  await expect(page.locator(".pc-dashboard-quick-use .pc-dashboard-empty-state")).toBeVisible();
  await expect(page.locator(".pc-dashboard-pinned-skills .pc-dashboard-empty-state")).toBeVisible();
  await expect(page.locator(".pc-dashboard-effects .pc-dashboard-empty-state")).toBeVisible();
});

test("all ten Characteristics render in order with accessible names, editable temporary modifiers, and an advancement breakdown", async ({
  page,
}) => {
  // The original test's temp-input fill-and-persist check is not
  // reproduced here — that's Foundry form-submit persistence.
  const characteristics = Object.fromEntries(
    CHARACTERISTIC_IDS.map((id) => [
      id,
      id === "agi"
        ? {
            available: "present",
            value: 55,
            temp: 0,
            advancement: 5,
            contributions: [],
            advancementContributions: [
              { label: "Race: Spartan", value: 2 },
              { label: "Soldier Type: ODST", value: 1 },
              { label: "Template: Veteran", value: 2 },
              { label: "Purchased Advances", value: 1 },
              { label: "Advancement cap", value: -1 },
            ],
          }
        : { available: "present", value: 40, temp: 0, advancement: 0, contributions: [], advancementContributions: [] },
    ]),
  );
  await page.setContent(render(buildDashboardContext({ actor: { system: { characteristics } } } as Parameters<typeof buildDashboardContext>[0])));

  const tiles = page.locator("[data-characteristic-id]");
  await expect(tiles).toHaveCount(CHARACTERISTIC_IDS.length);
  const tileIds = await tiles.evaluateAll((els) => els.map((el) => el.getAttribute("data-characteristic-id")));
  expect(tileIds).toEqual(CHARACTERISTIC_IDS);

  for (const id of CHARACTERISTIC_IDS) {
    const tile = page.locator(`[data-characteristic-id="${id}"]`);
    await expect(tile).toHaveAttribute("role", "group");
    await expect(tile).toHaveAttribute("aria-label", /.+/);
    await expect(tile.locator(`input[name="system.characteristics.${id}.temp"]`)).toBeEnabled();
  }

  // The pips show the applied count, and the breakdown names each kind of
  // source, the purchases and the cap, in that order.
  const pips = page.locator('[data-characteristic-id="agi"] .pc-dashboard-characteristic-pips');
  await expect(pips.locator(".filled")).toHaveCount(5);
  const breakdown = await pips.getAttribute("data-tooltip-html");
  expect(breakdown).toContain("Agility Advancements");
  expect(breakdown).toContain("5/5");
  const order = ["Race: Spartan", "Soldier Type: ODST", "Template: Veteran", "Purchased Advances", "Advancement cap"].map((label) => breakdown!.indexOf(label));
  expect(order.every((index, i) => index > -1 && (i === 0 || index > order[i - 1]!))).toBe(true);

  await page.setViewportSize({ width: 900, height: 2000 });
  const boxes = await tiles.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  expect(new Set(boxes).size).toBe(1);

  // Narrower, two rows of five rather than one stranded, and every Temp
  // field stays inside its card.
  await page.setViewportSize({ width: 700, height: 2000 });
  const cards = await tiles.evaluateAll((els) =>
    els.map((el) => {
      const card = el.getBoundingClientRect();
      const parts = Array.from(el.querySelectorAll(".pc-dashboard-characteristic-modifier > *"), (part) => part.getBoundingClientRect());
      return { top: card.top, inside: parts.every((part) => part.left >= card.left && part.right <= card.right) };
    }),
  );
  expect(cards.filter((card) => card.top === cards[0]!.top)).toHaveLength(5);
  expect(cards.every((card) => card.inside)).toBe(true);
});

test("the sensory mode is chosen beside Perceptive Range, only with one to choose, on the same line at the default width", async ({ page }) => {
  await page.setContent(render(buildDashboardContext()));
  await expect(page.locator("[data-sense-select]")).toHaveCount(0);

  const sensoryModes = [
    { value: "", label: "Ordinary Vision", selected: false },
    { value: "helmet.visr", label: "VISR (Mjolnir Mark VI Helmet, Command Network Variant)", selected: true },
  ];
  await page.setViewportSize({ width: 966, height: 1200 });
  await page.setContent(render(buildDashboardContext({ sensoryModes })));
  const row = page.locator(".pc-dashboard-secondary-row");
  const mode = row.getByRole("combobox", { name: "Sensory Mode" });
  await expect(mode.locator("option")).toHaveText(sensoryModes.map((option) => option.label));
  await expect(mode).toHaveValue("helmet.visr");
  await expect(mode).not.toHaveAttribute("name");
  await expect(row.locator("> *")).toHaveCount(4);
  const tops = await row.locator("> *").evaluateAll((boxes) => boxes.map((box) => box.getBoundingClientRect().top));
  expect(new Set(tops).size).toBe(1);

  for (const width of [966, 686, 400]) {
    await page.setViewportSize({ width, height: 1200 });
    const overflow = await row.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, `at ${width}`).toBeLessThanOrEqual(1);
  }
});

test("calculation problems show as one compact line beside the name with each in its tooltip, and nothing when there are none", async ({ page }) => {
  const notices = ["A Change to str has a formula that cannot be read", "The Vest region Wing matches no Body Location"];
  await page.setContent(render(buildDashboardContext({ derivationNotices: notices })));
  // Only the icon and the count show; the phrase is its accessible name.
  const line = page.locator(".pc-dashboard-name-xp [data-derivation-notices]");
  await expect(line).toHaveText("(2)");
  await expect(line.locator("i.fa-triangle-exclamation")).toHaveCount(1);
  await expect(line).toHaveAttribute("aria-label", "Calculation Problems (2)");
  // The tooltip lists each problem as a bullet.
  const tooltip = await line.getAttribute("data-tooltip-html");
  expect(tooltip).toContain("Calculation Problems");
  for (const notice of notices) expect(tooltip).toContain(`<li>${notice}</li>`);

  await page.setContent(render(buildDashboardContext()));
  await expect(page.locator("[data-derivation-notices]")).toHaveCount(0);
});

test("unavailable values read as a dash that says why: a Characteristic, Initiative, Perceptive Range, and an absent Mythic axis", async ({ page }) => {
  const characteristics = Object.fromEntries(
    CHARACTERISTIC_IDS.map((id) => [
      id,
      {
        available: id === "str" ? "incomplete" : id === "ldr" ? "absent" : "present",
        value: id === "str" || id === "ldr" ? null : 40,
        temp: 3,
        advancement: 0,
        advancementContributions: [],
        contributions: [],
      },
    ]),
  );
  const context = buildDashboardContext({
    actor: {
      system: {
        characteristics,
        initiative: { value: null, contributions: [] },
        perceptiveRange: { value: null, contributions: [] },
        mythicCharacteristics: { str: { value: 0, contributions: [] }, tou: null, agi: { value: 2, contributions: [] } },
      },
    },
  } as Parameters<typeof buildDashboardContext>[0]);
  await page.setContent(render(context));

  const str = page.locator('[data-characteristic-id="str"] button');
  await expect(str).toHaveText("—");
  await expect(str).toHaveAttribute("data-tooltip", /Base Characteristics/);
  await expect(str).toBeDisabled();
  await expect(page.locator('[data-characteristic-id="tou"] button')).toHaveText("40");
  // A Characteristic with a value is its Test control; one without has none.
  const tou = page.locator('[data-characteristic-id="tou"] button');
  await expect(tou).toHaveAttribute("data-action", "rollTest");
  await expect(tou).toHaveAttribute("data-test-kind", "characteristic");
  await expect(tou).toHaveAttribute("data-test-id", "tou");
  await expect(tou).toHaveAttribute("aria-description", /Shift \+ Click/);
  await expect(str).not.toHaveAttribute("data-action", /.*/);
  // An intentionally absent Characteristic says so, not "missing", and has
  // no Test or temporary adjustment; its stored temp isn't submitted.
  const ldr = page.locator('[data-characteristic-id="ldr"]');
  await expect(ldr.locator("button")).toHaveText("—");
  await expect(ldr.locator("button")).toBeDisabled();
  await expect(ldr.locator("button")).toHaveAttribute("data-tooltip", "This character doesn't have Leadership.");
  await expect(ldr.locator('input[name="system.characteristics.ldr.temp"]')).toHaveCount(0);
  await expect(ldr.locator("input")).toBeDisabled();
  await expect(page.locator('[data-characteristic-id="tou"] input[name="system.characteristics.tou.temp"]')).toBeEnabled();

  for (const name of ["Initiative", "Perceptive Range"]) {
    const value = page.getByRole("group", { name }).locator(".large-value > span");
    await expect(value).toHaveText("—");
    await expect(value).toHaveAttribute("data-tooltip", /Characteristic/);
  }

  const mythic = page.getByRole("group", { name: "Mythic", exact: true });
  await expect(mythic.locator("> div > div > span:last-child")).toHaveText(["+0", "—", "+2"]);
});

test("Energy Shields join the resource row only while a source protects: the primary's figures, the Overshield beside it, and no primary when only Overshields protect", async ({ page }) => {
  const stat = (value: number, label: string) => ({ value, contributions: [{ label, value }] });
  const primary = {
    itemId: "armor", name: "Mjolnir Shield", img: "", role: "primary" as const, stacking: "exclusive" as const, integrity: 45,
    maximum: stat(100, "Mjolnir Shield (Base)"), rechargeDelay: stat(2, "Mjolnir Shield (Base)"), remainingDelay: 1, rechargeRate: stat(-5, "Mjolnir Shield (Base)"),
  };
  const halo = {
    itemId: "halo", name: "Halo", img: "", role: "overshield" as const, stacking: "stackable" as const, integrity: 20,
    maximum: stat(25, "Halo (Base)"), rechargeDelay: stat(0, "Halo (Base)"), remainingDelay: 0, rechargeRate: stat(5, "Halo (Base)"),
  };
  const resources = page.locator(".pc-dashboard-resources");
  const shields = page.getByRole("group", { name: "Energy Shields" });

  await page.setContent(render(buildDashboardContext()));
  await expect(shields).toHaveCount(0);
  await expect(resources.locator("> .simple-stat-table")).toHaveCount(3);

  await page.setContent(render(buildDashboardContext({
    energyShields: {
      primary: { itemId: "armor", name: primary.name, integrity: 45, maximum: primary.maximum, rechargeDelay: primary.rechargeDelay, remainingDelay: 1, rechargeRate: primary.rechargeRate },
      overshield: { value: 20, max: 25 },
      sources: [primary, halo],
    },
  })));
  await expect(resources.locator("> .simple-stat-table")).toHaveCount(4);
  // Not a named form field (the sheet's form would resubmit a stale
  // value); it carries the source and the value shown for its handler.
  const integrity = shields.locator("input[data-shield-integrity]");
  await expect(integrity).toHaveValue("45");
  await expect(integrity).toHaveAttribute("data-shield-integrity", "armor");
  await expect(integrity).toHaveAttribute("data-shown", "45");
  await expect(integrity).not.toHaveAttribute("name", /./);
  await expect(shields.getByRole("spinbutton", { name: "Mjolnir Shield Integrity" })).toBeVisible();
  await expect(shields.locator("[data-overshield]")).toHaveText("(+20)");
  await expect(shields.locator("[data-overshield]")).toHaveAttribute("data-tooltip", /20 \/ 25/);
  await expect(shields).toContainText("1 / 2");
  await expect(shields).toContainText("-5");
  await expect(shields.getByRole("button", { name: "Refresh Energy Shields" })).toHaveAttribute("data-action", "refreshEnergyShields");
  await expect(shields.getByRole("button", { name: "Manage Energy Shields" })).toHaveAttribute("data-action", "manageEnergyShields");
  // Manage, then Refresh, as on Combat.
  expect(await shields.locator("button[data-action$='EnergyShields']").evaluateAll((els) => els.map((el) => el.getAttribute("data-action")))).toEqual(["manageEnergyShields", "refreshEnergyShields"]);
  // Its controls keep to the header's line: every resource header is one height.
  const resourceHeaderHeights = await resources.locator("> .simple-stat-table > h3").evaluateAll((headers) => headers.map((h) => h.getBoundingClientRect().height));
  expect(new Set(resourceHeaderHeights).size).toBe(1);
  const header = await shields.locator("h3 [data-tooltip-html]").getAttribute("data-tooltip-html");
  for (const text of ["Mjolnir Shield (Primary)", "45 / 100", "1 / 2", "-5", "Halo (Overshield)", "20 / 25", "0 / 0", "+5"]) expect(header).toContain(text);
  const maxTooltip = await shields.locator("span[data-tooltip-html]", { hasText: "100" }).first().getAttribute("data-tooltip-html");
  expect(maxTooltip).toContain("Mjolnir Shield (Base)");
  await expect(shields.locator(".eyebrow-label")).toHaveText(["Integrity", "Delay", "Recharge"]);

  // Beside Mythic there's room for Integrity only; the header tooltip
  // still carries each source's delay and Rate.
  await page.setContent(render(buildDashboardContext({
    actor: { system: { mythicCharacteristics: { str: { value: 2, contributions: [] } } } },
    energyShields: {
      primary: { itemId: "armor", name: primary.name, integrity: 45, maximum: primary.maximum, rechargeDelay: primary.rechargeDelay, remainingDelay: 1, rechargeRate: primary.rechargeRate },
      overshield: null,
      sources: [primary],
    },
  } as Parameters<typeof buildDashboardContext>[0])));
  await expect(resources.locator("> .simple-stat-table")).toHaveCount(5);
  await expect(shields.locator(".eyebrow-label")).toHaveText(["Integrity"]);
  await expect(shields.locator("[data-overshield]")).toHaveCount(0);
  expect(await shields.locator("h3 [data-tooltip-html]").getAttribute("data-tooltip-html")).toContain("1 / 2");

  await page.setContent(render(buildDashboardContext({ energyShields: { primary: null, overshield: { value: 20, max: 25 }, sources: [halo] } })));
  await expect(shields.locator("[data-no-primary-shield]")).toHaveText("No Primary");
  await expect(shields.locator("input")).toHaveCount(0);
  await expect(shields.locator("[data-overshield]")).toHaveText("(+20)");
});

test("land Movement shows decimal speeds, and ordinary swimming as prepared Half / Full with their own tooltips, unavailable as a dash", async ({ page }) => {
  const speed = (value: number | null, label = "") => ({ value, contributions: label ? [{ label, value: value ?? 0 }] : [] });
  const movement = (swimHalf: number | null, swimFull: number | null) => ({
    mode: "land",
    base: {
      half: speed(4.256),
      full: speed(8),
      charge: speed(8.5),
      run: speed(12.1),
      climb: speed(3.75),
      jump: speed(0),
      leap: speed(0),
      // Half is its own derivation (here an authored 2.5), never Full ÷ 2.
      swim: { half: speed(swimHalf, "Authored formula"), full: speed(swimFull, "Strength modifier") },
      sprint: null,
    },
  });
  await page.setContent(render(buildDashboardContext({ actor: { system: { movement: movement(2.5, 5) } } } as Parameters<typeof buildDashboardContext>[0])));

  const movementSection = page.getByRole("region", { name: "Movement" });
  const speedRow = movementSection.locator('[data-tooltip-html*="Half"]').first().locator("..");
  await expect(speedRow).toHaveText("4.26 / 8 / 8.5 / 12.1");
  await expect(movementSection.locator('[data-tooltip-html*=">Climb<"]')).toHaveText("3.75");

  const swim = movementSection.locator('[data-tooltip-html*="Swim (Half)"]').locator("..");
  await expect(swim).toHaveText("2.5 / 5");
  expect(await swim.locator("> span").first().getAttribute("data-tooltip-html")).toContain("Authored formula");
  expect(await swim.locator("> span").last().getAttribute("data-tooltip-html")).toContain("Strength modifier");

  // Unresolved is a dash, distinct from a genuine 0.
  await page.setContent(render(buildDashboardContext({ actor: { system: { movement: movement(0, null) } } } as Parameters<typeof buildDashboardContext>[0])));
  await expect(page.getByRole("region", { name: "Movement" }).locator('[data-tooltip-html*="Swim (Half)"]').locator("..")).toHaveText("0 / —");
});

test("the mode selector offers the available modes and shows the current one, which the table follows", async ({ page }) => {
  const speed = (value: number) => ({ value, contributions: [] });
  const fly = { half: speed(12), full: speed(24), charge: speed(36), run: speed(72), sprint: speed(40) };
  const context = buildDashboardContext({
    movementModeOptions: [
      { value: "land", label: "Land" },
      { value: "fly", label: "Fly" },
    ],
    actor: { system: { movement: { mode: "fly", fly } } },
  } as Parameters<typeof buildDashboardContext>[0]);
  await page.setContent(render(context));

  const select = page.getByRole("combobox", { name: "Movement Mode" });
  await expect(select).toHaveValue("fly");
  await expect(select.locator("option")).toHaveText(["Land", "Fly"]);
  await expect(page.getByRole("region", { name: "Movement" }).locator('[data-tooltip-html*="Sprint"]')).toHaveText("40");
});

test("pinned Quick Use Items stay listed when unavailable, read disabled or suppressed, and say why", async ({ page }) => {
  const quickUseItems = [
    { id: "a", name: "Grenade Toss", img: "icons/svg/item-bag.svg", unavailable: false, suppressed: false, tooltip: "Grenade Toss", label: "Grenade Toss" },
    { id: "b", name: "Drill", img: "icons/svg/item-bag.svg", unavailable: true, tooltip: "Drill: Not available now, because it or the Item that grants it isn't active.", suppressed: false, label: "Drill" },
    { id: "c", name: "Stimmed", img: "icons/svg/item-bag.svg", unavailable: true, suppressed: true, tooltip: "Stimmed: Enabled, suppressed by Stim Pack.", label: "Stimmed: Enabled, suppressed by Stim Pack." },
  ];
  await page.setContent(render(buildDashboardContext({ quickUseItems })));

  const controls = page.locator(".pc-dashboard-quick-use-item");
  await expect(controls).toHaveCount(3);
  await expect(controls.nth(0)).not.toHaveAttribute("data-unavailable");
  await expect(controls.nth(0).locator("img")).not.toHaveClass(/depleted/);
  await expect(controls.nth(1)).toHaveAttribute("data-unavailable", "");
  await expect(controls.nth(1)).toHaveAttribute("data-tooltip", /Not available now/);
  await expect(controls.nth(1).locator("img")).toHaveClass(/depleted/);
  await expect(controls.nth(1)).toHaveAttribute("aria-description", /Not available now/);
  // Suppressed looks apart, and its name says all of it, once.
  await expect(controls.nth(2).locator("img")).toHaveClass("suppressed");
  await expect(controls.nth(2)).toHaveAttribute("aria-label", "Stimmed: Enabled, suppressed by Stim Pack.");
  await expect(controls.nth(2)).not.toHaveAttribute("aria-description");
  // Still a button: an Effect's toggle must stay clickable, and an Action
  // is refused by useAction rather than by the markup.
  await expect(controls.nth(1)).toBeEnabled();
});

test("each active Status lists every source with its own remaining time, and Effect durations read by kind", async ({ page }) => {
  const counted = (value: number, unit: string) => ({ kind: "counted", value, unit, boundary: null, remaining: true });
  const activeStatuses = [
    {
      id: "blinded",
      label: "Blinded",
      img: "blind.svg",
      sources: [
        { kind: "manual", label: "Manual", itemId: null, remaining: counted(2, "round") },
        { kind: "item", label: "Flashbang", itemId: "a", remaining: counted(3, "round") },
        { kind: "item", label: "Flashbang", itemId: "c", remaining: { kind: "unknown", unit: "round" } },
      ],
    },
    { id: "unconscious", label: "Unconscious", img: "ko.svg", sources: [{ kind: "control", label: "Comatose", itemId: null, remaining: counted(0, "hour") }] },
  ];
  const effect = (name: string, duration: Record<string, unknown>) => ({
    item: { name, img: "e.svg", system: { duration: { kind: "counted", formula: "", value: null, unit: "round", expiration: null, event: null, remaining: null, ...duration } } },
    hasActions: false,
    uses: null,
  });
  const activeEffects = [
    effect("Zero", { value: 0 }),
    effect("Formula", { formula: "1d10", unit: "minute" }),
    effect("Unknown", {}),
    effect("Forever", { kind: "indefinite" }),
    effect("Wound", { kind: "treatment" }),
    effect("Brief", { kind: "event", event: "endOfTurn" }),
    effect("Ticking", { value: 6, remaining: 1, unit: "day", expiration: "endOfTurn" }),
  ];
  await page.setContent(render(buildDashboardContext({ activeStatuses, activeEffects })));

  const rows = page.locator(".pc-dashboard-effects-list > li[data-status-id]");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveAttribute("data-status-source", "manual");
  await expect(rows.nth(0)).toContainText("Blinded");
  await expect(rows.nth(0)).toContainText("2 rds");
  await expect(rows.nth(1)).toHaveAttribute("data-item-id", "a");
  await expect(rows.nth(1)).toContainText("Flashbang");
  await expect(rows.nth(1)).toContainText("3 rds");
  await expect(rows.nth(2)).toHaveAttribute("data-item-id", "c");
  await expect(rows.nth(2)).toContainText("Unknown");
  await expect(rows.nth(3)).toHaveAttribute("data-status-source", "control");
  await expect(rows.nth(3)).toContainText("Comatose");
  await expect(rows.nth(3)).toContainText("0 hrs");

  const effectRows = page.locator(".pc-dashboard-effects-list > li:not([data-status-id]) > span:last-child");
  await expect(effectRows).toHaveText(["0 rds", "1d10 mins", "Unknown", "Indefinite", "Until treated", "Until End of Turn", "1 days, End of Turn"]);
});

test("the Damage Resistance tooltip, kept for the Combat tab, explains each damage type, overlap, and a Lost or Destroyed location", async ({ page }) => {
  const location = (overrides: Partial<DamageResistanceLocation>): DamageResistanceLocation => ({
    key: "torso",
    type: "torso",
    label: "Torso",
    placement: "none",
    order: 0,
    sourceItemId: "race",
    condition: "healthy",
    operational: true,
    value: 16,
    piercing: { value: 19, contributions: [{ label: "Toughness modifier", value: 5 }, { label: "Vest", value: 14 }] },
    slashing: { value: 25, contributions: [{ label: "Toughness modifier", value: 5 }, { label: "Mail", value: 20 }] },
    bludgeoning: { value: 16, contributions: [{ label: "Toughness modifier", value: 5 }, { label: "Vest", value: 11 }] },
    armorSources: [
      { itemId: "mail", regionId: "t", label: "Mail" },
      { itemId: "vest", regionId: "t", label: "Vest" },
    ],
    ...overrides,
  });
  const tooltip = async (dr: DamageResistanceLocation) => {
    await page.setContent(renderFragment('<span data-tooltip-html="{{drTooltipHtml dr}}"></span>', { dr }));
    return (await page.locator("span").getAttribute("data-tooltip-html"))!;
  };

  const differentiated = await tooltip(location({}));
  for (const text of ["Torso", "Piercing", "19", "Slashing", "25", "Bludgeoning", "Mail", "Vest", "Overlapping Armor (highest used)"]) expect(differentiated).toContain(text);

  const uniformTrack = { value: 7, contributions: [{ label: "Toughness modifier", value: 7 }] };
  const uniform = await tooltip(location({ value: 7, piercing: uniformTrack, slashing: uniformTrack, bludgeoning: uniformTrack, armorSources: [] }));
  expect(uniform).not.toContain("Piercing");

  expect(await tooltip(location({ value: null, condition: "destroyed", operational: false, armorSources: [] }))).toContain("Destroyed: no Damage Resistance");
  // Lost is named as Lost, and its fitted Armor isn't listed as protecting.
  const lost = await tooltip(location({ value: null, condition: "lost", operational: false }));
  expect(lost).toContain("Lost: no Damage Resistance");
  expect(lost).not.toContain("Destroyed");
  expect(lost).not.toContain("Overlapping Armor");
});

// "Dashboard remains usable, without overlap or overflow, at
// representative sheet widths" stays in live Foundry: its overflow depends
// on Foundry core's window chrome and CSS, which this harness deliberately
// doesn't reproduce (see render.ts).
