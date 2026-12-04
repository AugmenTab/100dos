// Browser-tier coverage for the Armor Item sheet: its five tabs, the
// Details and Protection tabs, the physical sidebar, and the protective
// region editor's rendered form. Opening dialogs, linked-rating typing and
// persistence need Foundry and are e2e.
import { expect, test, type Page } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { type ArmorTab, armorSystem, buildArmorContext } from "./support/armor-context.js";
import { type ArmorData, type ArmorProtection } from "../../src/module/items/armor.js";
import { armorProtectionDialogContext } from "../../src/module/sheets/items/armor-context.js";
import { BODY_LOCATION_TYPES, LOCATION_PLACEMENTS } from "../../src/module/body-location.js";

const PARTIALS = [
  "items/item-header.hbs",
  "items/shell/description-tab.hbs",
  "items/shell/details-tab.hbs",
  "items/shell/changes-tab.hbs",
  "items/shell/links-tab.hbs",
  "items/shell/physical-sidebar.hbs",
  "items/armor-details-fields.hbs",
  "items/armor-protection-tab.hbs",
];

async function renderArmor(page: Page, system: ArmorData, tab: ArmorTab = "details", legacyQuantity: number | null = null) {
  await page.setContent(renderPage("items/shell/item-shell.hbs", buildArmorContext(system, tab, legacyQuantity), { partials: PARTIALS }));
  return page.locator(`.tab[data-group="primary"][data-tab="${tab}"]`);
}

function region(type: ArmorProtection["location"]["type"], label: string, placement: ArmorProtection["location"]["placement"], order: number, p: number, s: number, b: number, hp: number): ArmorProtection {
  return { location: { type, label, placement, order }, rating: { piercing: p, slashing: s, bludgeoning: b }, permutationHardpoints: hp };
}

const humanoid: ArmorData["protection"] = {
  k6: region("leg", "Right Leg", "right", 0, 16, 21, 14, 3),
  k1: region("head", "Head", "none", 0, 16, 19, 13, 3),
  k3: region("arm", "Left Arm", "left", 0, 18, 23, 16, 2),
  k2: region("torso", "Torso", "none", 0, 25, 25, 25, 6),
  k4: region("arm", "Right Arm", "right", 0, 15, 20, 13, 2),
  k5: region("leg", "Left Leg", "left", 0, 16, 21, 14, 3),
};

const centaur: ArmorData["protection"] = {
  c9: region("leg", "Rear Right Leg", "right", 1, 10, 12, 8, 3),
  c1: region("head", "Head", "none", 0, 16, 19, 13, 3),
  c3: region("torso", "Lower Torso", "none", 1, 17, 22, 15, 6),
  c2: region("torso", "Upper Torso", "none", 0, 17, 22, 15, 6),
  c4: region("arm", "Left Arm", "left", 0, 18, 23, 16, 2),
  c5: region("arm", "Right Arm", "right", 0, 15, 20, 13, 2),
  c6: region("leg", "Front Left Leg", "left", 0, 16, 21, 14, 3),
  c7: region("leg", "Front Right Leg", "right", 0, 16, 21, 14, 3),
  c8: region("leg", "Rear Left Leg", "left", 1, 10, 12, 8, 3),
};

test("Armor uses the shared shell with Description, Details, Protection, Changes and Links, and the physical sidebar without Quantity", async ({ page }) => {
  // An equipped Standard suit, as prepared: a stale stored felt base of 99
  // and a derived felt weight of a quarter of 40.
  const contributions = [{ label: "Weight", value: 40 }, { label: "Equipped, Standard (×0.25)", value: -30 }];
  await renderArmor(page, armorSystem({ equipped: true, weight: { actual: { base: 40, each: 40, total: 40, contributions: [] }, felt: { base: 99, each: 10, total: 10, contributions } } }));
  await expect(page.locator('nav[data-group="primary"]').getByRole("tab")).toHaveText(["Description", "Details", "Protection", "Changes", "Links"]);
  await expect(page.locator(".dos100-item-sidebar .pc-section-heading")).toHaveText("Armor");
  for (const name of ["system.carried", "system.equipped", "system.actions.pinned"]) await expect(page.locator(`input[name="${name}"]`)).toHaveCount(1);
  await expect(page.locator('input[name="system.active"]')).toHaveCount(0);
  await expect(page.locator('input[name="system.quantity"]')).toHaveCount(0);
  await expect(page.locator("input[data-weight-actual]")).toHaveValue("40");
  // Felt Weight is derived: shown read-only and never submitted, with the
  // breakdown as its tooltip.
  await expect(page.locator('input[name="system.weight.felt.base"]')).toHaveCount(0);
  const felt = page.locator("input[data-weight-felt-derived]");
  await expect(felt).toHaveValue("10");
  await expect(felt).toHaveAttribute("readonly", "");
  await expect(felt).not.toHaveAttribute("name");
  const tooltip = (await felt.getAttribute("data-tooltip-html")) ?? "";
  for (const text of ["Felt Weight", "Weight", "40", "Equipped, Standard (×0.25)", "-30"]) expect(tooltip).toContain(text);
  await expect(page.locator('input[name="system.price.base"]')).toHaveCount(1);
  await expect(page.locator("[data-breakpoints]")).toHaveCount(0);
  // Each tab's panel is present, so Changes and Links work as on any Item.
  for (const tab of ["description", "details", "protection", "changes", "links"]) {
    await expect(page.locator(`section[data-group="primary"][data-tab="${tab}"]`)).toHaveCount(1);
  }
});

test("Details authors nickname, both classifications, Weapon Hardpoints, Don and Doff, then the shared Actions", async ({ page }) => {
  const details = await renderArmor(page, armorSystem({
    nickname: "Old Faithful",
    powerType: "powered",
    weightClass: "heavy",
    weaponHardpoints: 4,
    don: { value: 16, unit: "minute" },
    doff: { value: 8, unit: "halfAction" },
  }));
  await expect(details.locator('input[name="system.nickname"]')).toHaveValue("Old Faithful");
  await expect(details.locator('select[name="system.powerType"] option')).toHaveText(["Standard", "Semi-Powered", "Powered"]);
  await expect(details.locator('select[name="system.powerType"] option:checked')).toHaveText("Powered");
  await expect(details.locator('select[name="system.weightClass"] option')).toHaveText(["Unspecified", "Light", "Medium", "Heavy"]);
  await expect(details.locator('select[name="system.weightClass"] option:checked')).toHaveText("Heavy");
  await expect(details.locator('input[name="system.weaponHardpoints"]')).toHaveValue("4");
  await expect(details.locator('input[name="system.weaponHardpoints"]')).toHaveAttribute("min", "0");
  await expect(details.locator('input[name="system.weaponHardpoints"]')).toHaveAttribute("step", "1");

  const don = details.locator('[data-equip-time="don"]');
  await expect(don.locator("label")).toHaveText("Don");
  await expect(don.locator('input[name="system.don.value"]')).toHaveValue("16");
  await expect(don.locator('select[name="system.don.unit"] option')).toHaveText(["Half Actions", "Rounds", "Seconds", "Minutes", "Hours"]);
  await expect(don.locator('select[name="system.don.unit"] option:checked')).toHaveText("Minutes");
  await expect(don.locator("select")).toHaveAttribute("aria-label", "Don unit");
  const doff = details.locator('[data-equip-time="doff"]');
  await expect(doff.locator('input[name="system.doff.value"]')).toHaveValue("8");
  await expect(doff.locator('select[name="system.doff.unit"] option:checked')).toHaveText("Half Actions");

  await expect(details.locator('button[data-action="addAction"]')).toHaveCount(1);
  await expect(details.locator(".dos100-item-notes")).toHaveCount(1);
  await expect(details.locator('input[name="system.identifier"]')).toHaveCount(1);
  await expect(details.locator("[data-legacy-quantity]")).toHaveCount(0);
});

test("an unclassified suit shows its weight class as Unspecified", async ({ page }) => {
  const details = await renderArmor(page, armorSystem());
  await expect(details.locator('select[name="system.weightClass"] option:checked')).toHaveText("Unspecified");
  await expect(details.locator('select[name="system.weightClass"] option:checked')).toHaveAttribute("value", "");
  await expect(details.locator('select[name="system.powerType"] option:checked')).toHaveText("Standard");
});

test("an empty profile says it protects nothing and offers the standard humanoid regions", async ({ page }) => {
  const protection = await renderArmor(page, armorSystem(), "protection");
  await expect(protection.locator(".dense-table-empty-state")).toHaveText("No protective regions defined yet. Armor with none protects nothing.");
  await expect(protection.locator("tfoot")).toHaveCount(0);
  await expect(protection.locator('button[data-action="addHumanoidProtection"]')).toHaveText("Add Standard Humanoid Regions");
  await expect(protection.locator('thead button[data-action="addProtection"]')).toHaveAttribute("aria-label", "Add Protective Region");
});

test("Protection lists uniform and differentiated regions in anatomical order, with derived Universal and 19 total Hardpoints", async ({ page }) => {
  const protection = await renderArmor(page, armorSystem({ protection: humanoid }), "protection");
  await expect(protection.locator("thead th abbr")).toHaveText(["P", "S", "B", "U", "HP"]);
  await expect(protection.locator("thead th abbr").nth(3)).toHaveAttribute("data-tooltip", "Universal: the lowest of the three ratings.");
  const rows = protection.locator("tbody tr");
  await expect(rows.locator("td:first-child")).toHaveText(["Head", "Torso", "Left Arm", "Right Arm", "Left Leg", "Right Leg"]);
  // A uniform modern region and a differentiated medieval one.
  const torso = protection.locator('tr[data-protection-id="k2"]');
  await expect(torso.locator("[data-rating]")).toHaveText(["25", "25", "25", "25"]);
  const leftArm = protection.locator('tr[data-protection-id="k3"]');
  await expect(leftArm.locator("[data-rating]")).toHaveText(["18", "23", "16", "16"]);
  await expect(leftArm.locator("td").nth(1)).toHaveText("Arm");
  await expect(leftArm.locator("td").nth(1)).toHaveAttribute("data-tooltip", "Left · Order 0");
  await expect(leftArm.locator("[data-hardpoints]")).toHaveText("2");
  for (const action of ["editProtection", "duplicateProtection", "deleteProtection"]) {
    await expect(leftArm.locator(`[data-action="${action}"]`)).toHaveAttribute("data-identifier", "k3");
  }
  await expect(leftArm.locator('[data-action="duplicateProtection"]')).toHaveAttribute("aria-label", "Duplicate Left Arm");
  await expect(protection.locator("tfoot th")).toHaveText("Total Permutation Hardpoints");
  await expect(protection.locator("[data-hardpoints-total]")).toHaveText("19");
  await expect(protection.locator('[data-action="addHumanoidProtection"]')).toHaveCount(0);
});

test("a nine-region centaur profile renders every region, several per category, totalling 31 Hardpoints", async ({ page }) => {
  const protection = await renderArmor(page, armorSystem({ protection: centaur, weaponHardpoints: 8 }), "protection");
  await expect(protection.locator("tbody tr td:first-child")).toHaveText([
    "Head",
    "Upper Torso",
    "Lower Torso",
    "Left Arm",
    "Right Arm",
    "Front Left Leg",
    "Front Right Leg",
    "Rear Left Leg",
    "Rear Right Leg",
  ]);
  await expect(protection.locator('tr[data-protection-id="c8"] [data-rating="universal"]')).toHaveText("8");
  await expect(protection.locator("[data-hardpoints-total]")).toHaveText("31");
});

test("a legacy stack's notice offers Split into N or Keep as One; a legacy zero offers only Keep", async ({ page }) => {
  const details = await renderArmor(page, armorSystem(), "details", 3);
  const notice = details.locator("[data-legacy-quantity]");
  await expect(notice).toContainText("recorded with a quantity of 3");
  await expect(notice.locator('[data-action="splitLegacyStack"]')).toHaveText("Split into 3");
  await expect(notice.locator('[data-action="keepLegacyAsOne"]')).toHaveText("Keep as One");
  await renderArmor(page, armorSystem(), "details", 0);
  await expect(page.locator('[data-action="splitLegacyStack"]')).toHaveCount(0);
  await expect(page.locator('[data-action="keepLegacyAsOne"]')).toHaveCount(1);
});

test("the Armor sheet never overflows; the Protection table fits at the default width and scrolls within itself below it", async ({ page }) => {
  const overflow = (selector: string) => page.locator(selector).evaluate((el) => el.scrollWidth - el.clientWidth);
  for (const width of [480, 640, 820]) {
    await page.setViewportSize({ width, height: 800 });
    await renderArmor(page, armorSystem({ protection: centaur }), "protection");
    expect(await overflow(".dos100-item-shell"), `shell at ${width}`).toBeLessThanOrEqual(2);
  }
  // 820 is the sheet's default width.
  expect(await overflow(".dos100-armor-protection")).toBeLessThanOrEqual(2);
});

// The region editor's form, from the context the dialog itself builds.
function dialog(current: ArmorProtection) {
  const fields = (location: ArmorProtection["location"]) => ({
    label: location.label,
    order: location.order,
    types: BODY_LOCATION_TYPES.map((value) => ({ value, label: value, selected: value === location.type })),
    placements: LOCATION_PLACEMENTS.map((value) => ({ value, label: value, selected: value === location.placement })),
  });
  return renderPage("items/dialogs/armor-protection.hbs", armorProtectionDialogContext("d", current, fields), { partials: ["items/dialogs/body-location-fields.hbs"] });
}

test("the region editor has the anatomical fields, three ratings, a read-only Universal and Permutation Hardpoints", async ({ page }) => {
  await page.setContent(dialog(region("arm", "Left Arm", "left", 0, 18, 23, 16, 2)));
  for (const name of ["label", "type", "placement", "order", "piercing", "slashing", "bludgeoning", "permutationHardpoints"]) {
    await expect(page.locator(`[name="${name}"]`)).toBeVisible();
  }
  await expect(page.locator('[name="identifier"]')).toHaveCount(0);
  await expect(page.locator('input[name="label"]')).toHaveValue("Left Arm");
  await expect(page.locator('select[name="type"] option:checked')).toHaveText("arm");
  await expect(page.locator('select[name="placement"] option:checked')).toHaveText("left");
  await expect(page.locator("[data-armor-rating] .eyebrow-label")).toHaveText(["Piercing", "Slashing", "Bludgeoning", "Universal"]);
  for (const [name, value] of [["piercing", "18"], ["slashing", "23"], ["bludgeoning", "16"], ["permutationHardpoints", "2"]]) {
    const input = page.locator(`input[name="${name}"]`);
    await expect(input).toHaveValue(value!);
    await expect(input).toHaveAttribute("min", "0");
    await expect(input).toHaveAttribute("step", "1");
  }
  // Universal is a read-only number field like its siblings, never submitted.
  const universal = page.locator("input[data-universal]");
  await expect(universal).toHaveValue("16");
  await expect(universal).toHaveAttribute("readonly", "");
  await expect(universal).not.toHaveAttribute("name");
  // Differentiated ratings start Independent, so nothing is overwritten.
  // The mode is a toggle button beside the Armor Rating heading, not a
  // checkbox, and never submits the form.
  const toggle = page.locator("button[data-link-ratings]");
  await expect(page.locator('input[type="checkbox"]')).toHaveCount(0);
  await expect(toggle).toHaveAttribute("type", "button");
  await expect(toggle).toHaveAttribute("data-action", "toggleRatingsLinked");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toHaveText("Independent");
  await expect(toggle.locator("i")).toHaveClass("fa-solid fa-link-slash");
  await expect(toggle.locator("..").locator(".eyebrow-label")).toHaveText("Armor Rating");
  await expect(page.locator("[data-link-hint]")).toBeHidden();
  await expect(page.locator("button[data-suggest-hardpoints]")).toHaveText("Suggest");
});

test("the region editor starts Linked when the ratings are equal", async ({ page }) => {
  await page.setContent(dialog(region("head", "", "none", 0, 0, 0, 0, 0)));
  const toggle = page.locator("button[data-link-ratings]");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveText("Linked");
  await expect(toggle.locator("i")).toHaveClass("fa-solid fa-link");
  await expect(page.locator("input[data-universal]")).toHaveValue("0");
});
