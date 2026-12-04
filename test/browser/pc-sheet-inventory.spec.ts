// Lightweight-tier coverage of the Inventory tab's rendering. Toggling,
// creating and duplicating rows (data-action dispatch and persistence) is
// real-Foundry.
import { expect, test } from "@playwright/test";
import { buildInventoryContext } from "./support/inventory-context.js";
import { ammo, detachable, loaded } from "../../src/module/inventory/test-fixtures.js";
import { renderPage } from "./support/render.js";

const PARTIALS = [
  "actors/pc/inventory/table-with-actions.hbs",
  "actors/pc/inventory/table-with-slot.hbs",
  "actors/pc/inventory/table-simple.hbs",
  "actors/pc/inventory/table-physical.hbs",
  "actors/pc/inventory/table-ammunition.hbs",
  "actors/pc/inventory/table-magazines.hbs",
  "actors/pc/inventory/physical-cells.hbs",
  "actors/pc/inventory/row-controls.hbs",
];

function renderInventory(overrides: Parameters<typeof buildInventoryContext>[0] = {}): string {
  return renderPage("actors/pc/inventory.hbs", buildInventoryContext(overrides), { partials: PARTIALS, wrapperClass: "pc-sheet-body" });
}

test("the carrying-capacity Top Summary and Bottom Reference render stored Encumbrance/Finances data", async ({ page }) => {
  await page.setContent(
    renderInventory({
      encumbrance: { carried: 45, felt: 38, total: 127 },
      financesCarried: 1250,
      thresholds: { carry: 20, lift: 35, push: 60 },
    }),
  );

  const encumbranceSection = page.locator(".pc-inventory-encumbrance");
  await expect(encumbranceSection).toContainText("45 kgs");
  await expect(encumbranceSection).toContainText("38 kgs");
  await expect(encumbranceSection).toContainText("127 kgs");
  await expect(encumbranceSection).toContainText("1,250");

  await expect(encumbranceSection).toContainText("20 kgs");
  await expect(encumbranceSection).toContainText("35 kgs");
  await expect(encumbranceSection).toContainText("60 kgs");
  const liftCell = encumbranceSection.locator('[data-tooltip-html*="Lift"]');
  await expect(liftCell).toHaveAttribute("data-tooltip-html", /Base/);
});

test("fly renders no bars when the Actor has no Flight movement mode (thresholds.fly is null)", async ({ page }) => {
  await page.setContent(renderInventory({ encumbranceBands: [] }));
  await expect(page.locator(".pc-encumbrance-bar-fill")).toHaveCount(0);
});

test("empty Inventory sections render their own localized empty state", async ({
  page,
}) => {
  await page.setContent(renderInventory());

  for (const [region, message] of [
    ["Weapons", "No Weapons recorded yet."],
    ["Armor", "No Armor recorded yet."],
    ["Magazines", "No Magazines recorded yet."],
    ["Equipment", "No Equipment recorded yet."],
    ["Consumables", "No Consumables recorded yet."],
    ["Miscellaneous", "No Miscellaneous Items recorded yet."],
    ["Containers", "No Containers recorded yet."],
  ] as const) {
    await expect(page.getByRole("region", { name: region })).toContainText(message);
  }
});

test("the carrying-capacity section remains usable, without overflow, at representative sheet widths", async ({ page }) => {
  await page.setContent(
    renderInventory({
      encumbrance: { carried: 45, felt: 38, total: 127 },
      encumbranceBands: [
        { labelKey: "normal", thresholdValue: 10, fillPercent: 100 },
        { labelKey: "encumbered", thresholdValue: 20, fillPercent: 100 },
        { labelKey: "heavy", thresholdValue: 45, fillPercent: 72 },
        { labelKey: "maximumLoad", thresholdValue: 70, fillPercent: 0 },
      ],
    }),
  );

  const encumbranceSection = page.locator(".pc-inventory-encumbrance");
  for (const width of [1000, 720, 400]) {
    await page.setViewportSize({ width, height: 2000 });
    await expect(page.locator(".pc-encumbrance-bar-fill")).toHaveCount(4);
    const overflow = await encumbranceSection.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  }
});

test("Weapons, Ammunition and Magazines show their names, and where each Magazine is", async ({ page }) => {
  const physical = { carried: true, equipped: false, weight: { actual: { total: 3.4 }, felt: { total: 3.4 } } };
  const fmj = ammo("fmj", "Full Metal Jacket", 40, { abbreviation: "FMJ" });
  await page.setContent(
    renderInventory({
      items: [
        { id: "w1", name: "MA5B Assault Rifle", img: "", type: "weapon", system: { ...physical, nickname: "Betty", ammunition: detachable("m1") } },
        { id: "w2", name: "M90 Shotgun", img: "", type: "weapon", system: { ...physical, nickname: "", ammunition: { type: "internal", magazineId: "m2", magazine: { name: "", caliber: "8 gauge", capacity: 6, storageType: "tube" } } } },
        { id: "w3", name: "Combat Knife", img: "", type: "weapon", system: { ...physical, nickname: "", ammunition: { type: "none" } } },
        { id: "m1", name: "32-Round Box", img: "", type: "magazine", system: { ...physical, nickname: "", caliber: "9mm", capacity: 32, storage: loaded([[fmj, 12]]) } },
        { id: "m2", name: "M90 Tube", img: "", type: "magazine", system: { ...physical, nickname: "", caliber: "8 gauge", capacity: 6, storage: loaded([]) } },
        { id: "a1", name: "Full Metal Jacket", img: "", type: "ammunition", system: { ...physical, ...fmj.system } },
      ],
    }),
  );

  const weapons = page.getByRole("region", { name: "Weapons" });
  // The inventory names Items as what they are, never by nickname.
  await expect(weapons.locator('[data-item-row="w1"]')).toContainText("MA5B Assault Rifle");
  await expect(page.getByText("Betty")).toHaveCount(0);
  // Ammunition status belongs to the Combat tab, not the Inventory.
  await expect(weapons.locator("[data-ammunition-status]")).toHaveCount(0);
  // Weapons and Magazines are worked on from their sheets (and later the
  // Combat tab): no Inventory row opens a Workbench.
  await expect(page.locator('[data-action="openWorkbench"]')).toHaveCount(0);

  // Rows drag to other Actors through Foundry's ActorSheetV2, which drags
  // `.draggable` elements by their data-item-id. A locked internal
  // Magazine only travels with its Weapon.
  for (const id of ["w1", "a1", "m1"]) {
    await expect(page.locator(`[data-item-row="${id}"]`), id).toHaveClass(/\bdraggable\b/);
    await expect(page.locator(`[data-item-row="${id}"]`), id).toHaveAttribute("data-item-id", id);
  }
  await expect(page.locator('[data-item-row="m2"]')).not.toHaveClass(/\bdraggable\b/);
  await expect(page.locator('[data-item-row="m2"]')).not.toHaveAttribute("data-item-id", /./);

  const magazines = page.getByRole("region", { name: "Magazines" });
  // Contents and the Weapon a Magazine is in belong to the Combat tab.
  await expect(magazines.locator("[data-installed-in], [data-contents]")).toHaveCount(0);
  // A locked internal Magazine can't be duplicated or deleted on its own.
  await expect(magazines.locator('[data-item-row="m2"] [data-action="deleteItem"]')).toHaveCount(0);
  await expect(magazines.locator('[data-item-row="m1"] [data-action="deleteItem"]')).toHaveCount(1);

  const ammunition = page.getByRole("region", { name: "Ammunition" });
  await expect(ammunition.locator('[data-item-row="a1"]')).toContainText("Full Metal Jacket [FMJ]");
  await expect(ammunition.locator('[data-item-row="a1"] [data-quantity]')).toContainText("40");
});

test("Armor rows are compact: name, Carried, Equipped and weights, with no quantity, slot or protection", async ({ page }) => {
  const physical = { carried: true, equipped: true, weight: { actual: { total: 45 }, felt: { total: 45 } } };
  await page.setContent(
    renderInventory({
      items: [
        { id: "r2", name: "Mjolnir Mark VI", img: "", type: "armor", system: { ...physical, nickname: "Old Faithful", protection: { a: {} } } },
        { id: "r1", name: "Centaur Barding", img: "", type: "armor", system: { ...physical, equipped: false, nickname: "" } },
      ],
    }),
  );
  const armor = page.getByRole("region", { name: "Armor" });
  await expect(armor.locator("thead th")).toHaveText(["Armor", "Carried", "Equipped", "Weight", "Felt Weight", ""]);
  // By name, alphabetized, like every physical table; never by nickname.
  await expect(armor.locator("tbody tr")).toHaveText([/Centaur Barding/, /Mjolnir Mark VI/]);
  await expect(page.getByText("Old Faithful")).toHaveCount(0);
  const row = armor.locator('[data-item-row="r2"]');
  await expect(row).toHaveClass(/\bdraggable\b/);
  await expect(row.locator('[data-action="toggleItemEquipped"]')).toHaveAttribute("aria-pressed", "true");
  await expect(armor.locator('[data-item-row="r1"] [data-action="toggleItemEquipped"]')).toHaveAttribute("aria-pressed", "false");
  await expect(row.locator(".dense-table-value").first()).toHaveText("45 kgs");
  for (const action of ["editItem", "duplicateItem", "deleteItem"]) await expect(row.locator(`[data-action="${action}"]`)).toHaveCount(1);
  await expect(row.locator(".fa-plus, .fa-minus")).toHaveCount(0);
  await expect(armor.locator('thead [data-action="createOwnedItem"]')).toHaveAttribute("data-type", "armor");
  await expect(armor.locator('thead [data-action="createOwnedItem"]')).toHaveAttribute("aria-label", "Add Armor");
});
