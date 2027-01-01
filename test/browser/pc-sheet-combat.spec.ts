// Browser-tier coverage for the Combat tab's markup, rendered from the
// real Combat context of a prepared Actor (combat-test-fixtures; its unit
// tests prove the figures), and its layout inside the sheet's own shell:
// the same .pc-sheet-body / nav / .primary-tab-content structure as pc.hbs,
// at a fixed window height, so the page's one vertical scroll is real.
// Clicks, writes and dialogs need Foundry and are e2e.
import { type Locator, type Page, expect, test } from "@playwright/test";
import { combatActor, combatFixture, fmj, knives, magazine, weapon } from "../../src/module/sheets/actors/combat-test-fixtures.js";
import { ammo, loaded } from "../../src/module/inventory/test-fixtures.js";
import { buildDashboardContext } from "./support/dashboard-context.js";
import { formatLang, renderPage } from "./support/render.js";
import { expectCanonicalPills, expectCentredPills, inPcShell, reachable } from "./support/sheet-shell.js";
import { type WeaponTrainings, acquiredWeaponTrainings } from "../../src/module/weapon-training.js";
import type { PcSource } from "../../src/module/actors/pc.js";
import { type FactionTrainings, sortedFactionTrainings } from "../../src/module/faction-training.js";
import { type ActorSize, sizeTooltipRows } from "../../src/module/size.js";

const PARTIALS = ["actors/pc/shared/movement.hbs", "actors/pc/combat/attack-table.hbs", "actors/pc/combat/weapon-detail.hbs", "actors/pc/combat/loaded-sequence.hbs"];
const text = { format: formatLang, number: (value: number) => String(value) };

// The fixture with the carbine equipped too: two Weapons to expand.
const twoWeapons = () => combatActor().map((item) => (item.id === "carbine" ? weapon("carbine", { equipped: true, magazineId: "magC" }) : item));

type Trainings = { weapon: WeaponTrainings; faction: FactionTrainings };

function render(expanded: string[] = [], items = combatActor(), shell?: { width: number; height: number }, trainings?: Trainings, source: Partial<PcSource> = {}, unfinished: Record<string, string> = {}) {
  const { context: fixture } = combatFixture(text, expanded, items, source, unfinished);
  const combat = trainings
    ? { ...fixture, weaponTrainings: acquiredWeaponTrainings(trainings.weapon), factionTrainings: sortedFactionTrainings(trainings.faction) }
    : fixture;
  const base = buildDashboardContext({
    movementModeOptions: [
      { value: "land", label: "Land" },
      { value: "swim", label: "Swim" },
    ],
  });
  const size: ActorSize = { value: "normal", base: { value: "large", source: "Spartan-II" }, contributions: [{ label: "Shrink Ray", value: -1 }], reach: { value: 1, contributions: [{ label: "Normal", value: 1 }] } };
  const actor = { ...base.actor, system: { ...base.actor.system, size } };
  const sizeRows = sizeTooltipRows(size, { localize: (key) => formatLang(key), format: formatLang, signed: (value) => (value > 0 ? `+${value}` : String(value)) });
  const html = renderPage("actors/pc/combat.hbs", { ...base, actor, sizeTooltipRows: sizeRows, tabs: { primary: { combat: { active: true } } }, combat }, { partials: PARTIALS, wrapperClass: "pc-sheet-body" });
  return shell ? inPcShell(html, shell) : html;
}

// A region's child blocks, each by its data- attribute or class.
const blockNames = (region: Locator) =>
  region.evaluate((el) => Array.from(el.children).map((child) => child.getAttributeNames().find((n: string) => n.startsWith("data-")) ?? child.className));

test("Combat lays out its sections in order, collapsed, with the statistics strip and the shared Movement selector", async ({ page }) => {
  await page.setContent(render());
  const tab = page.locator("[data-tab='combat']");
  await expect(tab).toHaveClass(/pc-page-stack/);
  await expect(tab.locator("[data-combat-statistics] .eyebrow-label")).toHaveText(["Size", "Reach", "Initiative", "Perceptive Range"]);
  await expect(tab.locator("[data-combat-reach]")).toContainText("1 m");
  // Size's tooltip: the category, the base and who supplies it, then signed steps.
  const sizeTip = (await tab.locator("[data-combat-statistics] [data-tooltip-html]").first().getAttribute("data-tooltip-html"))!;
  expect(sizeTip).toMatch(/header-value">Normal<.*Spartan-II \(Base\)<.*>Large<.*Shrink Ray<.*>-1</s);
  // Not a named form field: each page's selector has its own handler.
  const mode = page.getByRole("combobox", { name: "Movement Mode" });
  await expect(mode).toHaveAttribute("data-movement-mode", "");
  await expect(mode).not.toHaveAttribute("name", /.+/);
  const order = await tab.locator(":scope > section, :scope > [data-movement]").evaluateAll((els) => els.map((el) => el.getAttributeNames().find((n) => n.startsWith("data-"))));
  expect(order).toEqual(["data-combat-statistics", "data-movement", "data-combat-weapons", "data-combat-natural", "data-combat-other", "data-combat-dr", "data-combat-shields", "data-combat-weapon-training", "data-combat-faction-training"]);
  // Spaced by the page stack, not rules.
  await expect(tab.locator("hr")).toHaveCount(0);
  // Collapsed by default.
  await expect(tab.locator("[data-weapon-detail]")).toHaveCount(0);
  await expect(tab.locator("[data-unequipped-weapon]")).toHaveCount(0);
  await expect(tab.locator("[data-dr-contribution]")).toHaveCount(0);
  await expect(tab.locator("[data-weapon='rifle']")).toContainText("Bessie");
  await expect(tab.locator("[data-weapon='rifle'] [data-weapon-ammunition]")).toHaveText("4 / 36");
  await expect(tab.getByRole("button", { name: "Unequip Bessie" })).toHaveAttribute("data-action", "unequipWeapon");
  await expect(tab.getByRole("button", { name: "Unequipped Carried Weapons (2)" })).toHaveAttribute("aria-expanded", "false");
});

test("a Weapon stack is one Weapon that says what remains; exhausted it can't be equipped, but a throw of it can be finished", async ({ page }) => {
  await page.setContent(render(["weapon:knives"], [...combatActor(), knives(6, true)]));
  const stack = page.locator("[data-weapon='knives']");
  await expect(stack).toHaveCount(1);
  await expect(stack).toContainText("6 remaining");
  const detail = page.locator("[data-weapon-detail='knives']");
  await expect(detail.locator("tr[data-attack]")).toHaveCount(2);
  await expect(detail.locator("tr[data-attack-detail='knives.knives-throw']")).toContainText(/Remaining\s*6/);
  await expect(detail.locator("tr[data-attack-detail='knives.knives-stab']")).not.toContainText("Remaining");

  await page.setContent(render(["unequipped"], [...combatActor(), knives(0, false)]));
  const spent = page.locator("[data-unequipped-weapon='knives']");
  await expect(spent.locator("[data-action='equipWeapon']")).toBeDisabled();
  await expect(page.locator("[data-weapon='knives']")).toHaveCount(0);

  await page.setContent(render(["unequipped"], [...combatActor(), knives(0, false)], undefined, undefined, {}, { knives: "knives-throw" }));
  await expect(spent.locator("[data-action='equipWeapon']")).toHaveCount(0);
  await expect(spent.locator("[data-action='rollAttack']")).toHaveAttribute("data-action-id", "knives-throw");
  await expect(spent.locator("[data-action='rollAttack']")).toHaveAttribute("aria-label", /^Finish using .*Kni/);
});

test("every table names its group in its own header; only the Training pill sections have headings", async ({ page }) => {
  await page.setContent(render(["weapon:rifle"]));
  const first = (section: string) => page.locator(`${section} > .dense-table-wrap > table > thead th`).first();
  await expect(first("[data-combat-weapons]")).toHaveText("Ranged Weapons");
  await expect(first("[data-combat-natural]")).toHaveText("Natural Attacks");
  await expect(first("[data-combat-other]")).toHaveText("Other Attacks");
  await expect(first("[data-combat-dr]")).toHaveText("Damage Resistance");
  await expect(first("[data-combat-shields]")).toHaveText("Energy Shields");
  // A Weapon's own Attack table is generic.
  await expect(page.locator("[data-weapon-detail='rifle'] [data-attack-table] thead th").first()).toHaveText("Attack");
  await expect(page.locator("[data-tab='combat'] h3:not(.stat-table-header-control)")).toHaveText(["Weapon Training", "Faction Training"]);
  // Groups stay labelled for assistive technology.
  for (const section of ["data-combat-weapons", "data-combat-natural", "data-combat-other", "data-combat-dr", "data-combat-shields"]) {
    await expect(page.locator(`[${section}]`)).toHaveAttribute("aria-label", /.+/);
  }
  // The Attack Roll control is the system's d10, still an icon button.
  await expect(page.locator("[data-action='rollAttack'] i").first()).toHaveClass(/fa-dice-d10/);
  await expect(page.locator("[data-action='rollAttack']").first()).toHaveClass(/icon-button/);
});

test("an expanded Weapon is one detail region: figures, Attacks, the mixed definitions compared, then Magazines with what's loaded", async ({ page }) => {
  await page.setContent(render(["weapon:rifle", "unequipped"]));
  const detail = page.locator("[data-weapon-detail='rifle']");
  const region = detail.locator("[data-weapon-region='rifle']");
  await expect(region.locator("[data-weapon-classification]")).toHaveText("Firearm · Rifle · UNSC");
  await expect(region.getByRole("spinbutton", { name: "Bessie Current Breakpoints" })).toHaveValue("150");
  await expect(region.locator("[data-breakpoint-condition]")).toContainText("Cracked");
  await expect(region.locator("[data-weapon-reload]")).toContainText("1 Half Actions");
  // Its blocks, in order, each table in its own wrapper; never a table
  // inside a table inside a table.
  expect(await blockNames(region)).toEqual(["data-weapon-meta", "dense-table-wrap", "dense-table-wrap", "data-weapon-storage"]);
  await expect(page.locator("table table table")).toHaveCount(0);
  // Read left to right, whatever the outer table's cell alignment.
  expect(await region.evaluate((el) => getComputedStyle(el).textAlign)).toBe("left");

  const shoot = region.locator("tr[data-attack='rifle.rifle-shoot']");
  await expect(shoot.locator("[data-attack-damage]")).toHaveText("2D10+15");
  await expect(shoot.locator("[data-attack-range]")).toHaveText("20–80 m");
  const shootDetail = region.locator("tr[data-attack-detail='rifle.rifle-shoot']");
  await expect(shootDetail.locator("[data-special-rule]")).toHaveText(["Headshot"]);
  await expect(shootDetail.locator("[data-special-rule]")).toHaveAttribute("data-tooltip-html", /Headshot/);
  await expectCanonicalPills(shootDetail.locator("[data-special-rules]"));
  await expect(shootDetail.locator("[data-next-round]")).toContainText("AP [AP]");
  await expect(shootDetail.locator("table")).toHaveCount(0);
  // The Butt Strike takes nothing from the ammunition.
  await expect(region.locator("tr[data-attack='rifle.rifle-butt'] [data-attack-damage]")).toHaveText("1D5+3");
  await expect(region.locator("tr[data-attack-detail='rifle.rifle-butt'] [data-next-round]")).toHaveCount(0);

  // Two definitions loaded: each has a row, though AP and FMJ change
  // nothing here, so there are no figure columns.
  const composition = region.locator("[data-composition='rifle-shoot']");
  await expect(composition.locator("thead th")).toHaveText(["Loaded Ammunition: rangedAttack", "Count"]);
  await expect(composition.locator("tbody tr")).toHaveCount(2);
  await expect(composition.locator("tr[data-next]")).toContainText("AP");
  await expect(region.locator("[data-composition='rifle-butt']")).toHaveCount(0);

  const magazines = region.locator("[data-magazines] tbody tr[data-magazine]");
  await expect(magazines).toHaveCount(4);
  await expect(magazines.nth(0)).toHaveAttribute("data-installed", "");
  // Every row: its installation, its own contents, and its Workbench.
  const controls = (row: number) => magazines.nth(row).locator("[data-magazine-controls] button");
  await expect(controls(0)).toHaveText(["Eject", "Top-Up", "Unload", ""]);
  // The installed Magazine's contents, then its actual firing order in a
  // full-width row under it, laid out on one line rather than per cell.
  await expect(magazines.nth(0).locator("td").nth(2)).toHaveText("AP ×1, FMJ ×3");
  const sequence = region.locator("[data-magazine-sequence='magA']");
  await expect(region.locator("[data-loaded-sequence]")).toHaveCount(1);
  await expect(sequence.locator("[data-loaded-sequence] li")).toHaveText(["AP ×1", "FMJ ×3"]);
  await expect(sequence.locator("[data-loaded-sequence] li[data-next]")).toHaveText("AP ×1");
  const runs = await sequence.locator("[data-loaded-sequence] li").evaluateAll((items) => items.map((li) => Math.round(li.getBoundingClientRect().top)));
  expect(new Set(runs).size).toBe(1);
  await expect(magazines.nth(1).locator("td").nth(2)).toHaveText("Empty");
  await expect(controls(1)).toHaveText(["Swap", "Top-Up", "Unload", ""]);
  const swap = controls(1).first();
  await expect(swap).toHaveAttribute("data-magazine-id", "magB");
  await expect(swap).toHaveAttribute("data-weapon-id", "rifle");
  // Installation names the Magazine the Weapon showed installed...
  await expect(controls(0).first()).toHaveAttribute("data-installed-id", "magA");
  await expect(swap).toHaveAttribute("data-installed-id", "magA");
  // ...contents name their own Magazine alone, never the Weapon.
  for (const [row, id] of [[0, "magA"], [1, "magB"], [2, "magE"], [3, "magC"]] as const) {
    for (const action of ["topUpMagazine", "unloadMagazine"]) {
      const button = magazines.nth(row).locator(`[data-action='${action}']`);
      await expect(button).toHaveAttribute("data-magazine-id", id);
      expect(await button.evaluate((el) => [el.hasAttribute("data-weapon-id"), el.hasAttribute("data-installed-id")])).toEqual([false, false]);
    }
    await expect(magazines.nth(row).locator("[data-action='openWorkbench']")).toHaveAttribute("data-item-id", id);
  }
  // Installed rounds are refused, with why; a spare's are its own.
  for (const row of [0, 3]) {
    await expect(magazines.nth(row).locator("[data-action='unloadMagazine']")).toBeDisabled();
    await expect(magazines.nth(row).locator("[data-action='unloadMagazine']")).toHaveAttribute("data-tooltip", /Eject it before changing its rounds/);
  }
  await expect(magazines.nth(2).locator("[data-action='unloadMagazine']")).toBeEnabled();
  await expect(magazines.nth(2)).toContainText("Stored in Pack");
  await expect(magazines.nth(3)).toContainText("In carbine");
  await expect(controls(3).first()).toBeDisabled();
  // No global storage strip for detachable storage.
  await expect(region.locator("[data-storage-controls]")).toHaveCount(0);
  await expect(page.locator("[data-weapon='rifle'] [data-action='openWorkbench']")).toHaveCount(1);
  await expect(region.locator("[data-loose-ammunition]")).toContainText("FMJ ×40");

  // The compact list, with why the stored pistol can't be equipped.
  await expect(page.locator("[data-unequipped-weapon='carbine'] [data-action='equipWeapon']")).toBeEnabled();
  await expect(page.locator("[data-unequipped-weapon='pistol'] [data-action='equipWeapon']")).toBeDisabled();
  await expect(page.locator("[data-unequipped-weapons]")).toContainText("Stored in Pack: take it out in the Inventory to equip it.");

  // Every Weapon's image posts its description, equipped or not; the
  // expand control beside it is a separate button.
  for (const id of ["rifle"]) {
    await expect(page.locator(`[data-weapon='${id}'] .item-image-button`)).toHaveAttribute("data-item-id", id);
  }
  for (const id of ["carbine", "pistol"]) {
    await expect(page.locator(`[data-unequipped-weapon='${id}'] .item-image-button`)).toHaveAttribute("data-action", "postItemDescription");
  }
  await expect(page.locator("[data-weapon='rifle'] .item-image-button")).not.toHaveAttribute("data-expand-key", /./);
});

test("a Weapon loaded with one definition shows no comparison, and its contents once", async ({ page }) => {
  const items = combatActor().map((item) => (item.id === "magA" ? magazine("magA", loaded([[fmj, 4]])) : item));
  await page.setContent(render(["weapon:rifle"], items));
  const region = page.locator("[data-weapon-region='rifle']");
  await expect(region.locator("[data-composition]")).toHaveCount(0);
  await expect(region.locator("[data-next-round]").first()).toContainText("FMJ [FMJ]");
  expect(await blockNames(region)).toEqual(["data-weapon-meta", "dense-table-wrap", "data-weapon-storage"]);
  // One run: the contents say it all, once; no sequence repeats them.
  await expect(region.locator("[data-magazine='magA'] td").nth(2)).toHaveText("FMJ ×4");
  await expect(region.locator("[data-loaded-sequence], [data-magazine-sequence]")).toHaveCount(0);
  await expect(region).not.toContainText("Loaded Sequence");
});

test("a wide comparison scrolls in its own wrap at a narrow sheet, never pushing the Weapon's controls out of sight", async ({ page }) => {
  // Two rounds differing in every compared figure: nine columns.
  const shredder = ammo("shred", "Shredder", 0, { abbreviation: "SH", caliber: "7.62" });
  Object.assign(shredder.system, {
    attackOverrides: { toHit: { type: "add", value: "-5" }, dice: { count: { type: "add", value: "1" } }, pierce: { type: "add", value: "4" }, damageTypes: ["slashing"], specialDamage: { type: "add", value: "2" }, range: { max: { type: "add", value: "50" } }, specialRules: { blast: { mode: "override", formula: "2" } } },
    materials: ["Silver"],
    attackProperties: ["Serrated"],
  });
  const items = combatActor().map((item) => (item.id === "magA" ? magazine("magA", loaded([[shredder, 2], [fmj, 2]])) : item));
  const size = { width: 560, height: 420 };
  await page.setViewportSize({ width: size.width + 40, height: size.height + 40 });
  await page.setContent(render(["weapon:rifle"], items, size));
  const composition = page.locator("[data-composition='rifle-shoot']");
  await expect(composition.locator("thead th[data-column]")).toHaveCount(9);
  // The comparison may scroll sideways in its own wrap; the Weapons table
  // around it doesn't.
  const overflow = (selector: string) => page.locator(selector).first().evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(await overflow("[data-combat-weapons] > .dense-table-wrap")).toBeLessThanOrEqual(1);
  expect(await overflow("[data-weapon-region='rifle'] > .dense-table-wrap:has([data-composition])")).toBeGreaterThan(0);
  // The Weapon row's controls and the installed Magazine's Eject stay
  // within the sheet, where a click lands on them.
  for (const control of ["[data-weapon='rifle'] [data-action='unequipWeapon']", "[data-magazine='magA'] [data-action='ejectMagazine']", "[data-magazine='magA'] [data-action='openWorkbench']"]) {
    await page.locator(control).scrollIntoViewIfNeeded();
    const box = (await page.locator(control).boundingBox())!;
    const content = (await page.locator(".primary-tab-content").boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(content.x + content.width + 1);
    expect(await reachable(page, control)).toBe(true);
  }
});

test("a Weapon with nothing installed offers Install, expecting nothing installed, and still each spare's contents", async ({ page }) => {
  const items = combatActor().map((item) => (item.id === "rifle" ? weapon("rifle", { equipped: true, nickname: "Bessie" }) : item));
  await page.setContent(render(["weapon:rifle"], items));
  const row = page.locator("[data-weapon-detail='rifle'] [data-magazine='magA']");
  const install = row.locator("[data-action='installMagazine']");
  await expect(install).toHaveText("Install");
  await expect(install).toHaveAttribute("data-installed-id", "");
  await expect(row.locator("[data-action='unloadMagazine']")).toBeEnabled();
  await expect(row.locator("[data-action='topUpMagazine']")).toBeEnabled();
});

test("internal storage keeps its contents controls under it, always manageable", async ({ page }) => {
  const tube = { type: "internal", magazineId: "magA", magazine: { name: "", caliber: "7.62", capacity: 36, storageType: "magazine" } };
  const items = combatActor().map((item) => (item.id === "rifle" ? weapon("rifle", { equipped: true, nickname: "Bessie", ammunition: tube }) : item));
  await page.setContent(render(["weapon:rifle"], items));
  const region = page.locator("[data-weapon-region='rifle']");
  await expect(region.locator("[data-magazines]")).toHaveCount(0);
  await expect(region.locator("[data-storage-controls] button")).toHaveText(["Top-Up", "Unload"]);
  await expect(region.locator("[data-storage-controls] button").first()).toBeEnabled();
  await expect(region.locator("[data-storage-controls] button").first()).toHaveAttribute("data-magazine-id", "magA");
});

test("Natural and Other Attacks name their source; Damage Resistance expands into aligned Contributions; shields and Trainings", async ({ page }) => {
  await page.setContent(render(["dr:torso"]));
  // A name that opens its Item is a real button, so the keyboard reaches it.
  await expect(page.locator("[data-combat-natural] tbody tr[data-attack]").getByRole("button", { name: "Claws", exact: true })).toHaveText("Claws");
  await expect(page.locator("a[data-action]")).toHaveCount(0);
  await expect(page.locator("[data-combat-other] tbody tr[data-attack]").getByRole("button", { name: "Psionics", exact: true })).toHaveText("Psionics");
  // An Attack's secondary figures read from the left, not centered.
  const otherFigures = page.locator("[data-combat-other] [data-attack-detail] .dense-table-detail-figures");
  const cell = page.locator("[data-combat-other] [data-attack-detail] > td");
  const [figures, td] = [(await otherFigures.boundingBox())!, (await cell.boundingBox())!];
  const firstChild = (await otherFigures.locator(":scope > *").first().boundingBox())!;
  expect(firstChild.x - td.x).toBeLessThan(40);
  expect(figures.x - td.x).toBeLessThan(40);

  const dr = page.locator("[data-combat-dr]");
  await expect(dr.locator("thead th")).toHaveText(["Damage Resistance", "B", "P", "S", ""]);
  await expect(dr.locator("tr[data-dr-location='torso'] td[data-dr-track]")).toHaveText(["9", "18", "16"]);
  const contributions = dr.locator("tr[data-dr-contribution]");
  await expect(contributions).toHaveCount(6);
  await expect(contributions.locator(".dense-table-indent")).toHaveCount(6);
  await expect(contributions.locator("[style]")).toHaveCount(0);
  // Two sources sharing a name stay apart, each opening its own Item.
  await expect(dr.locator("tr[data-dr-contribution] button", { hasText: "Hardened" })).toHaveCount(2);
  await expect(dr.locator("tr[data-dr-contribution] button[data-item-id='vest']")).toHaveText("Vest");
  await expect(dr.locator("tr[data-dr-contribution]", { hasText: "Vest" }).locator("td.dense-table-value")).toHaveText(["", "+10", "+8"]);
  await expect(dr.getByRole("button", { name: "Armor Fitting" })).toHaveAttribute("data-action", "fitArmor");

  const shields = page.locator("[data-combat-shields]");
  await expect(shields).toHaveAttribute("data-shown-primary", "vest");
  await expect(shields.getByRole("spinbutton", { name: "Vest Integrity" })).toHaveValue("40");
  await expect(shields.getByRole("spinbutton", { name: "Bubble Remaining Delay" })).toHaveValue("0");
  await expect(shields.getByRole("button", { name: "Make Bubble the Primary" })).toHaveAttribute("data-action", "selectPrimaryShield");
  // Never named fields of the sheet's form.
  await expect(shields.locator("input[name]")).toHaveCount(0);
  // Manage, then Refresh, as on the Dashboard.
  expect(await shields.locator("thead button").evaluateAll((els) => els.map((el) => el.getAttribute("data-action")))).toEqual(["manageEnergyShields", "refreshEnergyShields"]);

  await expect(page.locator("[data-combat-weapon-training] li")).toHaveText(["Basic", "Melee"]);
  await expect(page.getByRole("button", { name: "Refund Melee" })).toHaveAttribute("data-training-id", "melee");
  await expect(page.locator("[data-combat-faction-training] li")).toHaveText(["UNSC"]);
});

test("a Lost or Destroyed location names its condition instead of figures, while Broken and an unavailable figure stay distinct", async ({ page }) => {
  const location = (condition: string) => ({ condition, bone: "fracture", splinted: true }) as PcSource["bodyState"][string][string];
  await page.setContent(render([], combatActor(), undefined, undefined, { bodyState: { race: { leftArm: location("lost"), torso: location("destroyed"), head: location("broken") } } }));
  const dr = page.locator("[data-combat-dr]");
  await expect(dr.locator("tr[data-dr-location='leftArm']")).toHaveAttribute("data-dr-disabled", "lost");
  await expect(dr.locator("tr[data-dr-location='leftArm'] [data-dr-condition]")).toHaveText("Lost");
  await expect(dr.locator("tr[data-dr-location='leftArm'] td[data-dr-track]")).toHaveCount(0);
  // The torso keeps its Vest fitted, but shows only its condition.
  await expect(dr.locator("tr[data-dr-location='torso'] [data-dr-condition]")).toHaveText("Destroyed");
  await expect(dr.locator("tr[data-dr-location='torso'] .depleted")).toHaveCount(1);
  // A Broken head still has its figures.
  await expect(dr.locator("tr[data-dr-location='head']")).not.toHaveAttribute("data-dr-disabled");
  await expect(dr.locator("tr[data-dr-location='head'] td[data-dr-track]")).toHaveCount(3);
  await expect(dr.locator("tr[data-dr-location='head'] td[data-dr-track]", { hasText: "—" })).toHaveCount(0);
});

for (const size of [{ width: 800, height: 700 }, { width: 400, height: 700 }]) {
  test(`at ${size.width} wide, short and long Training pills wrap, each a line tall with its label and Refund control centred`, async ({ page }) => {
    const trainings: Trainings = {
      weapon: { basic: { xpCost: 0 }, infantry: { xpCost: 150 }, longRange: { xpCost: 150 }, ordnance: { xpCost: 150 }, melee: { xpCost: 150 } },
      faction: {
        unsc: { name: "UNSC", xpCost: 50 },
        oni: { name: "Office of Naval Intelligence Section Three Special Projects Division", xpCost: 50 },
        cov: { name: "Covenant", xpCost: 50 },
      },
    };
    await page.setContent(render([], combatActor(), size, trainings));
    for (const key of ["weapon", "faction"]) {
      await expectCanonicalPills(page.locator(`[data-combat-${key}-training] ul`));
      const tops = await expectCentredPills(page.locator(`[data-combat-${key}-training] ul`));
      // The long Faction name takes a row of its own at the narrow width:
      // the list wraps rather than overflowing.
      if (size.width === 400 && key === "faction") expect(new Set(tops).size).toBeGreaterThan(1);
    }
    await expect(page.locator("[data-combat-weapon-training] li")).toHaveText(["Basic", "Infantry", "Long Range", "Ordnance", "Melee"]);
    const oni = page.getByRole("button", { name: "Refund Office of Naval Intelligence Section Three Special Projects Division" });
    await expect(oni).toHaveAttribute("data-training-key", "oni");
    await expect(page.locator("[data-faction-training='oni']")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Refund Long Range" })).toHaveAttribute("data-training-id", "longRange");
  });
}

test("Armor Fitting lists each region with Automatic or an explicit location, and says why a region is unmatched, ambiguous or overlapping", async ({ page }) => {
  const options = [{ value: "", label: "Automatic" }, { value: "head", label: "Head" }, { value: "torso", label: "Torso" }];
  const row = (regionId: string, extra: Record<string, unknown>) => ({ armorId: "plate", armorName: "Plate", regionId, regionLabel: regionId, selected: "", stored: "", automatic: null, problem: null, overlaps: "", options, ...extra });
  await page.setContent(renderPage("actors/dialogs/armor-fitting.hbs", {
    sourceItemId: "human",
    rows: [
      row("chest", { automatic: "torso", options: [{ value: "", label: "Automatic (Torso)" }, ...options.slice(1)] }),
      row("helm", { selected: "head", stored: "head", overlaps: "Hood (Head)" }),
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

// ── Layout in the sheet's shell ─────────────────────────────────────────

type Geometry = { gap: number; statistics: number; movement: number; crushed: string[]; scroll: { height: number; client: number }; horizontal: number[] };

async function geometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const content = document.querySelector<HTMLElement>(".primary-tab-content")!;
    const tab = document.querySelector<HTMLElement>("[data-tab='combat']")!;
    // A block crushed by the flex column renders shorter than its content.
    const crushed = Array.from(tab.children).filter((child) => child.getBoundingClientRect().height + 1 < (child as HTMLElement).scrollHeight).map((child) => child.getAttributeNames().find((n) => n.startsWith("data-")) ?? child.tagName);
    const horizontal = [document.querySelector<HTMLElement>(".pc-sheet-body")!, content, tab].map((el) => el.scrollWidth - el.clientWidth);
    return {
      gap: box("[data-movement]").top - box("[data-combat-statistics]").bottom,
      statistics: box("[data-combat-statistics]").height,
      movement: box("[data-movement]").height,
      crushed,
      scroll: { height: content.scrollHeight, client: content.clientHeight },
      horizontal,
    };
  });
}

for (const size of [{ width: 800, height: 700 }, { width: 560, height: 420 }]) {
  test(`at ${size.width}×${size.height}, expanding Weapons pushes later sections down the page's one scroll, never crushing or hiding them`, async ({ page }) => {
    await page.setViewportSize({ width: size.width + 40, height: size.height + 40 });
    await page.setContent(render([], twoWeapons(), size));
    const collapsed = await geometry(page);

    await page.setContent(render(["weapon:rifle", "weapon:carbine", "unequipped", "dr:torso"], twoWeapons(), size));
    const expanded = await geometry(page);
    await expect(page.locator("[data-weapon-detail]")).toHaveCount(2);
    expect(expanded.crushed).toEqual([]);
    expect(expanded.scroll.height).toBeGreaterThan(expanded.scroll.client);
    expect(expanded.statistics).toBeCloseTo(collapsed.statistics, 0);
    expect(expanded.movement).toBeCloseTo(collapsed.movement, 0);
    // The two header tables, spaced by the standard gap (0.5rem).
    expect(collapsed.gap).toBeCloseTo(8, 0);
    expect(expanded.gap).toBeCloseTo(8, 0);
    // No sheet-wide sideways scroll: wide tables scroll in their own wrap.
    for (const overflow of expanded.horizontal) expect(overflow).toBeLessThanOrEqual(1);

    // The navigation stays outside the scroll; the last section's control
    // is reachable by scrolling, and nothing covers it.
    const nav = (await page.locator("nav.primary-tabs").boundingBox())!;
    await page.locator(".primary-tab-content").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(page.locator("nav.primary-tabs")).toBeInViewport();
    expect((await page.locator("nav.primary-tabs").boundingBox())!.y).toBeCloseTo(nav.y, 0);
    const add = page.getByRole("button", { name: "Purchase Faction Training" });
    await expect(add).toBeInViewport();
    expect(await add.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    })).toBe(true);
  });
}
