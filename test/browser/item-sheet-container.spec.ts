// Browser-tier coverage for the Container sheet: its five tabs, the shared
// Carrying Units control, the nullable capacities, each Weight Behavior
// editor, the Contents tab empty and populated (nested Containers, stacks,
// installed Magazines), the capacity bars and over-capacity state, and the
// intrinsic and inclusive figures. Storing, taking out and persistence
// need Foundry and are e2e.
import { expect, test, type Page } from "@playwright/test";
import type { ContainerData } from "../../src/module/items/container.js";
import type { ContainmentItem } from "../../src/module/items/containment.js";
import { renderPage } from "./support/render.js";
import { type ContainerTab, buildContainerContext, containerSystem, stored } from "./support/container-context.js";

const PARTIALS = [
  "items/item-header.hbs",
  "items/shell/description-tab.hbs",
  "items/shell/details-tab.hbs",
  "items/shell/changes-tab.hbs",
  "items/shell/links-tab.hbs",
  "items/shell/physical-sidebar.hbs",
  "items/container-details-fields.hbs",
  "items/container-contents-tab.hbs",
];

async function renderContainer(page: Page, system: ContainerData, collection: ContainmentItem[] = [], tab: ContainerTab = "details", owned = true) {
  await page.setContent(renderPage("items/shell/item-shell.hbs", buildContainerContext(system, collection, tab, "self", owned), { partials: PARTIALS }));
  return page.locator(`.tab[data-group="primary"][data-tab="${tab}"]`);
}

test("a Container uses the shared shell with a Contents tab, Carrying Units and nullable capacities", async ({ page }) => {
  const details = await renderContainer(page, containerSystem({ carryingUnits: 2.5, capacity: { weight: 0, carryingUnits: null } }, { weight: 1.5, price: 40 }));
  await expect(page.locator('nav[data-group="primary"]').getByRole("tab")).toHaveText(["Description", "Details", "Contents", "Changes", "Links"]);
  await expect(page.locator(".dos100-item-sidebar .pc-section-heading")).toHaveText("Container");
  const units = page.locator('input[name="system.carryingUnits"]');
  await expect(units).toHaveValue("2.5");
  await expect(units).toHaveAttribute("step", "any");
  await expect(units).toHaveAttribute("min", "0");
  // An individual object: no stack total to explain.
  await expect(page.locator("[data-units-breakdown]")).toHaveCount(0);
  await expect(page.locator('[data-breakpoints] input[name="system.breakpoints.value"]')).toHaveValue("200");
  // Each capacity has its own visible label, associated with its input.
  await expect(details.getByLabel("Weight Capacity (kgs)")).toHaveAttribute("name", "system.capacity.weight");
  await expect(details.getByLabel("Carrying Unit Capacity")).toHaveAttribute("name", "system.capacity.carryingUnits");
  await expect(details.locator('[data-container-capacity="weight"] label')).toBeVisible();
  await expect(details.locator('[data-container-capacity="carryingUnits"] label')).toBeVisible();
  // 0 is a limit of nothing; blank is no limit at all.
  await expect(details.locator("input[data-capacity-weight]")).toHaveValue("0");
  await expect(details.locator("input[data-capacity-units]")).toHaveValue("");
  await expect(details.locator("input[data-capacity-units]")).toHaveAttribute("placeholder", "No limit");
  await expect(details.locator("[data-capacity-hint]")).toContainText("Leave blank for no limit");
  // Only Weapons and Armor have a nickname.
  await expect(page.locator('input[name="system.nickname"]')).toHaveCount(0);
  await expect(details.locator('button[data-action="addAction"]')).toHaveCount(1);
  // The sidebar holds only the Container's own figures, like every other
  // physical sheet: its totals with contents are on Contents.
  await expect(page.locator("[data-physical-sidebar] [data-loaded-weight], [data-container-totals]")).toHaveCount(0);
  await expect(page.locator("[data-physical-sidebar] [data-intrinsic-hint]")).toHaveAttribute("data-tooltip", /Contents tab/);
});

test("Weight Behavior shows the stored variant pressed, with reduction fields only for Flat and Percent", async ({ page }) => {
  const details = await renderContainer(page, containerSystem());
  const options = details.locator('button[data-action="setWeightBehavior"]');
  await expect(options).toHaveText(["Normal", "Flat", "Percent", "Fixed"]);
  await expect(details.locator('button[data-behavior="normal"]')).toHaveAttribute("aria-pressed", "true");
  await expect(details.locator('button[data-behavior="fixed"]')).toHaveAttribute("aria-pressed", "false");
  for (const option of await options.all()) await expect(option).toHaveClass("mode-toggle");
  await expect(details.locator("[data-behavior-hint]")).toHaveText("The Container weighs itself plus everything in it.");
  await expect(details.locator("[data-reduction-value], [data-reduction-when]")).toHaveCount(0);

  await renderContainer(page, containerSystem({ weightBehavior: { type: "flat", value: 5, when: "equipped" } }));
  await expect(page.locator("[data-reduction=flat] label")).toHaveText("Weight Reduction (kgs)");
  await expect(page.locator("input[data-reduction-value]")).toHaveValue("5");
  await expect(page.locator("input[data-reduction-value]")).not.toHaveAttribute("max");
  // The value isn't a plain field write: it replaces the whole variant.
  await expect(page.locator("input[data-reduction-value]")).not.toHaveAttribute("name");
  const when = page.locator("button[data-reduction-when]");
  await expect(when).toHaveText("When Equipped");
  await expect(when).toHaveAttribute("aria-pressed", "false");
  await expect(when.locator("i")).toHaveClass("fa-solid fa-user-check");

  await renderContainer(page, containerSystem({ weightBehavior: { type: "percent", value: 50, when: "always" } }));
  await expect(page.locator("[data-reduction=percent] label")).toHaveText("Weight Reduction (%)");
  await expect(page.locator("input[data-reduction-value]")).toHaveAttribute("max", "100");
  await expect(page.locator("button[data-reduction-when]")).toHaveText("Always");
  await expect(page.locator("button[data-reduction-when]")).toHaveAttribute("aria-pressed", "true");

  await renderContainer(page, containerSystem({ weightBehavior: { type: "fixed" } }));
  await expect(page.locator('button[data-behavior="fixed"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-behavior-hint]")).toContainText("weighs only itself");
  await expect(page.locator("[data-reduction-value]")).toHaveCount(0);
});

test("an empty Contents tab invites a drop and shows no bars without limits", async ({ page }) => {
  const contents = await renderContainer(page, containerSystem(), [], "contents");
  await expect(contents.locator(".dense-table-empty-state")).toHaveText("Empty. Drop physical Items here to store them.");
  await expect(contents.locator(".pc-encumbrance-bar")).toHaveCount(0);
  await expect(contents.locator('[data-action="addContent"]')).toHaveAttribute("aria-label", "Add Contents");
  // The summary still opens the tab: nothing inside, the Container alone.
  await expect(contents.locator("[data-container-summary] .eyebrow-label")).toHaveText(["Contents Weight", "Contents Units", "Total Weight", "Total Felt", "Total Value"]);
  await expect(contents.locator("[data-contents-weight]")).toHaveText("0 kgs");
  await expect(contents.locator("[data-loaded-weight]")).toHaveText("0 kgs");
  await expect(contents.locator("[data-container-capacity-use]")).toHaveCount(0);
});

test("a populated Contents tab lists immediate contents with their figures, capacity bars and over-capacity", async ({ page }) => {
  const collection = [
    stored("Rope", "gear", { in: "self", weight: 1, units: 1, quantity: 4 }),
    stored("Pouch", "container", { in: "self", weight: 0.5, units: 1, system: { weightBehavior: { type: "normal" }, capacity: { weight: null, carryingUnits: null } } }),
    stored("Coins", "gear", { in: "Pouch", weight: 0.25, price: 10 }),
    stored("Rifle", "weapon", { in: "self", weight: 3, units: 2, system: { ammunition: { type: "detachable", magazineId: "Mag" } } }),
    stored("Mag", "magazine", { weight: 0.5, units: 1, system: { storage: { type: "discrete", ammunition: {}, sequence: [], pattern: null, position: 0 } } }),
  ];
  const contents = await renderContainer(page, containerSystem({ capacity: { weight: 10, carryingUnits: 5 } }, { weight: 2, price: 5 }), collection, "contents");
  await expect(contents.locator("tbody tr")).toHaveText([/Mag/, /Pouch/, /Rifle/, /Rope/]);
  const pouch = contents.locator('[data-content-id="Pouch"]');
  await expect(pouch).toHaveAttribute("data-content-container", "");
  // A nested Container brings itself and its contents.
  await expect(pouch.locator("[data-content-weight]")).toHaveText("0.75");
  await expect(pouch.locator("[data-content-price]")).toHaveText("10");
  // A stack occupies its quantity's worth of Units.
  await expect(contents.locator('[data-content-id="Rope"] [data-content-units]')).toHaveText("4");
  // An installed Magazine is listed beside its Weapon, takes no Units, and can't be taken out alone.
  const mag = contents.locator('[data-content-id="Mag"]');
  await expect(mag.locator("[data-content-units]")).toHaveText("0");
  await expect(mag.locator(".fa-link")).toHaveAttribute("data-tooltip", "Installed in Rifle");
  await expect(mag.locator('[data-action="takeOutContent"]')).toHaveCount(0);
  await expect(contents.locator('[data-content-id="Rope"] [data-action="takeOutContent"]')).toHaveAttribute("aria-label", "Take Out: Rope");
  // One summary at the top, shaped like the Inventory's, then the table.
  const summary = contents.locator("[data-container-summary]");
  await expect(summary).toHaveClass("pc-inventory-encumbrance");
  await expect(summary.locator(".simple-stat-table")).toHaveCount(1);
  expect(await contents.evaluate((tab) => tab.firstElementChild?.hasAttribute("data-container-summary"))).toBe(true);
  await expect(contents.locator("[data-contents-weight]")).toHaveText("8.25 kgs");
  await expect(contents.locator("[data-contents-units]")).toHaveText("7");
  await expect(contents.locator("tfoot")).toHaveCount(0);
  // Each draggable row is a stored object; an installed Magazine follows its Weapon.
  await expect(contents.locator('[data-content-id="Rope"]')).toHaveAttribute("draggable", "true");
  await expect(mag).not.toHaveAttribute("draggable");
  // Weight within its limit; Units over theirs by 2, advisory only.
  const weightBar = contents.locator('[data-capacity="weight"]');
  await expect(weightBar).not.toHaveAttribute("data-exceeded");
  await expect(weightBar.locator(".pc-encumbrance-bar-fill")).toHaveAttribute("style", "width: 83%");
  const unitsBar = contents.locator('[data-capacity="carryingUnits"]');
  await expect(unitsBar).toHaveAttribute("data-exceeded", "");
  await expect(unitsBar).toHaveAttribute("data-tooltip", "Over capacity by 2");
  await expect(unitsBar.locator(".pc-encumbrance-bar-label")).toHaveText("Carrying Units: 7 / 5");
  // The sidebar keeps the intrinsic figures; the summary has the inclusive ones.
  await expect(page.locator("input[data-weight-actual]")).toHaveValue("2");
  await expect(summary.locator("[data-loaded-weight]")).toHaveText("10.25 kgs");
  await expect(summary.locator("[data-loaded-price]")).toHaveText("15");
  await expect(summary.locator("[data-loaded-weight]")).toHaveAttribute("data-tooltip-html", /Rope/);
  await expect(summary.locator("[data-container-capacity-use] .pc-encumbrance-bar")).toHaveCount(2);
  await expect(contents.locator('[data-action="deleteContent"]')).toHaveCount(0);

  // The same Container at the top level of the world: a stored copy is
  // deleted, not taken out beside its definition.
  const world = await renderContainer(page, containerSystem({ capacity: { weight: 10, carryingUnits: 5 } }, { weight: 2, price: 5 }), collection, "contents", false);
  await expect(world.locator('[data-action="takeOutContent"]')).toHaveCount(0);
  await expect(world.locator('[data-content-id="Rope"] [data-action="deleteContent"]')).toHaveAttribute("aria-label", "Delete: Rope");
  await expect(world.locator('[data-content-id="Mag"] [data-action="deleteContent"]')).toHaveCount(0);
});

test("a Fixed Container weighs only itself, while its contents still fill its capacity", async ({ page }) => {
  const collection = [stored("Anvil", "gear", { in: "self", weight: 50, units: 3 })];
  const contents = await renderContainer(page, containerSystem({ weightBehavior: { type: "fixed" }, capacity: { weight: 20, carryingUnits: null } }, { weight: 0.5, price: 0 }), collection, "contents");
  await expect(contents.locator('[data-capacity="weight"]')).toHaveAttribute("data-exceeded", "");
  await expect(contents.locator("[data-loaded-weight]")).toHaveText("0.5 kgs");
  await expect(contents.locator("[data-loaded-felt]")).toHaveText("0.5 kgs");
  // Its contents still weigh what they weigh, inside.
  await expect(contents.locator("[data-contents-weight]")).toHaveText("50 kgs");
});

test("a stored Container can't be carried or equipped on its own", async ({ page }) => {
  await renderContainer(page, containerSystem({ containerId: "outer" }));
  await expect(page.locator('input[name="system.equipped"]')).toBeDisabled();
  await expect(page.locator('input[name="system.carried"]')).toBeDisabled();
  await expect(page.locator('input[name="system.carried"]').locator("..")).toHaveAttribute("data-tooltip", "Follows its Container");
});

test("the Container sheet never overflows at representative widths", async ({ page }) => {
  const collection = [stored("Field Rations (one week's supply)", "gear", { in: "self", weight: 7.5, units: 2, quantity: 12 })];
  for (const tab of ["details", "contents"] as const) {
    for (const width of [480, 640, 820]) {
      await page.setViewportSize({ width, height: 800 });
      await renderContainer(page, containerSystem({ capacity: { weight: 10, carryingUnits: 5 }, weightBehavior: { type: "percent", value: 50, when: "equipped" } }), collection, tab);
      const overflow = await page.locator(".dos100-item-shell").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow, `${tab} at ${width}`).toBeLessThanOrEqual(2);
    }
  }
});
