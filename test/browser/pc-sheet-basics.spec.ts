// Browser-tier coverage for Record → Basics: the page rendered from the
// real basicsContext over a hand-built prepared Actor. The XP operations
// the controls start, and the selection writes, need Foundry and are e2e.
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { expectCanonicalPills, expectCentredPills, inPcShell } from "./support/sheet-shell.js";
import { type PcSystem } from "../../src/module/actors/pc.js";
import { CHARACTERISTIC_IDS } from "../../src/module/characteristic.js";
import { formatLang } from "./support/render.js";
import { basicsContext, basicsDefenses, basicsSenses } from "../../src/module/sheets/actors/basics-context.js";
import { type Defense, blankDefense } from "../../src/module/defense.js";
import { type DefenseStage, type PreparedDefense, defenseSection } from "../../src/module/derivation/defenses.js";
import type { PreparedSense, SenseStage } from "../../src/module/derivation/senses.js";
import { sizeTooltipRows } from "../../src/module/size.js";

const SIZE_TEXT = { localize: (key: string) => formatLang(key), format: formatLang, signed: (value: number) => (value > 0 ? `+${value}` : String(value)) };

const PARTIALS = ["actors/pc/record/advance-control.hbs", "actors/pc/record/composition-table.hbs"];

function system(): PcSystem {
  const characteristics = Object.fromEntries(
    CHARACTERISTIC_IDS.map((id) => [
      id,
      {
        available: "present",
        base: 30,
        creation: 5,
        advances: 0,
        temp: 0,
        advancement: 0,
        advancementContributions: [],
        advancesAtCap: false,
        value: 35,
        contributions: [{ label: "Base", value: 30 }, { label: "Creation", value: 5 }],
        mod: { value: 3, contributions: [{ label: "Strength", value: 3 }] },
      },
    ]),
  ) as unknown as PcSystem["characteristics"];
  characteristics.ldr = { ...characteristics.ldr, available: "absent", base: null, value: null, mod: { value: null, contributions: [] } };
  characteristics.agi = { ...characteristics.agi, base: 0, value: 0, creation: 0, mod: { value: 0, contributions: [] } };
  characteristics.str = { ...characteristics.str, advances: 1, advancement: 3, advancementContributions: [{ label: "Race: Spartan", value: 2 }, { label: "Purchased", value: 1 }] };
  return {
    characteristics,
    mythicCharacteristics: {
      str: { base: null, advancement: 0, advancementContributions: [], advancesAtCap: false, value: 3, contributions: [{ label: "Powered Armor", value: 3 }] },
      tou: { base: 1, advancement: 2, advancementContributions: [{ label: "Purchased", value: 2 }], advancesAtCap: true, value: 3, contributions: [] },
      agi: null,
    },
    mythicAdvances: { str: 0, tou: 2, agi: 0 },
    size: { value: "large", base: { value: "large", source: "Spartan-II" }, contributions: [], reach: { value: 2, contributions: [] } },
    wounds: { upgrades: 2 },
    luck: { purchased: 0, burnt: 1 },
    languages: { a: { name: "Sangheili", xpCost: 150 }, b: { name: "English", xpCost: 0 } },
    language: { value: 2, max: 3, contributions: [{ label: "Intellect modifier", value: 3 }] },
  } as unknown as PcSystem;
}

const prepared = (id: string, overrides: Partial<PreparedSense> = {}): PreparedSense => ({
  itemId: "helmet", sourceLabel: "VISR Helmet", id, name: id, description: "", activation: "passive", effective: true, vision: null, detection: [], computedChanges: 0, conditionalNotes: 0, ...overrides,
});
const visr = prepared("VISR", { activation: "selectable", effective: false, vision: { mode: "lightAmplification", range: { formula: "30", value: 30 } }, computedChanges: 1 });
const motion = prepared("Motion Tracker", { detection: [{ id: "d", mode: "general", obstruction: "ignoreWalls", resolution: "position", range: { formula: "25", value: 25 } }] });
const SENSES: SenseStage = { senses: [motion, visr], selectable: [visr] };

const prepare = (defense: Defense, sourceLabel: string): PreparedDefense => ({ itemId: sourceLabel, sourceLabel, defense, section: defenseSection(defense), stacking: null });
const DEFENSES: DefenseStage = {
  defenses: [
    prepare({ ...blankDefense("ward", "Non-Silver"), match: { all: [], any: [], exclude: [{ type: "material", value: "Silver" }] } }, "Lycanthropy"),
    prepare({ ...blankDefense("bite", "Silver"), classification: "vulnerability", operation: { kind: "numeric", type: "add", value: "1D10", stage: "afterDr" }, match: { all: [{ type: "material", value: "Silver" }], any: [], exclude: [] } }, "Lycanthropy"),
    prepare({ ...blankDefense("poison", "Poison"), classification: "immunity", target: "conditionApplication", operation: { kind: "prevent" }, match: { all: [], any: [{ type: "condition", value: "Poison" }], exclude: [] } }, "Antivenom"),
  ],
};

function render(s: PcSystem = system(), owned: Parameters<typeof basicsContext>[1] = { races: [], soldierTypes: [] }, senses: SenseStage = SENSES, defenses: DefenseStage = DEFENSES): string {
  return renderPage(
    "actors/pc/record/basics.hbs",
    { sheetId: "basics-sheet", tabs: { record: { basics: { active: true } } }, basics: basicsContext(s, owned), sizeTooltipRows: sizeTooltipRows(s.size, SIZE_TEXT), basicsSenses: basicsSenses(senses, null, formatLang), basicsDefenses: basicsDefenses(defenses, formatLang) },
    { partials: PARTIALS, wrapperClass: "pc-sheet-body" },
  );
}

test("the Characteristics table has one row per present Characteristic, zero included, then Mythic rows", async ({ page }) => {
  await page.setContent(render());
  const table = page.locator("[data-basics-characteristics] table");
  await expect(table.locator("thead th")).toHaveText(["Characteristic", "Base", "Creation", "Advancements", "Total", "Mod"]);
  const rows = table.locator("tbody tr");
  // Nine ordinary (Leadership is absent) and two Mythic (Mythic Agility is absent).
  await expect(rows).toHaveCount(11);
  await expect(table.locator('[data-basics-row="ordinary-ldr"]')).toHaveCount(0);
  await expect(table.locator('[data-basics-row="mythic-agi"]')).toHaveCount(0);
  const agi = table.locator('[data-basics-row="ordinary-agi"] td');
  await expect(agi.nth(0)).toHaveText("0");
  await expect(agi.nth(3)).toHaveText("0");
  await expect(agi.nth(4)).toHaveText("+0");

  // Creation is an editable whole number; the total includes every stored allocation.
  await expect(page.locator('input[name="system.characteristics.str.creation"]')).toHaveValue("5");
  await expect(page.locator('input[name="system.characteristics.str.creation"]')).toHaveAttribute("min", "0");
  await expect(page.locator("[data-creation-total]")).toHaveText("45");

  // A Mythic Characteristic granted by Changes alone shows no invented Base, and no Creation or Mod.
  const mythicStr = table.locator('[data-basics-row="mythic-str"]');
  await expect(mythicStr.locator("th")).toHaveText("Mythic Strength");
  await expect(mythicStr.locator("td").nth(0)).toHaveText("—");
  await expect(mythicStr.locator("td").nth(0).locator("span")).toHaveAttribute("data-tooltip", /granted by Changes/);
  await expect(mythicStr.locator("input")).toHaveCount(0);
  await expect(mythicStr.locator("td").nth(3)).toHaveText("3");
});

test("advancement controls: minus, pips of the applied count, plus; disabled at their limits", async ({ page }) => {
  await page.setContent(render());
  const str = page.locator('[data-advance-control="characteristic-str"]');
  await expect(str.locator(".dos100-pip")).toHaveCount(5);
  await expect(str.locator(".dos100-pip.filled")).toHaveCount(3);
  await expect(str.locator(".dos100-pips")).toHaveAttribute("data-tooltip-html", /Race: Spartan/);
  await expect(str.getByRole("button", { name: "Purchase a Strength Advancement" })).toBeEnabled();
  await expect(str.getByRole("button", { name: "Refund a Strength Advancement" })).toBeEnabled();
  // Nothing purchased: nothing to refund.
  await expect(page.locator('[data-advance-control="characteristic-tou"] [data-xp-direction="refund"]')).toBeDisabled();

  const mythicTou = page.locator('[data-advance-control="mythic-tou"]');
  await expect(mythicTou.locator(".dos100-pip")).toHaveCount(2);
  await expect(mythicTou.locator('[data-xp-direction="purchase"]')).toBeDisabled();
  await expect(mythicTou.locator('[data-xp-direction="refund"]')).toBeEnabled();

  const wounds = page.locator('[data-advance-control="wounds"]');
  await expect(wounds.locator(".dos100-pip")).toHaveCount(5);
  await expect(wounds.locator(".dos100-pip.filled")).toHaveCount(2);
  const luck = page.locator('[data-advance-control="luck"]');
  await expect(luck.locator(".dos100-pip")).toHaveCount(7);
  await expect(luck.locator('[data-xp-direction="refund"]')).toBeDisabled();
  await expect(page.locator('input[name="system.luck.burnt"]')).toHaveValue("1");
});

test("Race and Soldier Type tables manage owned Items with an exclusive selection, None included", async ({ page }) => {
  await page.setContent(
    render(system(), {
      races: [
        { id: "r1", name: "Human", img: null, active: false },
        { id: "r2", name: "Spartan", img: null, active: true },
      ],
      soldierTypes: [],
    }),
  );
  const races = page.locator('[data-basics-composition="race"]');
  await expect(races.locator('thead [data-action="createOwnedItem"]')).toHaveAttribute("aria-label", "Add Race");
  const radios = races.locator('input[type="radio"]');
  await expect(radios).toHaveCount(3);
  await expect(races.getByRole("radio", { name: "Select Spartan as the Race" })).toBeChecked();
  for (const action of ["editItem", "duplicateItem", "deleteItem"]) await expect(races.locator(`tr[data-item-id="r1"] [data-action="${action}"]`)).toBeVisible();
  // Checking another radio unchecks the rest: one group, outside the sheet's form.
  await races.getByRole("radio", { name: "Select Human as the Race" }).check();
  await expect(races.getByRole("radio", { name: "Select Spartan as the Race" })).not.toBeChecked();
  await expect(radios.first()).toHaveAttribute("form", "basics-sheet-race-selection");

  const soldierTypes = page.locator('[data-basics-composition="soldierType"]');
  await expect(soldierTypes.locator(".dense-table-empty-state")).toHaveText("No Soldier Types owned.");
});

test("Size is read-only and Languages are pills under a count / limit header with an Add control", async ({ page }) => {
  await page.setContent(render());
  await expect(page.locator("[data-basics-size]")).toHaveText("Large");
  // The tooltip names the category, the Race or Soldier Type supplying the
  // base, then each signed step with its source.
  const sizeTip = page.locator("[data-basics-size] [data-tooltip-html]");
  await expect(sizeTip).toHaveAttribute("data-tooltip-html", /Spartan-II \(Base\).*Large/s);
  const stepped = system();
  stepped.size = { value: "huge", base: { value: "large", source: "Spartan-II" }, contributions: [{ label: "Mjolnir Armor", value: 1 }], reach: { value: 3, contributions: [] } } as PcSystem["size"];
  await page.setContent(render(stepped));
  const tip = (await page.locator("[data-basics-size] [data-tooltip-html]").getAttribute("data-tooltip-html"))!;
  expect(tip).toMatch(/header-value">Huge<.*Spartan-II \(Base\)<.*>Large<.*Mjolnir Armor<.*>\+1</s);
  await page.setContent(render());
  await expect(page.locator("[data-basics-secondary] input, [data-basics-secondary] select")).toHaveCount(0);
  // Size shares one stat strip with the upgrades; Races sit beside Soldier Types.
  await expect(page.locator("[data-basics-upgrades] .eyebrow-label")).toHaveText(["Size", "Wound Upgrades", "Luck Upgrades", "Burnt Luck"]);
  const races = (await page.locator('[data-basics-composition="race"]').boundingBox())!;
  const soldierTypes = (await page.locator('[data-basics-composition="soldierType"]').boundingBox())!;
  expect(Math.abs(races.y - soldierTypes.y)).toBeLessThan(2);
  expect(races.x + races.width).toBeLessThanOrEqual(soldierTypes.x);

  const languages = page.locator("[data-basics-languages]");
  await expect(languages.getByLabel("Languages Known")).toHaveText("2");
  await expect(languages.getByLabel("Language Limit")).toHaveText("3");
  // The whole "2 / 3" reading carries the limit's breakdown; Add is outside it.
  const capacity = languages.locator("[data-capacity]");
  await expect(capacity).toHaveText(/2\s*\/\s*3/);
  await expect(capacity).toHaveAttribute("data-tooltip-html", /Language Limit/);
  await expect(capacity.locator('[data-action="acquireLanguage"]')).toHaveCount(0);
  await expect(languages.locator('[data-action="acquireLanguage"]')).toHaveAttribute("aria-label", "Acquire a Language");
  await expect(languages.locator("li")).toHaveText(["English", "Sangheili"]);
  await expect(languages.getByRole("button", { name: "Remove English" })).toHaveAttribute("data-language-key", "b");
  // The shared pill, centring its name and its Remove control on one line.
  await expectCanonicalPills(languages.locator("ul"));
  await expectCentredPills(languages.locator("ul"));
  await expect(languages.locator(".fa-triangle-exclamation")).toHaveCount(0);

  // Long names in a narrow sheet: the pills wrap, a name longer than the
  // line wraps inside its pill, and every control stays centred.
  const many = system();
  many.languages = {
    a: { name: "English", xpCost: 0 },
    b: { name: "Old High Forerunner Liturgical Dialect of the Ecumene", xpCost: 300 },
    c: { name: "Sangheili", xpCost: 150 },
    d: { name: "Jiralhanae", xpCost: 150 },
  } as PcSystem["languages"];
  await page.setContent(inPcShell(render(many), { width: 320, height: 700 }, "record"));
  await expectCanonicalPills(page.locator("[data-basics-languages] ul"));
  const tops = await expectCentredPills(page.locator("[data-basics-languages] ul"));
  expect(new Set(tops).size).toBeGreaterThan(1);
  await expect(page.getByRole("button", { name: "Remove Old High Forerunner Liturgical Dialect of the Ecumene" })).toHaveAttribute("data-language-key", "b");

  const over = system();
  over.language = { value: 2, max: 1, contributions: [] };
  await page.setContent(render(over));
  await expect(page.locator("[data-basics-languages] .fa-triangle-exclamation")).toHaveCount(1);
});

test("Senses are pills, selectable ones marked and dimmed until chosen as the sensory mode", async ({ page }) => {
  await page.setContent(render());
  const senses = page.locator("[data-basics-senses]");
  const pills = senses.locator("li");
  await expect(pills).toHaveText(["Motion Tracker · 25 m", "VISR · 30 m"]);
  await expect(pills.nth(0)).toHaveAttribute("data-activation", "passive");
  await expect(pills.nth(0)).not.toHaveClass(/depleted/);
  await expect(pills.nth(1)).toHaveClass(/depleted/);
  await expect(pills.nth(1).locator(".fa-eye")).toHaveAttribute("aria-label", "Selectable");
  await expect(pills.nth(1)).toHaveAttribute("data-tooltip-html", /From VISR Helmet.*Light Amplification \(30 m\).*1 Changes/);
  await expectCanonicalPills(senses.locator("ul"));
  const mode = senses.getByRole("combobox", { name: "Sensory Mode" });
  await expect(mode.locator("option")).toHaveText(["Ordinary Vision", "VISR (VISR Helmet)"]);
  await expect(mode).toHaveValue("");
  // The mode select sits on the heading's line at its own width, not across it.
  const heading = (await senses.locator("h3").boundingBox())!;
  const select = (await mode.boundingBox())!;
  expect(select.width).toBeLessThanOrEqual(heading.width / 2);
  expect(select.x + select.width).toBeGreaterThan(heading.x + heading.width - 2);

  // Passive Senses alone: no sensory mode to choose. None at all: a hint.
  await page.setContent(render(system(), undefined, { senses: [motion], selectable: [] }));
  await expect(page.locator("[data-basics-senses] select")).toHaveCount(0);
  await page.setContent(render(system(), undefined, { senses: [], selectable: [] }));
  await expect(page.locator("[data-basics-senses] .dos100-hint")).toHaveText("No Senses.");
});

test("Defenses are labeled sections of pills, each explained, with a hint when there are none", async ({ page }) => {
  await page.setContent(render());
  const defenses = page.locator("[data-basics-defenses]");
  await expect(defenses.locator("p.eyebrow-label")).toHaveText(["Damage Resistances", "Damage Vulnerabilities", "Condition Immunities"]);
  await expect(defenses.getByRole("list", { name: "Damage Resistances" }).locator("li")).toHaveText("Non-Silver ×0.5");
  await expect(defenses.getByRole("list", { name: "Damage Vulnerabilities" }).locator("li")).toHaveText("Silver +1D10");
  const poison = defenses.getByRole("list", { name: "Condition Immunities" }).locator("li");
  await expect(poison).toHaveText("Poison");
  await expect(poison).toHaveAttribute("data-tooltip-html", /From Antivenom.*Immunity: Condition application.*Prevented.*Any of: Poison/);
  await expect(defenses.locator('[data-defense="Lycanthropy.bite"]')).toHaveAttribute("data-tooltip-html", /\+1D10 \(after DR\).*Requires: Silver/);
  for (const list of await defenses.locator("ul").all()) await expectCanonicalPills(list);

  await page.setContent(render(system(), undefined, SENSES, { defenses: [] }));
  await expect(page.locator("[data-basics-defenses] .dos100-hint")).toHaveText("No Defenses.");
});

test("Basics fits without page overflow at representative widths", async ({ page }) => {
  await page.setContent(render());
  for (const width of [560, 760]) {
    await page.setViewportSize({ width, height: 1400 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
