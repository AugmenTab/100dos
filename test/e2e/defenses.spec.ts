// Materials, Attack Properties, condition identities and Defenses in a
// live world: authored through the Item sheets' pill editors, an Action's
// own Materials (authored, then inherited again), and the Defense Builder
// (reshaping as the target changes); the Defense shown on Basics, and
// withdrawn when its Item stops contributing, leaving the Actor's own data
// alone. Rendering is browser-tier (item-sheet-defenses.spec.ts,
// pc-sheet-basics.spec.ts).
import { type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";
import { openPcSheet } from "./support/pc-sheet.js";

const ACTION_STUB = {
  activation: { type: "full", cost: null },
  uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
};

async function systemOf(page: Page, actorId: string, itemId: string): Promise<Record<string, unknown>> {
  return page.evaluate(({ actorId, itemId }) => JSON.parse(JSON.stringify(game.actors.get(actorId)!.items.get(itemId)!.system)) as Record<string, unknown>, { actorId, itemId });
}

test("identities and Defenses are authored on Items, shown on Basics, and withdrawn with their Item", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const actionId = await page.evaluate(() => foundry.utils.randomID());
  const ids = await page.evaluate(async ({ actorId, actionId, stub }) => {
    const actor = game.actors.get(actorId)!;
    await actor.createEmbeddedDocuments("Item", [
      { name: "[E2E] Sabre", type: "weapon", system: { actions: { items: { [actionId]: { id: actionId, name: "Slash", type: "meleeAttack", range: { type: "melee", reach: "0" }, ...stub } } } } },
      { name: "[E2E] Venom", type: "effect" },
      { name: "[E2E] Lycanthropy", type: "trait", system: { active: true } },
    ]);
    return { weapon: actor.items.getName("[E2E] Sabre")!.id, effect: actor.items.getName("[E2E] Venom")!.id, trait: actor.items.getName("[E2E] Lycanthropy")!.id };
  }, { actorId, actionId, stub: ACTION_STUB });

  // A Weapon's Materials: added by Enter and by the Add control, a repeat refused, one removed.
  const weaponSheet = page.locator(`#${await openItemSheet(page, actorId, ids.weapon)}`);
  await openTab(weaponSheet, "details");
  const materials = weaponSheet.locator('[data-identity-editor="materials"]');
  await materials.locator("input").fill("Silver");
  await materials.locator("input").press("Enter");
  await expect(materials.locator("li")).toHaveText(["Silver"]);
  await materials.locator("input").fill(" cold-iron ");
  await materials.getByRole("button", { name: "Add to Materials" }).click();
  await materials.locator("input").fill("SILVER");
  await materials.getByRole("button", { name: "Add to Materials" }).click();
  await expect(materials.locator("li")).toHaveText(["Silver", "cold-iron"]);
  await materials.getByRole("button", { name: "Remove cold-iron" }).click();
  await expect.poll(async () => (await systemOf(page, actorId, ids.weapon))["materials"]).toEqual(["Silver"]);

  // The Action inherits the Weapon's until it authors its own, and can inherit again.
  await weaponSheet.locator(`button[data-action="editAction"][data-identifier="${actionId}"]`).click();
  const actionSheet = page.locator(".action-sheet");
  await actionSheet.locator('[role="tab"][data-group="primary"][data-tab="action"]').click();
  const own = actionSheet.locator('[data-identity-editor="materials"]');
  await expect(own.locator(".dos100-hint")).toHaveText("Inherited: Silver");
  await own.getByRole("button", { name: "Author this attack's own Materials" }).click();
  await own.locator("input").fill("Bone");
  await own.locator("input").press("Enter");
  await expect(own.locator("li")).toHaveText(["Bone"]);
  const attack = async () => ((await systemOf(page, actorId, ids.weapon))["actions"] as { items: Record<string, { attack?: { materials?: string[] | null } }> }).items[actionId]!.attack;
  await expect.poll(async () => (await attack())?.materials).toEqual(["Bone"]);
  await own.getByRole("button", { name: "Inherit Materials again" }).click();
  await expect.poll(async () => (await attack())?.materials).toBeNull();
  await expect(own.locator(".dos100-hint")).toHaveText("Inherited: Silver");
  await page.evaluate(async () => {
    for (const app of [...foundry.applications.instances.values()]) if (app.element?.classList.contains("action-sheet")) await app.close();
  });

  // An Effect's condition identity, suggested from the Statuses.
  const effectSheet = page.locator(`#${await openItemSheet(page, actorId, ids.effect)}`);
  await openTab(effectSheet, "details");
  const conditions = effectSheet.locator('[data-identity-editor="conditions"]');
  await expect(conditions.locator("datalist option").first()).toHaveAttribute("value", "Asleep");
  await conditions.locator("input").fill("Poison");
  await conditions.locator("input").press("Enter");
  await expect.poll(async () => (await systemOf(page, actorId, ids.effect))["conditions"]).toEqual(["Poison"]);

  // A Defense in the Builder: reshaped by its target, then a criterion added.
  const traitSheet = page.locator(`#${await openItemSheet(page, actorId, ids.trait)}`);
  await openTab(traitSheet, "details");
  await traitSheet.locator('[data-item-defenses] [data-action="addDefense"]').click();
  const builder = page.locator(".defense-builder-dialog");
  await builder.getByLabel("Name").fill("Non-Silver");
  // A Special Rule with a value can be modified numerically; switching to
  // one without a value (Headshot) reshapes it to suppression.
  const operation = builder.getByLabel("Operation", { exact: true });
  await builder.getByLabel("Acts on").selectOption("specialRule");
  await builder.getByLabel("Special Rule").selectOption("flame");
  await operation.selectOption("numeric");
  await expect(builder.locator('[name="operand"]')).toHaveCount(1);
  await builder.getByLabel("Special Rule").selectOption("headshot");
  await expect(operation).toHaveValue("suppress");
  await expect(operation.locator('option[value="numeric"]')).toHaveCount(0);
  await expect(builder.locator('[name="operand"]')).toHaveCount(0);
  await builder.getByLabel("Acts on").selectOption("damage");
  await builder.locator('[name="operationType"]').selectOption("scale");
  await builder.locator('[name="operand"]').fill("0.5");
  // Pierce has no stage; Damage does again.
  await builder.getByLabel("Acts on").selectOption("pierce");
  await expect(builder.locator('[name="stage"]')).toHaveCount(0);
  await expect(builder.getByLabel("Name")).toHaveValue("Non-Silver");
  await builder.getByLabel("Acts on").selectOption("damage");
  await expect(builder.getByLabel("Applies", { exact: true })).toHaveValue("beforeDr");
  await builder.locator('[data-action="addCriterion"]').click();
  const criteria = builder.locator("tr[data-criterion-key]");
  await criteria.nth(0).locator('select[name$=".list"]').selectOption("exclude");
  await criteria.nth(0).locator('input[name$=".value"]').fill("Silver");
  // Two more rows; then, with no render between, the first moves to
  // another list and the third is removed: the third is the one that goes.
  await builder.locator('[data-action="addCriterion"]').click();
  await criteria.nth(1).locator('input[name$=".value"]').fill("Bone");
  await builder.locator('[data-action="addCriterion"]').click();
  await criteria.nth(2).locator('input[name$=".value"]').fill("Steel");
  await criteria.nth(1).locator('select[name$=".list"]').selectOption("any");
  await criteria.nth(0).locator('select[name$=".list"]').selectOption("all");
  await criteria.nth(2).locator('[data-action="removeCriterion"]').click();
  await expect(criteria).toHaveCount(2);
  await expect(criteria.nth(0).locator('input[name$=".value"]')).toHaveValue("Silver");
  await expect(criteria.nth(1).locator('input[name$=".value"]')).toHaveValue("Bone");
  await expect(criteria.nth(1).locator('select[name$=".list"]')).toHaveValue("any");
  await criteria.nth(0).locator('select[name$=".list"]').selectOption("exclude");
  await builder.locator('[data-action="saveAndClose"]').click();
  await expect(builder).toHaveCount(0);
  await expect.poll(async () => (await systemOf(page, actorId, ids.trait))["defenses"]).toMatchObject([
    { name: "Non-Silver", classification: "resistance", target: "damage", rule: null, operation: { kind: "numeric", type: "scale", value: "0.5", stage: "beforeDr" }, match: { all: [], any: [{ type: "material", value: "Bone" }], exclude: [{ type: "material", value: "Silver" }] }, stacking: null },
  ]);

  // Basics shows it; deactivating the Trait withdraws it and nothing else.
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await openTab(sheet, "record");
  const defenses = sheet.locator('[data-tab="basics"] [data-basics-defenses]');
  await expect(defenses.getByRole("list", { name: "Damage Resistances" }).locator("li")).toHaveText("Non-Silver ×0.5");
  const actorSource = () => page.evaluate((actorId) => JSON.stringify(game.actors.get(actorId)!.toObject().system), actorId);
  const before = await actorSource();
  await page.evaluate(async ({ actorId, trait }) => {
    await game.actors.get(actorId)!.items.get(trait)!.update({ "system.active": false });
  }, { actorId, trait: ids.trait });
  await expect(defenses.locator(".dos100-hint")).toHaveText("No Defenses.");
  expect(await actorSource()).toBe(before);
  expect(((await systemOf(page, actorId, ids.trait))["defenses"] as unknown[]).length).toBe(1);
});
