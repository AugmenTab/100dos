// The physical properties as Item sheets render them: authored unit values
// are sidebar inputs, derived stack and assembled figures are in each
// row's tooltip, and none of them remain in Details.
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { gearContext } from "../../src/module/sheets/items/gear-context.js";
import { physicalSidebarContext } from "../../src/module/sheets/items/physical-sidebar-context.js";
import { type WeaponAmmunitionStatus, type WeaponSystem, weaponContext } from "../../src/module/sheets/items/weapon-context.js";

function sidebar(system: Record<string, unknown>, type = ""): string {
  return renderPage("items/shell/physical-sidebar.hbs", { sheetId: "s", item: { system }, ...physicalSidebarContext(system, type) });
}

const weight = (base: number, quantity = 1) => ({
  actual: { base, each: base, total: base * quantity },
  felt: { base, each: base, total: base * quantity },
});

test("a stack's sidebar, set off by a rule, edits unit Quantity, Weight, Felt Weight, Price and Carrying Units, and gives the stack totals in tooltips", async ({ page }) => {
  await page.setContent(sidebar({ quantity: 50, weight: weight(0.01, 50), price: { base: 2, each: 2, total: 100 }, carryingUnits: 0.02 }, "ammunition"));
  await expect(page.locator("hr + [data-physical-sidebar]")).toHaveCount(1);
  await expect(page.locator("[data-physical-sidebar] input")).toHaveCount(5);
  const names = await page.locator("[data-physical-sidebar] input").evaluateAll((inputs) =>
    inputs.map((input) => input.getAttribute("name") ?? (input.hasAttribute("data-weight-actual") ? "actual" : "?")));
  expect(names).toEqual(["system.quantity", "actual", "system.weight.felt.base", "system.price.base", "system.carryingUnits"]);
  await expect(page.locator('input[name="system.carryingUnits"]')).toHaveValue("0.02");
  await expect(page.locator("[data-units-breakdown]")).toHaveAttribute("data-tooltip", "Stack: 1 Units");
  await expect(page.locator('input[name="system.quantity"]')).toHaveValue("50");
  await expect(page.locator("input[data-weight-actual]")).toHaveValue("0.01");
  await expect(page.locator('input[name="system.weight.felt.base"]')).toHaveAttribute("data-tooltip", "Follows Weight unless set separately.");
  await expect(page.locator('input[name="system.price.base"]')).toHaveValue("2");
  await expect(page.locator("[data-weight-breakdown]")).toHaveAttribute("data-tooltip", "Stack: 0.5 kgs");
  await expect(page.locator("[data-price-breakdown]")).toHaveAttribute("data-tooltip", "Stack Value: 100");
  await expect(page.locator("[data-breakpoints]")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("cR");
});

test("a Weapon's sidebar has no Quantity, gives assembled figures in tooltips, and holds its Breakpoints", async ({ page }) => {
  await page.setContent(sidebar({
    weight: { ...weight(3), assembled: 3.5 },
    price: { base: 100, each: 100, total: 100, assembled: 116 },
    breakpoints: { value: 100, max: 200 },
  }));
  await expect(page.locator('input[name="system.quantity"]')).toHaveCount(0);
  await expect(page.locator("[data-price-breakdown]")).toHaveAttribute("data-tooltip", "Assembled: 116 — Includes everything installed in, attached to, or stored in it.");
  await expect(page.locator("[data-weight-breakdown]")).toHaveAttribute("aria-label", "Assembled: 3.5 kgs");
  const breakpoints = page.locator("[data-breakpoints]");
  await expect(breakpoints.locator('input[name="system.breakpoints.value"]')).toHaveValue("100");
  await expect(breakpoints.locator("input[data-breakpoints-max]")).toHaveValue("200");
  await expect(breakpoints.locator("[data-condition]")).toHaveText("Damaged");
});

test("every physical Item authors a free-form Faction, and nothing else about availability", async ({ page }) => {
  await page.setContent(renderPage("items/shell/availability.hbs", { sheetId: "s", item: { system: { faction: "UNSC" } } }));
  const faction = page.locator('input[name="system.faction"]');
  await expect(faction).toHaveValue("UNSC");
  await expect(faction).toHaveAttribute("placeholder", "None");
  await expect(page.locator('label[for="s-faction"]')).toHaveText("Faction");
  await expect(page.locator('input[name="system.civilian"], input[type="checkbox"]')).toHaveCount(0);

  await page.setContent(renderPage("items/shell/availability.hbs", { sheetId: "s", item: { system: { faction: "" } } }));
  await expect(page.locator('input[name="system.faction"]')).toHaveValue("");
});

const shotgun: WeaponSystem = {
  nickname: "",
  classification: { category: "firearm", type: "shotgun" },
  wielding: "twoHanded",
  vehicleWeaponPoints: null,
  rails: null,
  range: { optimal: null, reach: null },
  ammunition: { type: "internal", magazine: { name: "Tube", caliber: "12ga", capacity: 6, storageType: "tube" }, magazineId: null },
  stacking: { type: "individual" },
  reloadTime: null,
};

function weaponDetails(status: WeaponAmmunitionStatus, overrides: Partial<WeaponSystem> = {}): string {
  const authored = { ...shotgun, ...overrides };
  const system = { ...authored, weight: weight(3), price: { base: 100, each: 100, total: 100 } };
  return renderPage(
    "items/weapon-details-fields.hbs",
    { sheetId: "w", item: { name: "Shotgun", system }, weapon: weaponContext(authored, status), gear: gearContext({ ...authored, actions: { uses: { per: "unlimited", value: 0, max: 0, formula: "" } } }) },
    { partials: ["items/gear-details-fields.hbs"] },
  );
}

test("a Weapon's identity is toggled in its Details, refused with a reason while it takes ammunition, and a stack's ammunition is locked", async ({ page }) => {
  const world = { owned: false, magazine: null };
  const toggle = page.locator('[data-action="toggleStacking"]');
  const ammunition = page.locator("select[data-ammunition-type]");

  await page.setContent(weaponDetails(world, { ammunition: { type: "none" } }));
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toContainText("Individual");
  await expect(ammunition).toBeEnabled();

  await page.setContent(weaponDetails(world));
  await expect(page.locator("body")).toContainText("Individual");
  expect(await page.locator("[data-tooltip]").evaluateAll((all) => all.map((e) => e.getAttribute("data-tooltip")).join("|"))).toContain("ammunition");

  await page.setContent(weaponDetails(world, { ammunition: { type: "none" }, stacking: { type: "stack", quantity: 6 } }));
  await expect(toggle).toContainText("Stack");
  await expect(ammunition).toBeDisabled();
  await expect(ammunition).toHaveAttribute("data-tooltip", /Shotgun/);
});

test("a Single Loading Weapon has no Base Reload Time", async ({ page }) => {
  const unowned = { owned: false, magazine: null };
  await page.setContent(weaponDetails(unowned, { reloadTime: { type: "time", base: "2" } }));
  const singleLoading = page.locator("input[data-toggle-single-loading]");
  await expect(singleLoading).not.toBeChecked();
  await expect(page.locator('input[name="system.reloadTime.base"]')).toHaveValue("2");

  await page.setContent(weaponDetails(unowned, { reloadTime: { type: "singleLoading" } }));
  await expect(singleLoading).toBeChecked();
  await expect(page.locator('input[name="system.reloadTime.base"]')).toHaveCount(0);
});

test("Weapon Details holds none of the sidebar's physical properties", async ({ page }) => {
  await page.setContent(weaponDetails({ owned: false, magazine: null }));
  for (const moved of ['input[name="system.price.base"]', "input[data-weight-actual]", '[name="system.weight.felt.base"]', "input[data-breakpoints-max]", '[name="system.breakpoints.value"]']) {
    await expect(page.locator(moved), moved).toHaveCount(0);
  }
});

test("an internal Magazine is authored on the unowned Weapon and presented from the actual Magazine once owned", async ({ page }) => {
  await page.setContent(weaponDetails({ owned: false, magazine: null }));
  await expect(page.locator("[data-internal-definition]")).toHaveCount(1);
  await expect(page.locator('input[name="system.ammunition.magazine.capacity"]')).toHaveValue("6");
  await expect(page.locator("[data-installed-magazine]")).toHaveCount(0);
  await expect(page.locator('[data-action="openWorkbench"]')).toHaveCount(0);

  await page.setContent(weaponDetails({ owned: true, magazine: { id: "m", name: "Long Tube", count: 2, capacity: 8, caliber: "12 ga", storageType: "tube" } }));
  await expect(page.locator("[data-internal-definition]")).toHaveCount(0);
  await expect(page.locator('[name^="system.ammunition.magazine"]')).toHaveCount(0);
  const installed = page.locator("[data-installed-magazine]");
  await expect(installed.locator("[data-magazine-name]")).toHaveText("Long Tube");
  await expect(installed.locator("[data-magazine-count]")).toHaveText("2 / 8");
  await expect(installed.locator("[data-magazine-caliber]")).toHaveText("12 ga");
  await expect(installed.locator("[data-magazine-storage]")).toHaveText("Tube");
  // Open Magazine and Open Workbench share one row.
  const openMagazine = page.locator('button[data-action="openMagazine"]');
  await expect(openMagazine).toHaveAttribute("data-identifier", "m");
  await expect(page.locator('[data-action="openWorkbench"]')).toHaveCount(1);
  const magazineBox = await openMagazine.boundingBox();
  const workbenchBox = await page.locator('[data-action="openWorkbench"]').boundingBox();
  expect(Math.abs(magazineBox!.y - workbenchBox!.y)).toBeLessThan(2);
  expect(magazineBox!.x).toBeLessThan(workbenchBox!.x);

  await page.setContent(weaponDetails({ owned: true, magazine: null }));
  await expect(page.locator("[data-internal-missing]")).toHaveText("This Weapon's internal Magazine is missing.");
});
