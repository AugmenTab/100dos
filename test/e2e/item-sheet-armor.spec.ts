import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { contributingNames, openPcSheet } from "./support/pc-sheet.js";
import { openTab } from "./support/item-sheet.js";

// Armor authoring, persistence and lifecycle need Foundry: form submits,
// the protective-region dialog (an ApplicationV2), Item creation and
// deletion, child grants and equipped propagation. Rendering is covered in
// test/browser/item-sheet-armor.spec.ts; the data rules in unit tests.

type System = Record<string, unknown> & {
  protection: Record<string, { location: { type: string; label: string; placement: string; order: number }; rating: { piercing: number; slashing: number; bludgeoning: number }; permutationHardpoints: number }>;
};

async function worldArmor(page: Page, name: string, system: Record<string, unknown> = {}): Promise<string> {
  return page.evaluate(async ({ name, system }) => {
    for (const stale of game.items.filter((i) => i.name === name)) await stale.delete();
    const item = await Item.create({ name, type: "armor", system });
    if (!item) throw new Error("Failed to create world Armor.");
    return item.uuid;
  }, { name, system });
}

async function systemOf(page: Page, uuid: string): Promise<System> {
  return page.evaluate((uuid) => JSON.parse(JSON.stringify(fromUuidSync(uuid)!.system)) as System, uuid);
}

async function openSheet(page: Page, uuid: string): Promise<Locator> {
  const id = await page.evaluate(async (uuid) => {
    const item = fromUuidSync(uuid)!;
    await item.sheet.render(true);
    return item.sheet.id;
  }, uuid);
  return page.locator(`#${id}`);
}

async function closeSheet(page: Page, uuid: string): Promise<void> {
  await page.evaluate(async (uuid) => {
    await fromUuidSync(uuid)!.sheet.close();
  }, uuid);
}

async function fill(control: Locator, value: string): Promise<void> {
  await control.fill(value);
  await control.press("Tab");
}

const regionDialog = (page: Page) => page.locator(".application.armor-protection-dialog");

function regionKey(system: System, label: string): string {
  const entry = Object.entries(system.protection).find(([, p]) => p.location.label === label);
  if (!entry) throw new Error(`No region ${label}`);
  return entry[0];
}

test("a world Armor is fully authored through its sheet: classifications, equipment times, Hardpoints and linked or differentiated regions, persisting across reopen", async ({ foundryPage: page, fixtureLane }) => {
  const uuid = await worldArmor(page, `[E2E] Armor ${fixtureLane}`);
  let sheet = await openSheet(page, uuid);
  await openTab(sheet, "details");
  const details = sheet.locator('.tab[data-tab="details"]');

  // Each edit saves and re-renders the sheet, so each is awaited before
  // the next, as a person typing would be.
  const saved = async (path: string, expected: unknown) =>
    expect.poll(async () => path.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], await systemOf(page, uuid))).toEqual(expected);
  await fill(details.locator('input[name="system.nickname"]'), "Old Faithful");
  await saved("nickname", "Old Faithful");
  await details.locator('select[name="system.powerType"]').selectOption("semiPowered");
  await saved("powerType", "semiPowered");
  await details.locator('select[name="system.weightClass"]').selectOption("heavy");
  await saved("weightClass", "heavy");
  await fill(details.locator('input[name="system.weaponHardpoints"]'), "4");
  await saved("weaponHardpoints", 4);
  await fill(details.locator('input[name="system.don.value"]'), "16");
  await saved("don.value", 16);
  await details.locator('select[name="system.don.unit"]').selectOption("minute");
  await saved("don", { value: 16, unit: "minute" });
  await fill(details.locator('input[name="system.doff.value"]'), "8");
  await saved("doff", { value: 8, unit: "halfAction" });
  // Unspecified clears the optional weight class back to null.
  await details.locator('select[name="system.weightClass"]').selectOption("");
  await expect.poll(async () => (await systemOf(page, uuid))["weightClass"]).toBeNull();
  await details.locator('select[name="system.weightClass"]').selectOption("medium");
  await saved("weightClass", "medium");
  // A unit or classification that isn't Armor's is refused. Foundry v14's
  // NumberField cleaning clamps to the minimum and rounds integers before
  // validating, as for every such field, so a negative or fractional
  // capacity or duration is stored as the nearest valid whole number.
  await page.evaluate(async (uuid) => {
    const item = fromUuidSync(uuid)!;
    for (const data of [{ "system.don.unit": "day" }, { "system.powerType": "heavy" }, { "system.weightClass": "powered" }]) {
      await item.update(data).catch(() => undefined);
    }
  }, uuid);
  expect(await systemOf(page, uuid)).toMatchObject({ don: { unit: "minute" }, powerType: "semiPowered", weightClass: "medium" });
  await page.evaluate(async (uuid) => {
    await fromUuidSync(uuid)!.update({ "system.weaponHardpoints": -1, "system.doff.value": 2.6 });
  }, uuid);
  expect(await systemOf(page, uuid)).toMatchObject({ weaponHardpoints: 0, doff: { value: 3 } });
  await page.evaluate(async (uuid) => {
    await fromUuidSync(uuid)!.update({ "system.weaponHardpoints": 4, "system.doff.value": 8 });
  }, uuid);
  await saved("doff", { value: 8, unit: "halfAction" });

  // The humanoid shortcut fills an empty profile with the standard six.
  await openTab(sheet, "protection");
  const protection = sheet.locator('.tab[data-tab="protection"]');
  await protection.locator('[data-action="addHumanoidProtection"]').click();
  await expect(protection.locator("tbody tr[data-protection-id]")).toHaveCount(6);
  await expect(protection.locator("[data-hardpoints-total]")).toHaveText("19");

  // A new region: linked by default, so one value sets all three.
  await protection.locator('thead [data-action="addProtection"]').click();
  let dialog = regionDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.locator('input[name="label"]').fill("Tail Guard");
  await dialog.locator('select[name="type"]').selectOption("tail");
  await expect(dialog.locator("button[data-suggest-hardpoints]")).toBeDisabled();
  const mode = dialog.locator("button[data-link-ratings]");
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  await expect(mode).toHaveText("Linked");
  await dialog.locator('input[name="piercing"]').fill("12");
  await expect(dialog.locator('input[name="slashing"]')).toHaveValue("12");
  await expect(dialog.locator('input[name="bludgeoning"]')).toHaveValue("12");
  await expect(dialog.locator("input[data-universal]")).toHaveValue("12");
  await dialog.locator('input[name="permutationHardpoints"]').fill("2");
  await dialog.locator('[data-action="saveAndClose"]').click();
  await expect(dialog).toHaveCount(0);
  let system = await systemOf(page, uuid);
  const tail = system.protection[regionKey(system, "Tail Guard")]!;
  expect(tail).toEqual({ location: { type: "tail", label: "Tail Guard", placement: "none", order: 0 }, rating: { piercing: 12, slashing: 12, bludgeoning: 12 }, permutationHardpoints: 2 });

  // Differentiating: switch to Independent, then each rating is its own.
  const leftArm = regionKey(system, "Left Arm");
  await protection.locator(`tr[data-protection-id="${leftArm}"] [data-action="editProtection"]`).click();
  dialog = regionDialog(page);
  await dialog.locator("button[data-link-ratings]").click();
  await expect(dialog.locator("button[data-link-ratings]")).toHaveText("Independent");
  await dialog.locator('input[name="piercing"]').fill("18");
  await dialog.locator('input[name="slashing"]').fill("23");
  await dialog.locator('input[name="bludgeoning"]').fill("16");
  await expect(dialog.locator("input[data-universal]")).toHaveValue("16");
  // The standard capacity fills only when asked for.
  await dialog.locator('input[name="permutationHardpoints"]').fill("5");
  await dialog.locator("button[data-suggest-hardpoints]").click();
  await expect(dialog.locator('input[name="permutationHardpoints"]')).toHaveValue("2");
  await dialog.locator('[data-action="saveAndClose"]').click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await systemOf(page, uuid)).protection[leftArm]).toMatchObject({ rating: { piercing: 18, slashing: 23, bludgeoning: 16 }, permutationHardpoints: 2 });
  await expect(protection.locator(`tr[data-protection-id="${leftArm}"] [data-rating="universal"]`)).toHaveText("16");

  // Linking unequal ratings says what will happen, and destroys nothing
  // until a rating is edited. The toggle works from the keyboard, switches
  // in place without submitting or losing unsaved values, and Cancel
  // leaves the stored ratings as they were.
  await protection.locator(`tr[data-protection-id="${leftArm}"] [data-action="editProtection"]`).click();
  dialog = regionDialog(page);
  const toggle = dialog.locator("button[data-link-ratings]");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle.locator("i")).toHaveClass(/fa-link-slash/);
  await dialog.locator('input[name="label"]').fill("Left Arm (unsaved)");
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveText("Linked");
  await expect(toggle.locator("i")).toHaveClass(/fa-link(?!-slash)/);
  await expect(dialog.locator("[data-link-hint]")).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[name="label"]')).toHaveValue("Left Arm (unsaved)");
  for (const [name, value] of [["piercing", "18"], ["slashing", "23"], ["bludgeoning", "16"]] as const) {
    await expect(dialog.locator(`input[name="${name}"]`)).toHaveValue(value);
  }
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveText("Independent");
  await expect(dialog.locator("[data-link-hint]")).toBeHidden();
  await toggle.click();
  await dialog.locator('input[name="slashing"]').fill("20");
  for (const name of ["piercing", "bludgeoning"]) await expect(dialog.locator(`input[name="${name}"]`)).toHaveValue("20");
  await expect(dialog.locator("[data-link-hint]")).toBeHidden();
  await expect(dialog.locator("input[data-universal]")).toHaveValue("20");
  await dialog.locator('[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  expect((await systemOf(page, uuid)).protection[leftArm]!.rating).toEqual({ piercing: 18, slashing: 23, bludgeoning: 16 });

  // Duplicate keeps everything under a new key; Delete removes only it.
  await protection.locator(`tr[data-protection-id="${leftArm}"] [data-action="duplicateProtection"]`).click();
  await expect(protection.locator("tbody tr[data-protection-id]")).toHaveCount(8);
  system = await systemOf(page, uuid);
  const copyKey = regionKey(system, "Left Arm (Copy)");
  expect(copyKey).not.toBe(leftArm);
  expect(system.protection[copyKey]).toMatchObject({ rating: { piercing: 18, slashing: 23, bludgeoning: 16 }, permutationHardpoints: 2, location: { type: "arm", placement: "left" } });
  await protection.locator(`tr[data-protection-id="${copyKey}"] [data-action="deleteProtection"]`).click();
  await expect(protection.locator("tbody tr[data-protection-id]")).toHaveCount(7);
  expect(Object.keys((await systemOf(page, uuid)).protection)).not.toContain(copyKey);

  // Everything is still there after closing and reopening.
  await closeSheet(page, uuid);
  sheet = await openSheet(page, uuid);
  await openTab(sheet, "details");
  await expect(sheet.locator('input[name="system.nickname"]')).toHaveValue("Old Faithful");
  await expect(sheet.locator('select[name="system.powerType"]')).toHaveValue("semiPowered");
  await expect(sheet.locator('select[name="system.weightClass"]')).toHaveValue("medium");
  await expect(sheet.locator('select[name="system.don.unit"]')).toHaveValue("minute");
  await expect(sheet.locator('input[name="system.doff.value"]')).toHaveValue("8");
  await openTab(sheet, "protection");
  await expect(sheet.locator("tbody tr[data-protection-id]")).toHaveCount(7);
  await expect(sheet.locator("[data-hardpoints-total]")).toHaveText("21");
  await expect(sheet.locator(`tr[data-protection-id="${leftArm}"] [data-rating]`)).toHaveText(["18", "23", "16", "16"]);
  await closeSheet(page, uuid);
  await page.evaluate(async (uuid) => { await fromUuidSync(uuid)?.delete(); }, uuid);
});

const region = (type: string, label: string, placement: string, order: number, rating: [number, number, number], hardpoints: number) => ({
  location: { type, label, placement, order },
  rating: { piercing: rating[0], slashing: rating[1], bludgeoning: rating[2] },
  permutationHardpoints: hardpoints,
});

const CENTAUR = {
  c9: region("leg", "Rear Right Leg", "right", 1, [10, 12, 8], 3),
  c1: region("head", "Head", "none", 0, [16, 19, 13], 3),
  c3: region("torso", "Lower Torso", "none", 1, [17, 22, 15], 6),
  c2: region("torso", "Upper Torso", "none", 0, [17, 22, 15], 6),
  c4: region("arm", "Left Arm", "left", 0, [18, 23, 16], 2),
  c5: region("arm", "Right Arm", "right", 0, [15, 20, 13], 2),
  c6: region("leg", "Front Left Leg", "left", 0, [16, 21, 14], 3),
  c7: region("leg", "Front Right Leg", "right", 0, [16, 21, 14], 3),
  c8: region("leg", "Rear Left Leg", "left", 1, [10, 12, 8], 3),
};

type Owned = { id: string; name: string; type: string; active?: boolean; equipped?: boolean; grantedBy?: string; protection?: System["protection"] };

async function owned(page: Page, actorId: string): Promise<Owned[]> {
  return page.evaluate((actorId) => game.actors.get(actorId)!.items.map((item) => {
    const system = item.system as { active?: boolean; equipped?: boolean; protection?: unknown };
    return {
      id: item.id,
      name: item.name,
      type: item.type,
      active: system.active,
      equipped: system.equipped,
      grantedBy: item.getFlag("100dos", "grantedBy") as string | undefined,
      protection: JSON.parse(JSON.stringify(system.protection ?? null)) as Owned["protection"],
    };
  }), actorId);
}

test("a centaur suit with an Action, a Change and a child Trait is acquired, equipped, duplicated and deleted coherently from the Inventory", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const name = `[E2E] Barding ${fixtureLane}`;
  const uuid = await worldArmor(page, name, {
    protection: CENTAUR,
    weaponHardpoints: 8,
    weight: { actual: { base: 40 }, felt: { base: 40 } },
    changes: { computed: [{ id: "chg0000000000001", enabled: true, target: "wounds", mode: "add", formula: "5", source: { id: "", name } }], conditional: [] },
    grants: [{ id: "grant00000000001", kind: "child", type: "trait", name: "[E2E] Servo Assist", img: "", system: {} }],
  });

  // The nine regions persist and render in anatomical order; an Action is
  // authored on the world Item like any other Action-bearing type.
  const world = await openSheet(page, uuid);
  await openTab(world, "protection");
  await expect(world.locator("tbody tr[data-protection-id] td:first-child")).toHaveText([
    "Head", "Upper Torso", "Lower Torso", "Left Arm", "Right Arm", "Front Left Leg", "Front Right Leg", "Rear Left Leg", "Rear Right Leg",
  ]);
  await expect(world.locator("[data-hardpoints-total]")).toHaveText("31");
  await openTab(world, "details");
  await world.locator('[data-action="addAction"]').click();
  await expect.poll(async () => Object.keys(((await systemOf(page, uuid))["actions"] as { items: object }).items).length).toBe(1);
  await openTab(world, "links");
  await expect(world.locator('.tab[data-tab="links"]')).toContainText("[E2E] Servo Assist");
  await closeSheet(page, uuid);
  expect((await systemOf(page, uuid)).protection).toEqual(CENTAUR);

  // Acquired by drop: the Armor and its child Trait, which is on but
  // doesn't count until the Armor is equipped.
  await page.evaluate(({ actorId, uuid }) => {
    void game.actors.get(actorId)!.sheet._onDrop({ dataTransfer: { getData: () => JSON.stringify({ type: "Item", uuid }) } });
  }, { actorId, uuid });
  await expect.poll(async () => (await owned(page, actorId)).filter((i) => i.type === "trait").length).toBe(1);
  let items = await owned(page, actorId);
  const armor = items.find((i) => i.type === "armor")!;
  expect(armor).toMatchObject({ name, equipped: false, protection: CENTAUR });
  expect(items.find((i) => i.type === "trait")).toMatchObject({ name: "[E2E] Servo Assist", grantedBy: armor.id });
  await expect.poll(async () => (await owned(page, actorId)).find((i) => i.type === "trait")?.active).toBe(true);
  expect(await contributingNames(page, actorId, "trait")).toEqual([]);

  // Equipping from the Inventory lets the child count.
  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="inventory"]').click();
  const table = sheet.getByRole("region", { name: "Armor", exact: true });
  const row = table.locator(`[data-item-row="${armor.id}"]`);
  await row.locator('[data-action="toggleItemEquipped"]').click();
  await expect.poll(() => contributingNames(page, actorId, "trait")).toEqual(["[E2E] Servo Assist"]);
  // Worn, the Standard suit's felt weight is a quarter of its 40 kg, and
  // the row shows it; taken off, it's the whole weight again.
  const weights = () => page.evaluate(({ actorId, id }) => {
    const weight = game.actors.get(actorId)!.items.get(id)!.system["weight"] as { actual: { total: number }; felt: { total: number } };
    return [weight.actual.total, weight.felt.total];
  }, { actorId, id: armor.id });
  expect(await weights()).toEqual([40, 10]);
  await expect(row).toContainText("10 kgs");
  await row.locator('[data-action="toggleItemEquipped"]').click();
  await expect.poll(weights).toEqual([40, 40]);
  await row.locator('[data-action="toggleItemEquipped"]').click();
  await expect.poll(() => contributingNames(page, actorId, "trait")).toEqual(["[E2E] Servo Assist"]);
  await row.locator('[data-action="toggleItemCarried"]').click();
  await expect(row.locator('[data-action="toggleItemCarried"]')).toHaveAttribute("aria-pressed", "false");

  // Its sheet opens from the row, with its profile.
  await row.locator('[data-action="editItem"]').click();
  const ownedSheet = page.locator(".application.sheet.item.armor").filter({ hasText: name });
  await expect(ownedSheet).toBeVisible();
  await openTab(ownedSheet, "protection");
  await expect(ownedSheet.locator("tbody tr[data-protection-id]")).toHaveCount(9);
  await ownedSheet.locator('[data-action="close"]').click();

  // A duplicate is an independent object with its own child Trait.
  await row.locator('[data-action="duplicateItem"]').click();
  await expect.poll(async () => (await owned(page, actorId)).filter((i) => i.type === "trait").length).toBe(2);
  items = await owned(page, actorId);
  const copy = items.find((i) => i.type === "armor" && i.id !== armor.id)!;
  expect(copy.protection).toEqual(CENTAUR);
  expect(items.filter((i) => i.type === "trait").map((t) => t.grantedBy).sort()).toEqual([armor.id, copy.id].sort());
  await page.evaluate(async ({ actorId, id }) => {
    await game.actors.get(actorId)!.items.get(id)!.update({ "system.protection.c1.rating.piercing": 99 });
  }, { actorId, id: copy.id });
  expect((await owned(page, actorId)).find((i) => i.id === armor.id)!.protection!["c1"]!.rating.piercing).toBe(16);

  // Deleting the original takes its child with it and leaves the copy.
  await row.locator('[data-action="deleteItem"]').click();
  await expect.poll(async () => (await owned(page, actorId)).map((i) => i.grantedBy ?? i.id).sort()).toEqual(
    [copy.id, copy.id, items.find((i) => i.type === "ability")!.id].sort(),
  );
  await expect(table.locator("tbody tr[data-item-row]")).toHaveCount(1);
  await expect(table.locator(`[data-item-row="${copy.id}"]`)).toBeVisible();
  await page.evaluate(async (uuid) => { await fromUuidSync(uuid)?.delete(); }, uuid);
});
