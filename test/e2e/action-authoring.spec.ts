import { type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openItemSheet, openTab } from "./support/item-sheet.js";

// Phase 19.4 authoring that only Foundry can drive: the Action editor's
// dialogs (initiating Tests, inherited Evasion, responses, delivered
// Effects), their saves, cancels and refusals, an Effect dropped onto the
// editor, the Targeting and failure fields, persistence across reopening,
// and duplication keeping links inside the copy. What each tab shows for
// a given Action is browser-tier (item-sheet-action.spec.ts).

const ACTION_STUB = {
  activation: { type: "full", cost: null },
  uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
};

type StoredAction = Record<string, unknown> & {
  type: string;
  tests?: { id: string; basis: { characteristic?: string } }[];
  evasion?: Record<string, unknown>;
  responses?: { id: string; name: string }[];
  deliveries?: { id: string; trigger: string; responseId: string | null; duration: Record<string, unknown> }[];
  template?: Record<string, unknown>;
  onFailure?: Record<string, unknown>;
};

async function closeApps(page: Page, className: string): Promise<void> {
  await page.evaluate(async (className) => {
    for (const app of [...foundry.applications.instances.values()]) {
      if (app.element?.classList.contains(className)) await app.close();
    }
  }, className);
}

test("an Action's Tests, Evasion, responses, delivered Effects, template and failure handling are authored, refused, persisted and duplicated", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const actionId = await page.evaluate(() => foundry.utils.randomID());
  const { weaponId, effectUuid } = await page.evaluate(async ({ actorId, actionId, stub }) => {
    const actor = game.actors.get(actorId)!;
    // By name: a batch's results needn't come back in the order given.
    const created = await actor.createEmbeddedDocuments("Item", [
      { name: "[E2E] Authoring Carbine", type: "weapon", system: { actions: { items: { [actionId]: { id: actionId, name: "Shot", type: "rangedAttack", range: { type: "none" }, ...stub } } } } },
      { name: "[E2E] Stunned", type: "effect" },
    ]);
    const weapon = created.find((i) => i.name === "[E2E] Authoring Carbine")!;
    const effect = created.find((i) => i.name === "[E2E] Stunned")!;
    return { weaponId: weapon.id, effectUuid: effect.uuid };
  }, { actorId, actionId, stub: ACTION_STUB });
  const actions = () => page.evaluate(({ actorId, weaponId }) =>
    JSON.parse(JSON.stringify((game.actors.get(actorId)!.items.get(weaponId)!.system as { actions: { items: Record<string, unknown> } }).actions.items)) as Record<string, StoredAction>, { actorId, weaponId });
  const action = async () => (await actions())[actionId]!;
  const itemSheet = page.locator(`#${await openItemSheet(page, actorId, weaponId)}`);
  await openTab(itemSheet, "details");
  const openEditor = async () => {
    await itemSheet.locator(`button[data-action="editAction"][data-identifier="${actionId}"]`).click();
    const editor = page.locator(".action-sheet");
    await expect(editor).toBeVisible();
    return editor;
  };
  let editor = await openEditor();
  const tab = (id: string) => editor.locator(`[role="tab"][data-group="primary"][data-tab="${id}"]`).click();
  const dialog = page.locator(".application.action-authoring-dialog");
  const notifications = page.locator("#notifications");
  const warned = async (text: string) => {
    await expect(notifications).toContainText(text);
    await page.evaluate(() => ui.notifications?.clear());
  };

  // ── Initiating Tests: add, cancel, refuse, reorder, remove ────────────
  await tab("action");
  const testRows = editor.locator("[data-initiating-tests] tr[data-test-id]");
  await expect(testRows).toContainText(["Warfare Ranged"]);
  await editor.locator('[data-action="addTest"]').click();
  await dialog.locator('select[name="characteristic"]').selectOption("per");
  await dialog.locator('input[name="bonus"]').fill("+5");
  // Thresholds out of order are refused, and the dialog stays.
  await dialog.locator('input[name="success"]').fill("99");
  await dialog.locator('input[name="failure"]').fill("2");
  await dialog.locator('[data-action="saveTestOption"]').click();
  await warned("Critical thresholds must be whole numbers from 1 to 100, success below failure.");
  await dialog.locator('input[name="success"]').fill("3");
  await dialog.locator('input[name="failure"]').fill("98");
  await dialog.locator('[data-action="saveTestOption"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(testRows).toHaveCount(2);
  await expect(editor.locator("[data-tests-alternatives]")).toBeVisible();
  // Cancelling writes nothing.
  await editor.locator('[data-action="addTest"]').click();
  await dialog.locator('[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(testRows).toHaveCount(2);
  // The second moves up and becomes the default.
  await testRows.nth(1).locator('[data-action="moveTestUp"]').click();
  await expect(testRows.first()).toContainText("Perception");
  await expect(testRows.first()).toContainText("Default");
  expect((await action()).tests!.map((t) => t.basis.characteristic)).toEqual(["per", "wfr"]);
  await testRows.nth(1).locator('[data-action="removeTest"]').click();
  await expect(testRows).toHaveCount(1);
  // An Attack keeps at least one.
  await testRows.first().locator('[data-action="removeTest"]').click();
  await warned("An initiating Test is required by this Action.");
  await expect(testRows).toHaveCount(1);

  // ── Inherited Evasion: disable, restore, narrow with a bonus ──────────
  await tab("effects");
  const evasion = editor.locator("tr[data-evasion]");
  await expect(evasion).toContainText("Default");
  await evasion.locator('[data-action="disableEvasion"]').click();
  await expect(evasion).toContainText("Disabled");
  await evasion.locator('[data-action="restoreEvasion"]').click();
  await expect(evasion).toContainText("Default");
  expect((await action()).evasion).toEqual({});
  await evasion.locator('[data-action="editEvasion"]').click();
  // A Ranged Attack is evaded with Agility only.
  await expect(dialog.locator('[name="allowed"]')).toHaveCount(1);
  await dialog.locator('input[name="bonus"]').fill("-10");
  await dialog.locator('[data-action="saveEvasion"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(evasion).toContainText("Override");
  await expect(evasion).toContainText("AGI (-10)");
  expect((await action()).evasion).toEqual({ rangedAttack: { disabled: false, characteristics: ["agi"], bonus: "-10" } });

  // ── A named response, with a nested Test option ───────────────────────
  await editor.locator('[data-action="addResponse"]').click();
  const response = dialog.first();
  await response.locator('input[name="name"]').fill("Evasion");
  await response.locator('[data-action="addResponseOption"]').click();
  await expect(dialog).toHaveCount(2);
  await dialog.last().locator('select[name="characteristic"]').selectOption("tou");
  await dialog.last().locator('[data-action="saveTestOption"]').click();
  await expect(dialog).toHaveCount(1);
  await expect(response.locator("tr[data-response-option]")).toContainText(["Toughness"]);
  // The name survived the nested dialog; Evasion is refused by name.
  await expect(response.locator('input[name="name"]')).toHaveValue("Evasion");
  await response.locator('[data-action="saveResponse"]').click();
  await warned("Use the inherited Evasion row.");
  await response.locator('input[name="name"]').fill("Resist Shock");
  await response.locator('[data-action="saveResponse"]').click();
  await expect(dialog).toHaveCount(0);
  const responseRows = editor.locator("[data-responses] tr[data-response-id]");
  await expect(responseRows).toContainText(["Resist Shock"]);

  // ── An Effect dropped on the editor, with a duration override ─────────
  const dropEffect = (zone: import("@playwright/test").Locator) => zone.evaluate((el, uuid) => {
    const data = new DataTransfer();
    data.setData("text/plain", JSON.stringify({ type: "Item", uuid }));
    el.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  }, effectUuid);
  const dropZone = editor.locator("[data-drop-zone='delivery']");
  await dropEffect(dropZone);
  // The Effect dropped is the one delivered: no list to choose from.
  await expect(dialog.locator("[data-delivery-effect]")).toHaveText("[E2E] Stunned");
  await expect(dialog.locator('select[name="effect"]')).toHaveCount(0);
  await dialog.locator('select[name="trigger"]').selectOption("responseFailure");
  await dialog.locator('select[name="response"]').selectOption({ label: "Resist Shock" });
  await dialog.locator('select[name="duration"]').selectOption("round");
  await dialog.locator('input[name="amount"]').fill("2");
  // Dropping an Effect on the open settings replaces it and keeps them.
  await dropEffect(dialog.locator("form"));
  await expect(dialog.locator('input[name="amount"]')).toHaveValue("2");
  await expect(dialog.locator('select[name="trigger"]')).toHaveValue("responseFailure");
  await dialog.locator('select[name="anchor"]').selectOption("user");
  await dialog.locator('[data-action="saveDelivery"]').click();
  await expect(dialog).toHaveCount(0);
  const deliveryRows = editor.locator("[data-deliveries] tr[data-delivery-id]");
  await expect(deliveryRows.first()).toContainText("On Response Failure Resist Shock");
  await expect(deliveryRows.first()).toContainText("2 Round End of Turn · User");
  // A second, on Hit.
  await dropEffect(dropZone);
  await dialog.locator('select[name="trigger"]').selectOption("hit");
  await dialog.locator('[data-action="saveDelivery"]').click();
  await expect(deliveryRows).toHaveCount(2);

  // A linked response can't be removed out from under its delivery.
  await responseRows.first().locator('[data-action="removeResponse"]').click();
  await warned("Change the linked Effect trigger first.");
  await expect(responseRows).toHaveCount(1);

  // ── Targeting and failure handling ────────────────────────────────────
  await tab("targeting");
  await editor.locator('select[name="template.shape"]').selectOption("cone");
  await expect(editor.locator('input[name="template.angle"]')).toHaveValue("90");
  await expect(editor.locator('input[name="template.size"]')).toHaveValue("5");
  await expect(editor.locator('input[name="template.width"]')).toHaveCount(0);
  await editor.locator('input[name="template.angle"]').fill("400");
  await editor.locator('input[name="template.angle"]').press("Tab");
  await warned("Enter an angle above 0° and at most 360°, or a valid formula.");
  await editor.locator('input[name="template.angle"]').fill("60");
  await editor.locator('input[name="template.angle"]').press("Tab");
  await editor.locator('select[name="template.scatter"]').selectOption("onMiss");
  await expect.poll(async () => (await action()).template).toEqual({ shape: "cone", size: "5", angle: "60", width: "", origin: "selectedPoint", count: "1", scatter: "onMiss" });
  await tab("usage");
  await editor.locator('input[name="onFailure.consume"]').uncheck();
  await expect.poll(async () => (await action()).onFailure).toEqual({ consume: false, roll: true });

  // ── Persisted across closing and reopening ────────────────────────────
  await closeApps(page, "action-sheet");
  editor = await openEditor();
  await tab("effects");
  await expect(editor.locator("tr[data-evasion]")).toContainText("AGI (-10)");
  await expect(editor.locator("[data-responses] tr[data-response-id]")).toContainText(["Resist Shock"]);
  await expect(editor.locator("[data-deliveries] tr[data-delivery-id]")).toHaveCount(2);

  // ── A type change that would strand On Hit: refused, then repaired ───
  await tab("action");
  const typeSelect = editor.locator('select[name="type"]');
  const confirm = page.locator(".application.dialog");
  await typeSelect.selectOption("healing");
  await confirm.locator('[data-action="no"]').click();
  await expect(confirm).toHaveCount(0);
  await warned("Review linked responses and Effects before changing Action type.");
  expect((await action()).type).toBe("rangedAttack");
  await expect(typeSelect).toHaveValue("rangedAttack");
  await typeSelect.selectOption("healing");
  await confirm.locator('[data-action="yes"]').click();
  await expect.poll(async () => (await action()).type).toBe("healing");
  const healed = await action();
  expect(healed.deliveries!.map((d) => d.trigger)).toEqual(["responseFailure", "use"]);
  await expect(editor.locator('[role="tab"][data-group="primary"][data-tab="damage"]')).toHaveText("Healing");

  // ── Duplicating keeps the copy's links inside the copy ────────────────
  await closeApps(page, "action-sheet");
  await itemSheet.locator(`button[data-action="duplicateAction"][data-identifier="${actionId}"]`).click();
  await expect.poll(async () => Object.keys(await actions()).length).toBe(2);
  const copy = Object.values(await actions()).find((a) => a["id"] !== actionId)!;
  expect(copy.deliveries![0]!.responseId).toBe(copy.responses![0]!.id);
  expect(copy.deliveries![0]!.duration).toEqual({ choice: "round", amount: "2", expiration: "endOfTurn", anchor: "user" });
});
