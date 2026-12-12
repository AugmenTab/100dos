// Browser-tier coverage for Record → Basics: the page rendered from the
// real basicsContext over a hand-built prepared Actor. The XP operations
// the controls start, and the selection writes, need Foundry and are e2e.
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { type PcSystem } from "../../src/module/actors/pc.js";
import { CHARACTERISTIC_IDS } from "../../src/module/characteristic.js";
import { basicsContext } from "../../src/module/sheets/actors/basics-context.js";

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
    size: { value: "large", contributions: [{ label: "Race: Spartan", value: 0 }], reach: { value: 2, contributions: [] } },
    wounds: { upgrades: 2 },
    luck: { purchased: 0, burnt: 1 },
    languages: { a: { name: "Sangheili", xpCost: 150 }, b: { name: "English", xpCost: 0 } },
    language: { value: 2, max: 3, contributions: [{ label: "Starting Language", value: 1 }] },
  } as unknown as PcSystem;
}

function render(s: PcSystem = system(), owned: Parameters<typeof basicsContext>[1] = { races: [], soldierTypes: [] }): string {
  return renderPage(
    "actors/pc/record/basics.hbs",
    { sheetId: "basics-sheet", tabs: { record: { basics: { active: true } } }, basics: basicsContext(s, owned) },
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
  await expect(str.getByRole("button", { name: "Purchase a Strength advancement" })).toBeEnabled();
  await expect(str.getByRole("button", { name: "Refund a Strength advancement" })).toBeEnabled();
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
  await expect(page.locator("[data-basics-secondary] input, [data-basics-secondary] select")).toHaveCount(0);

  const languages = page.locator("[data-basics-languages]");
  await expect(languages.getByLabel("Languages known")).toHaveText("2");
  await expect(languages.getByLabel("Language limit")).toHaveText("3");
  await expect(languages.locator('[data-action="acquireLanguage"]')).toHaveAttribute("aria-label", "Acquire a Language");
  await expect(languages.locator("li")).toHaveText(["English", "Sangheili"]);
  await expect(languages.getByRole("button", { name: "Remove English" })).toHaveAttribute("data-language-key", "b");
  await expect(languages.locator(".fa-triangle-exclamation")).toHaveCount(0);

  const over = system();
  over.language = { value: 2, max: 1, contributions: [] };
  await page.setContent(render(over));
  await expect(page.locator("[data-basics-languages] .fa-triangle-exclamation")).toHaveCount(1);
});

test("Basics fits without page overflow at representative widths", async ({ page }) => {
  await page.setContent(render());
  for (const width of [560, 760]) {
    await page.setViewportSize({ width, height: 1400 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
