// Browser-tier coverage for the Combat tab's markup, rendered from the
// real Combat context of a prepared Actor (combat-test-fixtures; its unit
// tests prove the figures). Clicks, writes and dialogs need Foundry and
// are e2e.
import { expect, test } from "@playwright/test";
import { combatFixture } from "../../src/module/sheets/actors/combat-test-fixtures.js";
import { buildDashboardContext } from "./support/dashboard-context.js";
import { formatLang, renderPage } from "./support/render.js";

const PARTIALS = ["actors/pc/shared/movement.hbs", "actors/pc/combat/attack-table.hbs", "actors/pc/combat/weapon-detail.hbs"];
const text = { format: formatLang, number: (value: number) => String(value) };

function render(expanded: string[] = []) {
  const { context: combat } = combatFixture(text, expanded);
  const base = buildDashboardContext({
    movementModeOptions: [
      { value: "land", label: "Land" },
      { value: "swim", label: "Swim" },
    ],
  });
  const actor = { ...base.actor, system: { ...base.actor.system, size: { value: "normal", contributions: [], reach: { value: 1, contributions: [{ label: "Normal", value: 1 }] } } } };
  return renderPage("actors/pc/combat.hbs", { ...base, actor, tabs: { primary: { combat: { active: true } } }, combat }, { partials: PARTIALS, wrapperClass: "pc-sheet-body" });
}

test("Combat lays out its sections in order, collapsed, with the statistics strip and the shared Movement selector", async ({ page }) => {
  await page.setContent(render());
  const tab = page.locator("[data-tab='combat']");
  await expect(tab.locator("[data-combat-statistics] .eyebrow-label")).toHaveText(["Size", "Reach", "Initiative", "Perceptive Range"]);
  await expect(tab.locator("[data-combat-reach]")).toContainText("1 m");
  // Not a named form field: each page's selector has its own handler.
  const mode = page.getByRole("combobox", { name: "Movement mode" });
  await expect(mode).toHaveAttribute("data-movement-mode", "");
  await expect(mode).not.toHaveAttribute("name", /.+/);
  const order = await tab.locator(":scope > section, :scope > [data-movement]").evaluateAll((els) => els.map((el) => el.getAttributeNames().find((n) => n.startsWith("data-"))));
  expect(order).toEqual(["data-combat-statistics", "data-movement", "data-combat-weapons", "data-combat-natural", "data-combat-other", "data-combat-dr", "data-combat-shields", "data-combat-weapon-training", "data-combat-faction-training"]);
  // Collapsed by default.
  await expect(tab.locator("[data-weapon-detail]")).toHaveCount(0);
  await expect(tab.locator("[data-unequipped-weapon]")).toHaveCount(0);
  await expect(tab.locator("[data-dr-contribution]")).toHaveCount(0);
  await expect(tab.locator("[data-weapon='rifle']")).toContainText("Bessie");
  await expect(tab.locator("[data-weapon='rifle'] [data-weapon-ammunition]")).toHaveText("4 / 36");
  await expect(tab.getByRole("button", { name: "Unequip Bessie" })).toHaveAttribute("data-action", "unequipWeapon");
  await expect(tab.getByRole("button", { name: "Unequipped Carried Weapons (2)" })).toHaveAttribute("aria-expanded", "false");
});

test("an expanded Weapon shows its details, Attacks, Magazines, loaded sequence and composition", async ({ page }) => {
  await page.setContent(render(["weapon:rifle", "unequipped"]));
  const detail = page.locator("[data-weapon-detail='rifle']");
  await expect(detail.locator("[data-weapon-classification]")).toHaveText("Firearm · Rifle · UNSC");
  await expect(detail.getByRole("spinbutton", { name: "Bessie current Breakpoints" })).toHaveValue("150");
  await expect(detail.locator("[data-breakpoint-condition]")).toContainText("Cracked");
  await expect(detail.locator("[data-weapon-reload]")).toContainText("1 Half Actions");

  const shoot = detail.locator("tr[data-attack='rifle.rifle-shoot']");
  await expect(shoot.locator("[data-attack-damage]")).toHaveText("2D10+15");
  await expect(shoot.locator("[data-attack-range]")).toHaveText("20–80 m");
  const shootDetail = detail.locator("tr[data-attack-detail='rifle.rifle-shoot']");
  await expect(shootDetail.locator("[data-special-rule]")).toHaveText(["Headshot"]);
  await expect(shootDetail.locator("[data-next-round]")).toContainText("AP [AP]");
  await expect(shootDetail.locator("[data-composition] tbody tr")).toHaveCount(2);
  await expect(shootDetail.locator("[data-composition] tr[data-next]")).toContainText("AP");
  // The Butt Strike takes nothing from the ammunition.
  await expect(detail.locator("tr[data-attack='rifle.rifle-butt'] [data-attack-damage]")).toHaveText("1D5+3");
  await expect(detail.locator("tr[data-attack-detail='rifle.rifle-butt'] [data-next-round]")).toHaveCount(0);

  const magazines = detail.locator("[data-magazines] tbody tr");
  await expect(magazines).toHaveCount(4);
  await expect(magazines.nth(0)).toHaveAttribute("data-installed", "");
  await expect(magazines.nth(0).getByRole("button")).toHaveText("Eject");
  await expect(magazines.nth(1).getByRole("button")).toHaveText("Swap In");
  await expect(magazines.nth(1).getByRole("button")).toHaveAttribute("data-magazine-id", "magB");
  await expect(magazines.nth(1).getByRole("button")).toHaveAttribute("data-weapon-id", "rifle");
  await expect(magazines.nth(2)).toContainText("Stored in Pack");
  await expect(magazines.nth(3)).toContainText("In carbine");
  await expect(magazines.nth(3).getByRole("button")).toBeDisabled();
  await expect(detail.locator("[data-loaded-sequence] li")).toHaveText(["AP ×1", "FMJ ×3"]);
  await expect(detail.locator("[data-loaded-sequence] li[data-next]")).toHaveText("AP ×1");
  await expect(detail.locator("[data-storage-controls] button")).toHaveText(["Top-Up", "Unload", "Ammunition Workbench"]);
  await expect(detail.locator("[data-loose-ammunition]")).toContainText("FMJ ×40");

  // The compact list, with why the stored pistol can't be equipped.
  await expect(page.locator("[data-unequipped-weapon='carbine'] button")).toBeEnabled();
  await expect(page.locator("[data-unequipped-weapon='pistol'] button")).toBeDisabled();
  await expect(page.locator("[data-unequipped-weapons]")).toContainText("Stored in Pack: take it out in the Inventory to equip it.");
});

test("Natural and Other Attacks name their source; Damage Resistance expands into aligned Contributions; shields and Trainings", async ({ page }) => {
  await page.setContent(render(["dr:torso"]));
  await expect(page.locator("[data-combat-natural] tbody tr[data-attack] a")).toHaveText("Claws");
  await expect(page.locator("[data-combat-other] tbody tr[data-attack] a")).toHaveText("Psionics");

  const dr = page.locator("[data-combat-dr]");
  await expect(dr.locator("thead th")).toHaveText(["Damage Resistance", "B", "P", "S", ""]);
  await expect(dr.locator("tr[data-dr-location='torso'] td[data-dr-track]")).toHaveText(["9", "18", "16"]);
  const contributions = dr.locator("tr[data-dr-contribution]");
  await expect(contributions).toHaveCount(6);
  // Two sources sharing a name stay apart, each opening its own Item.
  await expect(dr.locator("tr[data-dr-contribution] a", { hasText: "Hardened" })).toHaveCount(2);
  await expect(dr.locator("tr[data-dr-contribution] a[data-item-id='vest']")).toHaveText("Vest");
  await expect(dr.locator("tr[data-dr-contribution]", { hasText: "Vest" }).locator("td.dense-table-value")).toHaveText(["", "+10", "+8"]);
  await expect(dr.getByRole("button", { name: "Armor Fitting" })).toHaveAttribute("data-action", "fitArmor");

  const shields = page.locator("[data-combat-shields]");
  await expect(shields).toHaveAttribute("data-shown-primary", "vest");
  await expect(shields.getByRole("spinbutton", { name: "Vest Integrity" })).toHaveValue("40");
  await expect(shields.getByRole("spinbutton", { name: "Bubble remaining delay" })).toHaveValue("0");
  await expect(shields.getByRole("button", { name: "Make Bubble the primary" })).toHaveAttribute("data-action", "selectPrimaryShield");
  // Never named fields of the sheet's form.
  await expect(shields.locator("input[name]")).toHaveCount(0);

  await expect(page.locator("[data-combat-weapon-training] li")).toHaveText(["Basic", "Melee"]);
  await expect(page.getByRole("button", { name: "Refund Melee" })).toHaveAttribute("data-training-id", "melee");
  await expect(page.locator("[data-combat-faction-training] li")).toHaveText(["UNSC"]);
});

test("Armor Fitting lists each region with Automatic or an explicit location, and says why a region is unmatched, ambiguous or overlapping", async ({ page }) => {
  const options = [{ value: "", label: "Automatic" }, { value: "head", label: "Head" }, { value: "torso", label: "Torso" }];
  const row = (regionId: string, extra: Record<string, unknown>) => ({ armorId: "plate", armorName: "Plate", regionId, regionLabel: regionId, selected: "", automatic: null, problem: null, overlaps: "", options, ...extra });
  await page.setContent(renderPage("actors/dialogs/armor-fitting.hbs", {
    sourceItemId: "human",
    rows: [
      row("chest", { automatic: "torso", options: [{ value: "", label: "Automatic (Torso)" }, ...options.slice(1)] }),
      row("helm", { selected: "head", overlaps: "Hood (Head)" }),
      row("tail", { problem: "unmatched" }),
      row("arm", { problem: "ambiguous" }),
    ],
  }));
  await expect(page.getByRole("combobox", { name: "Body Location: Plate · chest" })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Body Location: Plate · chest" }).locator("option:checked")).toHaveText("Automatic (Torso)");
  await expect(page.getByRole("combobox", { name: "Body Location: Plate · helm" })).toHaveValue("head");
  await expect(page.locator("[data-fitting-overlap]")).toContainText("Hood (Head)");
  await expect(page.locator("[data-fitting-problem]")).toHaveCount(2);
  await expect(page.locator("[data-fitting-problem='unmatched']")).not.toBeEmpty();
  await expect(page.locator("[data-fitting-problem='ambiguous']")).not.toBeEmpty();
  await expect(page.locator('button[data-action="saveAndClose"]')).toBeVisible();

  await page.setContent(renderPage("actors/dialogs/armor-fitting.hbs", { sourceItemId: null, rows: [] }));
  await expect(page.locator("[data-fitting-empty]")).not.toBeEmpty();
  await expect(page.locator('button[data-action="saveAndClose"]')).toHaveCount(0);
});

test("the expanded Combat tab fits the sheet's default width without scrolling sideways", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 1200 });
  await page.setContent(render(["weapon:rifle", "unequipped", "dr:torso"]));
  for (const wrap of await page.locator("[data-combat-weapons] > .dense-table-wrap, [data-combat-dr] > .dense-table-wrap, [data-combat-shields] > .dense-table-wrap").all()) {
    expect(await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});
