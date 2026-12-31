// Lightweight-tier coverage of the Inventory tab's rendering. Toggling,
// creating and duplicating rows (data-action dispatch and persistence) is
// real-Foundry.
import { expect, test } from "@playwright/test";
import { buildInventoryContext } from "./support/inventory-context.js";
import { ammo, detachable, loaded } from "../../src/module/inventory/test-fixtures.js";
import { renderPage } from "./support/render.js";

const PARTIALS = [
  "actors/pc/inventory/table-physical.hbs",
  "actors/pc/inventory/table-ammunition.hbs",
  "actors/pc/inventory/table-magazines.hbs",
  "actors/pc/inventory/table-containers.hbs",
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
    ["Gear", "No Gear recorded yet."],
    ["Magazines", "No Magazines recorded yet."],
    ["Containers", "No Containers recorded yet."],
  ] as const) {
    await expect(page.getByRole("region", { name: region })).toContainText(message);
  }
  // Every table is of a real Item type, so every Add control works.
  await expect(page.locator('thead button[data-action="createOwnedItem"]')).toHaveCount(6);
  await expect(page.locator("button:disabled")).toHaveCount(0);
  // Gear is every general possession: no separate Equipment, Consumables
  // or Miscellaneous.
  for (const region of ["Equipment", "Consumables", "Miscellaneous"]) await expect(page.getByRole("region", { name: region })).toHaveCount(0);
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
  const physical = { carried: true, equipped: false, stacking: { type: "individual" }, weight: { actual: { total: 3.4 }, felt: { total: 3.4 } } };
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

test("Gear rows show individual objects and stacks in one table, with a stack's quantity and an exhausted stack's state", async ({ page }) => {
  const physical = { carried: true, equipped: false, weight: { actual: { total: 2 }, felt: { total: 2 } } };
  await page.setContent(
    renderInventory({
      items: [
        { id: "g1", name: "Portable Computer", img: "", type: "gear", system: { ...physical, equipped: true, stacking: { type: "individual" } } },
        { id: "g2", name: "Rope", img: "", type: "gear", system: { ...physical, stacking: { type: "stack", quantity: 4 } } },
        { id: "g3", name: "Medical Supplies", img: "", type: "gear", system: { ...physical, stacking: { type: "stack", quantity: 0 }, weight: { actual: { total: 0 }, felt: { total: 0 } } } },
      ],
    }),
  );
  const gear = page.getByRole("region", { name: "Gear" });
  await expect(gear.locator("thead th")).toHaveText(["Gear", "Quantity", "Carried", "Equipped", "Weight", "Felt Weight", ""]);
  // By formal name, alphabetized. No slot, Actions or Uses columns.
  await expect(gear.locator("tbody tr")).toHaveText([/Medical Supplies/, /Portable Computer/, /Rope/]);
  await expect(gear.locator('thead [data-action="createOwnedItem"]')).toHaveAttribute("data-type", "gear");

  // An individual object has no quantity to adjust.
  const computer = gear.locator('[data-item-row="g1"]');
  await expect(computer.locator("[data-quantity]")).toContainText("—");
  await expect(computer.locator('[data-action="adjustQuantity"]')).toHaveCount(0);
  await expect(computer.locator('[data-action="toggleItemEquipped"]')).toHaveAttribute("aria-pressed", "true");
  await expect(computer.locator('[data-action="toggleItemEquipped"]')).toBeEnabled();

  const rope = gear.locator('[data-item-row="g2"]');
  await expect(rope.locator("[data-quantity] span")).toHaveText("4");
  await expect(rope.locator('[data-action="adjustQuantity"]')).toHaveCount(2);
  await expect(rope.locator('[data-action="adjustQuantity"][data-delta="1"]')).toHaveAttribute("aria-label", "Increase Quantity: Rope");
  for (const action of ["editItem", "duplicateItem", "deleteItem"]) await expect(rope.locator(`[data-action="${action}"]`)).toHaveCount(1);
  await expect(rope).toHaveClass(/\bdraggable\b/);

  // An exhausted stack stays listed, reads as depleted, and can't be equipped.
  const supplies = gear.locator('[data-item-row="g3"]');
  await expect(supplies.locator("[data-quantity] span")).toHaveText("0");
  await expect(supplies.locator(".depleted")).toHaveText("Medical Supplies");
  await expect(supplies.locator('[data-action="toggleItemEquipped"]')).toBeDisabled();
  await expect(rope.locator(".depleted")).toHaveCount(0);
});

test("Weapon rows show a stack's quantity with its controls, an individual Weapon none, and an exhausted stack's state", async ({ page }) => {
  const physical = { carried: true, equipped: false, nickname: "", ammunition: { type: "none" }, weight: { actual: { total: 2 }, felt: { total: 2 } } };
  await page.setContent(
    renderInventory({
      items: [
        { id: "w1", name: "Longsword", img: "", type: "weapon", system: { ...physical, equipped: true, stacking: { type: "individual" } } },
        { id: "w2", name: "Throwing Knife", img: "", type: "weapon", system: { ...physical, equipped: true, stacking: { type: "stack", quantity: 6 } } },
        { id: "w3", name: "Frag Grenade", img: "", type: "weapon", system: { ...physical, stacking: { type: "stack", quantity: 0 } } },
      ],
    }),
  );
  const weapons = page.getByRole("region", { name: "Weapons" });
  await expect(weapons.locator("thead th")).toHaveText(["Weapons", "Quantity", "Carried", "Equipped", "Weight", "Felt Weight", ""]);
  // One row a stack, whatever its quantity.
  await expect(weapons.locator("tbody tr")).toHaveCount(3);
  await expect(weapons.locator('[data-item-row="w1"] [data-action="adjustQuantity"]')).toHaveCount(0);
  const knives = weapons.locator('[data-item-row="w2"]');
  await expect(knives.locator("[data-quantity] span")).toHaveText("6");
  await expect(knives.locator('[data-action="adjustQuantity"][data-delta="-1"]')).toHaveAttribute("aria-label", "Decrease Quantity: Throwing Knife");
  await expect(knives.locator('[data-action="adjustQuantity"][data-delta="1"]')).toHaveAttribute("aria-label", "Increase Quantity: Throwing Knife");
  const grenades = weapons.locator('[data-item-row="w3"]');
  await expect(grenades.locator("[data-quantity] span")).toHaveText("0");
  await expect(grenades.locator(".depleted")).toHaveText("Frag Grenade");
  await expect(grenades.locator('[data-action="toggleItemEquipped"]')).toBeDisabled();
});

test("the Weapon and Gear tables fit without overflow at representative sheet widths", async ({ page }) => {
  const physical = { carried: true, equipped: false, stacking: { type: "stack", quantity: 120 }, weight: { actual: { total: 7.5 }, felt: { total: 7.5 } } };
  await page.setContent(renderInventory({ items: [
    { id: "g", name: "Field Rations (one week's supply)", img: "", type: "gear", system: physical },
    { id: "w", name: "Fragmentation Grenade (M9 High-Explosive)", img: "", type: "weapon", system: { ...physical, nickname: "", ammunition: { type: "none" } } },
  ] }));
  for (const width of [1000, 720, 480]) {
    await page.setViewportSize({ width, height: 1200 });
    for (const name of ["Weapons", "Gear"]) {
      const region = page.getByRole("region", { name });
      expect(await region.evaluate((el) => el.scrollWidth - el.clientWidth), `${name} at ${width}`).toBeLessThanOrEqual(2);
      // Narrower than its columns, a table scrolls in its wrap; at these
      // widths it must not, or a row's controls are out of sight.
      if (width >= 720) expect(await region.locator(".dense-table-wrap").evaluate((el) => el.scrollWidth - el.clientWidth), `${name} table at ${width}`).toBeLessThanOrEqual(2);
    }
  }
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

// Backpack ⊃ { Rope ×4, Pouch ⊃ { Coins } }, with a root Knife.
function containerItems() {
  const physical = (id: string, type: string, actual: number, extra: Record<string, unknown> = {}) => ({
    id,
    name: id,
    img: "",
    type,
    system: { carried: true, equipped: false, containerId: null, carryingUnits: 1, weight: { actual: { total: actual }, felt: { total: actual } }, price: { total: 0 }, nickname: "", ...extra },
  });
  const container = (capacity: { weight: number | null; carryingUnits: number | null }) => ({ weightBehavior: { type: "normal" }, capacity });
  return [
    physical("Backpack", "container", 2, { ...container({ weight: null, carryingUnits: 2 }), equipped: true }),
    physical("Rope", "gear", 4, { containerId: "Backpack", stacking: { type: "stack", quantity: 4 } }),
    physical("Pouch", "container", 0.5, { ...container({ weight: null, carryingUnits: null }), containerId: "Backpack" }),
    physical("Coins", "gear", 0.25, { containerId: "Pouch", stacking: { type: "individual" } }),
    physical("Knife", "weapon", 1, { ammunition: { type: "none" }, stacking: { type: "individual" } }),
  ];
}

test("Containers list root Containers, expand into contents at depth, and stored Items leave the type tables", async ({ page }) => {
  await page.setContent(renderInventory({ items: containerItems() }));
  const containers = page.getByRole("region", { name: "Containers" });
  await expect(containers.locator("thead th")).toHaveText(["Containers", "Units", "Carried", "Equipped", "Weight", "Felt Weight", ""]);
  await expect(containers.locator('thead [data-action="createOwnedItem"]')).toHaveAttribute("data-type", "container");
  // Collapsed: only the root Container, weighing itself and everything in it.
  await expect(containers.locator("tbody tr")).toHaveCount(1);
  const pack = containers.locator('[data-item-row="Backpack"]');
  await expect(pack.locator('[data-action="toggleContainerExpanded"]')).toHaveAttribute("aria-expanded", "false");
  await expect(pack.locator('[data-action="toggleContainerExpanded"]')).toHaveAttribute("aria-label", "Show Contents: Backpack");
  await expect(pack.locator(".dense-table-value").nth(1)).toHaveText("6.75 kgs");
  // Rope ×4 at 1 Unit each, plus the Pouch's 1, against a limit of 2.
  await expect(pack.locator("[data-over-capacity]")).toHaveCount(1);
  await expect(pack.locator('[data-action="toggleItemEquipped"]')).toHaveAttribute("aria-pressed", "true");
  await expect(pack).toHaveAttribute("data-drop-container", "Backpack");
  // Stored Items aren't repeated at the top level; root ones are.
  await expect(page.getByRole("region", { name: "Gear" })).toContainText("No Gear recorded yet.");
  await expect(page.getByRole("region", { name: "Weapons" }).locator('[data-item-row="Knife"]')).toHaveCount(1);
  // The whole tab is a drop zone for the root.
  await expect(page.locator('section[data-tab="inventory"]')).toHaveAttribute("data-drop-container", "");

  await page.setContent(renderInventory({ items: containerItems(), expanded: ["Backpack", "Pouch"] }));
  const rows = page.getByRole("region", { name: "Containers" }).locator("tbody tr");
  await expect(rows).toHaveText([/Backpack/, /Pouch/, /Coins/, /Rope/]);
  await expect(rows.nth(2)).toHaveAttribute("data-depth", "2");
  await expect(rows.nth(2)).toHaveAttribute("data-drop-container", "Pouch");
  const rope = rows.nth(3);
  await expect(rope.locator("[data-units]")).toHaveText("4");
  // Carried and equipped follow the Container: no toggles. A stored row
  // has the ordinary controls only; dragging it out is how it leaves.
  await expect(rope.locator("[data-follows-container]")).toHaveText("Follows its Container");
  await expect(rope.locator('[data-action="toggleItemCarried"], [data-action="toggleItemEquipped"]')).toHaveCount(0);
  for (const action of ["editItem", "duplicateItem", "deleteItem"]) await expect(rope.locator(`[data-action="${action}"]`)).toHaveCount(1);
  await expect(rope.locator('[data-action="deleteItem"]')).toHaveAttribute("aria-label", "Delete Rope");
  await expect(page.getByRole("region", { name: "Containers" }).locator('[data-action="takeOutItem"], .fa-arrow-up-from-bracket')).toHaveCount(0);
});

test("every Inventory row's image posts that Item's description: a keyboard button the image's own size, with hover and focus feedback", async ({ page }) => {
  const physical = { carried: true, equipped: false, weight: { actual: { total: 1 }, felt: { total: 1 } } };
  const fmj = ammo("fmj", "Full Metal Jacket", 40, { abbreviation: "FMJ" });
  const items = [
    ...containerItems(),
    { id: "w2", name: "M90 Shotgun", img: "", type: "weapon", system: { ...physical, stacking: { type: "individual" }, ammunition: { type: "internal", magazineId: "m2", magazine: { name: "", caliber: "8 gauge", capacity: 6, storageType: "tube" } } } },
    { id: "m2", name: "M90 Tube", img: "", type: "magazine", system: { ...physical, caliber: "8 gauge", capacity: 6, storage: loaded([]) } },
    { id: "a1", name: "Full Metal Jacket", img: "", type: "ammunition", system: { ...physical, ...fmj.system } },
    { id: "r1", name: "Centaur Barding", img: "", type: "armor", system: { ...physical } },
  ];
  await page.setContent(renderInventory({ items, expanded: ["Backpack", "Pouch"] }));

  // One per row, naming the row's own Item: root and stored rows, and a
  // locked internal Magazine, which can't be dragged but can be shared.
  const rows = page.locator("tr[data-item-row]");
  const ids = await rows.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.itemRow));
  expect(ids.sort()).toEqual(["Backpack", "Coins", "Knife", "Pouch", "Rope", "a1", "m2", "r1", "w2"]);
  for (const id of ids) {
    const control = page.locator(`tr[data-item-row="${id}"] .item-image-button`);
    await expect(control, id).toHaveCount(1);
    await expect(control, id).toHaveAttribute("data-action", "postItemDescription");
    await expect(control, id).toHaveAttribute("data-item-id", id!);
    await expect(control, id).toHaveAttribute("type", "button");
  }
  const rope = page.locator('tr[data-item-row="Rope"] .item-image-button');
  await expect(rope).toHaveAttribute("aria-label", "Post Rope to Chat");
  await expect(rope).toHaveAttribute("data-tooltip", "Post Rope to Chat");
  // The image keeps its size and isn't dragged itself: a drag is the row's.
  const image = rope.locator("img.dense-table-item-img");
  await expect(image).toHaveAttribute("draggable", "false");
  const [buttonBox, imageBox] = [(await rope.boundingBox())!, (await image.boundingBox())!];
  expect([imageBox.width, imageBox.height]).toEqual([24, 24]);
  expect([buttonBox.width, buttonBox.height]).toEqual([24, 24]);

  // Hover dims it like any glyph control; keyboard focus outlines it.
  await rope.hover();
  expect(await rope.evaluate((el) => getComputedStyle(el).opacity)).toBe("0.7");
  await page.mouse.move(0, 0);
  await page.keyboard.press("Tab");
  await rope.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await rope.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
});

// Dragging a row by its image is the row's own drag, in every engine:
// Foundry's DragDrop starts on the `.draggable` row (its dragSelector) and
// reads the row's data-item-id. Firefox starts no drag from inside a
// <button>, so this runs there as well as in Chromium. The drop target
// and the payload stand in for Foundry's handlers, which aren't loaded.
for (const browserName of ["chromium", "firefox"] as const) {
  test(`in ${browserName}, dragging a row by its Item image starts that row's drag, with its Item, and posts nothing`, async ({ playwright }) => {
    const browser = await playwright[browserName].launch();
    try {
      const page = await browser.newPage();
      await page.setContent(renderInventory({ items: containerItems() }));
      await page.evaluate(() => {
        // As DragDrop#bind does for its dragSelector.
        document.querySelectorAll(".draggable").forEach((row) => row.setAttribute("draggable", "true"));
        const log: string[] = [];
        (window as unknown as { dragLog: string[] }).dragLog = log;
        document.addEventListener("dragstart", (event) => {
          const row = (event.target as Element).closest?.(".draggable") as HTMLElement | null;
          log.push(`dragstart:${row?.dataset.itemId ?? "none"}`);
          event.dataTransfer?.setData("text/plain", JSON.stringify({ type: "Item", id: row?.dataset.itemId }));
        });
        document.addEventListener("click", (event) => {
          const action = (event.target as Element).closest?.("[data-action]") as HTMLElement | null;
          if (action) log.push(`click:${action.dataset.action}`);
        });
        const zone = document.createElement("div");
        zone.id = "drop-zone";
        zone.style.cssText = "position:fixed;right:0;bottom:0;width:200px;height:200px";
        zone.addEventListener("dragover", (event) => event.preventDefault());
        zone.addEventListener("drop", (event) => {
          event.preventDefault();
          log.push(`drop:${event.dataTransfer?.getData("text/plain")}`);
        });
        document.body.append(zone);
      });
      await page.locator('[data-item-row="Knife"] .item-image-button img').dragTo(page.locator("#drop-zone"));
      expect(await page.evaluate(() => (window as unknown as { dragLog: string[] }).dragLog)).toEqual([
        "dragstart:Knife",
        'drop:{"type":"Item","id":"Knife"}',
      ]);
    } finally {
      await browser.close();
    }
  });
}

test("the Containers hierarchy fits without overflow at representative sheet widths", async ({ page }) => {
  await page.setContent(renderInventory({ items: containerItems(), expanded: ["Backpack", "Pouch"] }));
  for (const width of [1000, 720, 480]) {
    await page.setViewportSize({ width, height: 1200 });
    const region = page.getByRole("region", { name: "Containers" });
    expect(await region.evaluate((el) => el.scrollWidth - el.clientWidth), `at ${width}`).toBeLessThanOrEqual(2);
    if (width >= 720) expect(await region.locator(".dense-table-wrap").evaluate((el) => el.scrollWidth - el.clientWidth), `table at ${width}`).toBeLessThanOrEqual(2);
  }
});
