// Browser-tier coverage for the PC sheet's character-composition surfaces:
// the Dashboard's independent Race and Soldier Type selectors, and the
// Features tab's Template section. Selecting, creating, and toggling are
// Foundry-dependent and covered in e2e.
import { expect, test } from "@playwright/test";
import { buildDashboardContext } from "./support/dashboard-context.js";
import { renderPage } from "./support/render.js";

test("the Dashboard has independent Race and Soldier Type selectors, each with None and an Add control", async ({ page }) => {
  const html = renderPage(
    "actors/pc/dashboard.hbs",
    buildDashboardContext({
      races: [
        { id: "elf", name: "Elf" },
        { id: "human", name: "Human", active: true, img: "icons/svg/human.svg" },
      ],
      soldierTypes: [{ id: "marine", name: "Marine" }],
    }),
    { wrapperClass: "pc-sheet-body", partials: ["actors/pc/shared/movement.hbs", "actors/pc/shared/resources.hbs"] },
  );
  await page.setContent(html);

  const race = page.locator('select[data-composition-select="race"]');
  await expect(race.locator("option")).toHaveText(["None", "Elf", "Human"]);
  await expect(race.locator("option:checked")).toHaveText("Human");
  await expect(race).not.toHaveAttribute("name", /.+/);
  await expect(page.getByLabel("Race", { exact: true })).toBeVisible();
  await expect(page.locator('[data-composition-type="race"] img')).toHaveAttribute("src", "icons/svg/human.svg");

  const soldierType = page.locator('select[data-composition-select="soldierType"]');
  await expect(soldierType.locator("option")).toHaveText(["None", "Marine"]);
  await expect(soldierType.locator("option:checked")).toHaveText("None");
  await expect(page.locator('[data-composition-type="soldierType"] img')).toHaveCount(0);

  // The selected Race's image posts the selected Race; an unselected
  // Soldier Type has no posting control.
  const raceImage = page.locator('[data-composition-type="race"] .item-image-button');
  await expect(raceImage).toHaveAttribute("data-action", "postItemDescription");
  await expect(raceImage).toHaveAttribute("data-item-id", "human");
  await expect(raceImage).toHaveAttribute("aria-label", "Post Human to Chat");
  expect(await raceImage.locator("img").evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height])).toEqual([28, 28]);
  await expect(page.locator('[data-composition-type="soldierType"] .item-image-button')).toHaveCount(0);

  await expect(page.locator('button[data-action="createOwnedItem"][data-type="race"]')).toHaveAttribute("aria-label", "Add Race");
  await expect(page.locator('button[data-action="createOwnedItem"][data-type="soldierType"]')).toHaveAttribute("aria-label", "Add Soldier Type");
});

test("Race and Soldier Type images resolve independently: a Soldier Type alone posts the Soldier Type", async ({ page }) => {
  const partials = ["actors/pc/shared/movement.hbs", "actors/pc/shared/resources.hbs"];
  // As Sable-127: a Soldier Type selected, no Race.
  await page.setContent(
    renderPage("actors/pc/dashboard.hbs", buildDashboardContext({ races: [{ id: "human", name: "Human" }], soldierTypes: [{ id: "spartan", name: "Spartan-II", active: true }] }), { wrapperClass: "pc-sheet-body", partials }),
  );
  await expect(page.locator('[data-composition-type="race"] .item-image-button')).toHaveCount(0);
  await expect(page.locator('[data-composition-type="soldierType"] .item-image-button')).toHaveAttribute("data-item-id", "spartan");

  await page.setContent(
    renderPage(
      "actors/pc/dashboard.hbs",
      buildDashboardContext({ races: [{ id: "human", name: "Human", active: true }], soldierTypes: [{ id: "spartan", name: "Spartan-II", active: true }] }),
      { wrapperClass: "pc-sheet-body", partials },
    ),
  );
  await expect(page.locator(".pc-dashboard-composition-row .item-image-button")).toHaveCount(2);
  await expect(page.locator('[data-composition-type="race"] .item-image-button')).toHaveAttribute("data-item-id", "human");
  await expect(page.locator('[data-composition-type="soldierType"] .item-image-button')).toHaveAttribute("aria-label", "Post Spartan-II to Chat");
});

test("the Dashboard's active Effect Items post from their images; Status rows and Quick Use keep their own controls", async ({ page }) => {
  await page.setContent(
    renderPage(
      "actors/pc/dashboard.hbs",
      buildDashboardContext({
        activeEffects: [{ item: { id: "stim", name: "Stimulant", img: "icons/svg/item-bag.svg", system: { duration: { kind: "indefinite" } } }, use: { actionId: "inject" }, uses: null }],
        activeStatuses: [{ id: "prone", label: "Prone", img: "icons/svg/falling.svg", sources: [{ kind: "manual", label: "Manual", itemId: null, remaining: null }] }],
        quickUseItems: [{ id: "grenade", name: "Grenade", img: "icons/svg/item-bag.svg", tooltip: "Grenade", label: "Grenade", unavailable: false, suppressed: false }],
      }),
      { wrapperClass: "pc-sheet-body", partials: ["actors/pc/shared/movement.hbs", "actors/pc/shared/resources.hbs"] },
    ),
  );
  const effects = page.locator(".pc-dashboard-effects-list");
  await expect(effects.locator(".item-image-button")).toHaveCount(1);
  await expect(effects.locator(".item-image-button")).toHaveAttribute("data-item-id", "stim");
  expect(await effects.locator(".item-image-button img").evaluate((el) => el.getBoundingClientRect().width)).toBe(24);
  await expect(effects.locator('[data-status-id="prone"] .item-image-button')).toHaveCount(0);
  await expect(effects.locator('[data-action="useItemAction"][data-item-id="stim"]')).toHaveAttribute("data-action-id", "inject");
  await expect(page.getByRole("button", { name: "Roll Initiative" })).toHaveAttribute("data-action", "rollInitiative");
  await expect(page.locator(".pc-dashboard-quick-use-item")).toHaveAttribute("data-action", "useQuickItem");
  await expect(page.locator(".pc-dashboard-quick-use .item-image-button")).toHaveCount(0);
});

test("with nothing owned, both selectors offer only None", async ({ page }) => {
  await page.setContent(renderPage("actors/pc/dashboard.hbs", buildDashboardContext(), { wrapperClass: "pc-sheet-body", partials: ["actors/pc/shared/movement.hbs", "actors/pc/shared/resources.hbs"] }));
  await expect(page.locator('select[data-composition-select="race"] option')).toHaveText(["None"]);
  await expect(page.locator('select[data-composition-select="soldierType"] option')).toHaveText(["None"]);
});

type FeatureRow = { item: { id: string; name: string; img: string }; effective: boolean; heldOffBy?: string; use: { actionId: string | null } | null; uses: null };

function featuresContext(templateItems: FeatureRow[]) {
  return {
    tabs: { primary: { features: { active: true } } },
    sheetId: "browser-tier-sheet",
    templateItems,
    abilityItems: [],
    traitItems: [],
  };
}

const FEATURE_PARTIALS = ["actors/pc/features/row.hbs"];

test("the Features Templates section lists Templates, inactive ones dimmed, with no Active column, and a wired Add control", async ({ page }) => {
  const rows: FeatureRow[] = [
    { item: { id: "vet", name: "Veteran", img: "icons/svg/item-bag.svg" }, effective: true, use: null, uses: null },
    { item: { id: "zom", name: "Zombie", img: "icons/svg/item-bag.svg" }, effective: false, use: null, uses: null },
    { item: { id: "sco", name: "Scout", img: "icons/svg/item-bag.svg" }, effective: false, heldOffBy: "Recon Suite", use: null, uses: null },
  ];
  await page.setContent(renderPage("actors/pc/features.hbs", featuresContext(rows), { partials: FEATURE_PARTIALS, wrapperClass: "pc-sheet-body" }));

  const templates = page.getByRole("region", { name: "Templates" });
  await expect(templates.locator("tbody tr")).toHaveCount(3);
  await expect(templates.locator("tbody .depleted")).toHaveText(["Zombie"]);
  // One on, but held off by an inactive parent, reads apart and says which.
  await expect(templates.locator("tbody .suppressed")).toHaveText(["Scout"]);
  await expect(templates.locator(".suppressed")).toHaveAttribute("data-tooltip", /while Recon Suite/);
  await expect(templates.locator('button[data-action="createOwnedItem"][data-type="template"]')).toHaveAttribute("aria-label", "Add Template");
  // Activation lives on the Template's own sheet; the inactive one is still editable here.
  await expect(page.locator("input[type='checkbox']")).toHaveCount(0);
  await expect(templates.locator('button[data-action="editItem"][data-item-id="zom"]')).toHaveCount(1);
  // Each image posts its own Item's description, an inactive one's too.
  await expect(templates.locator('.item-image-button[data-action="postItemDescription"]')).toHaveCount(3);
  await expect(templates.locator('.item-image-button[data-item-id="zom"]')).toHaveAttribute("aria-label", "Post Zombie to Chat");
  // The same columns as the other Features tables, and the empty state spans them.
  for (const name of ["Templates", "Abilities"]) await expect(page.getByRole("region", { name }).locator("thead th")).toHaveCount(4);
});

test("a feature row uses its one Action, or asks which of several; every section is of a real Item type and can add one", async ({ page }) => {
  const row = (id: string, use: FeatureRow["use"]): FeatureRow => ({ item: { id, name: id, img: "icons/svg/item-bag.svg" }, effective: true, use, uses: null });
  const abilities = [row("strike", { actionId: "hit" }), row("medic", { actionId: null }), row("aura", null)];
  await page.setContent(renderPage("actors/pc/features.hbs", { ...featuresContext([]), abilityItems: abilities }, { partials: FEATURE_PARTIALS, wrapperClass: "pc-sheet-body" }));
  const use = (name: string) => page.getByRole("button", { name: `Use Actions: ${name}` });
  await expect(use("strike")).toBeEnabled();
  expect(await use("strike").evaluate((el) => ({ ...(el as HTMLElement).dataset }))).toEqual({ action: "useItemAction", itemId: "strike", actionId: "hit" });
  // Several: usable, naming none, so the click asks which.
  await expect(use("medic")).toBeEnabled();
  expect(await use("medic").evaluate((el) => ({ ...(el as HTMLElement).dataset }))).toEqual({ action: "useItemAction", itemId: "medic" });
  await expect(use("aura")).toHaveCount(0);
  for (const [name, type] of [["Add Ability", "ability"], ["Add Trait", "trait"]]) await expect(page.getByRole("button", { name: name! })).toHaveAttribute("data-type", type!);
  await expect(page.getByRole("region")).toHaveCount(3);
  await expect(page.locator("thead button")).toHaveCount(3);
  await expect(page.locator("button:disabled")).toHaveCount(0);
});

test("an empty Templates section keeps its empty state", async ({ page }) => {
  await page.setContent(renderPage("actors/pc/features.hbs", featuresContext([]), { partials: FEATURE_PARTIALS, wrapperClass: "pc-sheet-body" }));
  await expect(page.getByRole("region", { name: "Templates" }).locator(".dense-table-empty-state")).toHaveText("No Templates recorded yet.");
});
