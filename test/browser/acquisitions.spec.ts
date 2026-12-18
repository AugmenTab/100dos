// Acquisition rendering: the Language and Faction Training Stamp editor,
// and the XP operation dialog's Weapon Training select, its empty state
// and the name it asks for a Faction Training. Dropping a Stamp,
// autofilling on change and persistence need Foundry and are e2e.
import { expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { acquisitionStampContext } from "../../src/module/items/acquisition-stamp.js";
import { type XpOperationDialogOptions, xpOperationDialogContext } from "../../src/module/sheets/actors/xp-operation-dialog-context.js";
import { WEAPON_TRAININGS, unpurchasedWeaponTrainings } from "../../src/module/weapon-training.js";

const PARTIALS = ["items/item-header.hbs"];

test("a Stamp edits the acquired name and its default XP cost, explaining the drop", async ({ page }) => {
  await page.setContent(renderPage("items/acquisition-stamp.hbs", acquisitionStampContext({ name: "Sangheili", img: "icons/svg/book.svg", type: "language", system: { xpCost: 150 } }, "s"), { partials: PARTIALS }));
  await expect(page.locator('input[name="name"]')).toHaveValue("Sangheili");
  await expect(page.locator('input[name="system.xpCost"]')).toHaveValue("150");
  await expect(page.locator('input[name="system.xpCost"]')).toHaveAttribute("min", "0");
  await expect(page.locator(".eyebrow-label")).toHaveText("Language");
  await expect(page.locator(".dos100-hint")).toContainText("Drop on a PC to learn this Language");

  await page.setContent(renderPage("items/acquisition-stamp.hbs", acquisitionStampContext({ name: "UNSC", img: "icons/svg/book.svg", type: "factionTraining", system: {} }, "s"), { partials: PARTIALS }));
  await expect(page.locator(".eyebrow-label")).toHaveText("Faction Training");
  await expect(page.locator('input[name="system.xpCost"]')).toHaveValue("0");
});

function dialog(options: XpOperationDialogOptions): string {
  return renderPage("actors/dialogs/xp-operation.hbs", xpOperationDialogContext(options, formatLang));
}

// As runWeaponTrainingPurchase asks it: the choice fills the amount, and
// no subject repeats the title.
const weaponOptions = (owned: Record<string, { xpCost: number }>) => ({
  title: "Purchase Weapon Training",
  subject: "",
  detail: "",
  direction: "purchase" as const,
  defaultCost: unpurchasedWeaponTrainings(owned)[0]?.xpCost ?? 0,
  choice: {
    label: "Training",
    emptyLabel: formatLang("DOS100.weaponTraining.allAcquired"),
    options: unpurchasedWeaponTrainings(owned).map((t) => ({ value: t.id, label: formatLang(t.labelKey), cost: t.xpCost })),
  },
});

test("Purchase Weapon Training offers only unpurchased Trainings, with the first one's cost, or says every one is acquired", async ({ page }) => {
  await page.setContent(dialog(weaponOptions({ basic: { xpCost: 150 } })));
  const options = page.locator("select[name='choice'] option");
  await expect(options).toHaveCount(8);
  await expect(options.first()).toHaveText("Infantry");
  await expect(options.first()).toHaveAttribute("data-cost", "200");
  await expect(page.locator("select[name='choice'] option[value='basic']")).toHaveCount(0);
  await expect(page.locator("input[name='amount']")).toHaveValue("200");
  await expect(page.locator("[data-default-cost]")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Standard cost");
  await expect(page.locator(".eyebrow-label")).toHaveCount(0);
  // Purchase, then Cancel.
  await expect(page.locator(".ability-acquisition-buttons button")).toHaveText(["Purchase", "Cancel"]);

  const all = Object.fromEntries(WEAPON_TRAININGS.map((t) => [t.id, { xpCost: 0 }]));
  await page.setContent(dialog(weaponOptions(all)));
  await expect(page.locator("[data-choice-empty]")).toHaveText("Every Weapon Training is already acquired.");
  await expect(page.locator("select, input")).toHaveCount(0);
  await expect(page.locator("[data-action='confirm']")).toHaveCount(0);
  await expect(page.locator("[data-action='cancelDialog']")).toHaveCount(1);
});

test("Purchase Faction Training asks a free-form name and an editable cost with no standard price", async ({ page }) => {
  await page.setContent(dialog({
    title: "Purchase Faction Training",
    subject: "",
    detail: "",
    direction: "purchase",
    defaultCost: 0,
    name: { value: "", label: "Name", nameProblem: () => null },
  }));
  await expect(page.locator("label[for='xp-operation-name']")).toHaveText("Name");
  await expect(page.locator("input[name='name']")).toHaveValue("");
  await expect(page.locator("input[name='amount']")).toHaveValue("0");
  await expect(page.locator("select")).toHaveCount(0);
  await expect(page.locator("[data-default-cost]")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Standard cost");
  await expect(page.locator(".ability-acquisition-buttons button")).toHaveText(["Purchase", "Cancel"]);
});

test("other XP operations keep their subject, detail and editable default amount, with no Standard Cost or Refund row", async ({ page }) => {
  await page.setContent(dialog({ title: "Purchase with XP", subject: "Strength", detail: "Strength: advancement 2 (Good)", direction: "purchase", defaultCost: 800 }));
  await expect(page.locator(".eyebrow-label")).toHaveText("Strength");
  await expect(page.locator("p", { hasText: "advancement 2" })).toHaveCount(1);
  await expect(page.locator("input[name='amount']")).toHaveValue("800");
  await expect(page.locator("body")).not.toContainText("Standard cost");
  // A refund defaults to what was paid, zero included (a free starting Language).
  await page.setContent(dialog({ title: "Refund XP", subject: "Common", detail: "Language: Common", direction: "refund", defaultCost: 0 }));
  await expect(page.locator("input[name='amount']")).toHaveValue("0");
  await expect(page.locator("label[for='xp-operation-amount']")).toHaveText("XP refunded");
  await expect(page.locator("body")).not.toContainText("Standard refund");
});
