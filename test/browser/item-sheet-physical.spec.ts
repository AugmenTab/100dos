// The shared physical fields as Item sheets render them: authored unit
// values are inputs; derived and assembled figures are read-only.
import { expect, test } from "@playwright/test";
import { renderPage } from "./support/render.js";
import { type WeaponAmmunitionStatus, type WeaponSystem, weaponContext } from "../../src/module/sheets/items/weapon-context.js";

function physical(system: Record<string, unknown>, flags: { quantityEditable?: boolean; hasAssembled?: boolean }): string {
  return renderPage("items/physical-fields.hbs", { sheetId: "s", item: { system }, ...flags });
}

const weight = (base: number, quantity = 1) => ({
  actual: { base, each: base, total: base * quantity },
  felt: { base, each: base, total: base * quantity },
});

test("a stack shows its authored unit price and its derived total value", async ({ page }) => {
  await page.setContent(physical({ quantity: 50, weight: weight(0.01, 50), price: { base: 2, each: 2, total: 100 } }, { quantityEditable: true }));
  await expect(page.locator('input[name="system.price.base"]')).toHaveValue("2");
  await expect(page.locator("[data-price-total]")).toHaveText("100");
});

const shotgun: WeaponSystem = {
  nickname: "",
  classification: { category: "firearm", type: "shotgun" },
  wielding: "twoHanded",
  breakpoints: { value: 100, max: 100 },
  vehicleWeaponPoints: null,
  rails: null,
  range: { optimal: null, reach: null },
  ammunition: { type: "internal", magazine: { name: "Tube", caliber: "12ga", capacity: 6, storageType: "tube" }, magazineId: null },
  reloadTime: null,
};

function weaponDetails(status: WeaponAmmunitionStatus): string {
  const system = { ...shotgun, weight: weight(3), price: { base: 100, each: 100, total: 100 } };
  return renderPage(
    "items/weapon-details-fields.hbs",
    { sheetId: "w", item: { name: "Shotgun", system }, weapon: weaponContext(shotgun, status), hasAssembled: false },
    { partials: ["items/physical-fields.hbs"] },
  );
}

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
  await expect(installed.locator('button[data-action="openMagazine"]')).toHaveAttribute("data-identifier", "m");
  await expect(page.locator('[data-action="openWorkbench"]')).toHaveCount(1);

  await page.setContent(weaponDetails({ owned: true, magazine: null }));
  await expect(page.locator("[data-internal-missing]")).toHaveText("This Weapon's internal Magazine is missing.");
});

test("a non-stacking assembled Item shows no stack total, only its assembled figures", async ({ page }) => {
  await page.setContent(physical({ weight: { ...weight(3), assembled: 3.5 }, price: { base: 100, each: 100, total: 100, assembled: 116 } }, { hasAssembled: true }));
  await expect(page.locator("[data-price-total]")).toHaveCount(0);
  await expect(page.locator("[data-assembled-summary]")).toContainText("116");
});
