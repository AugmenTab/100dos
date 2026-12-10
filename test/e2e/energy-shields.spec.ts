import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { type Page } from "@playwright/test";

// The Energy Shield lifecycle in live Foundry, through the documents: Item
// writes reconcile the Actor's stored state once their cascade settles,
// and a competing exclusive source asks before replacing the primary.
// Only the decision dialog is UI; the markup is browser-tier. No sheet is
// opened, so the prepared figures here never depend on rendering.

type Shields = { primarySourceId: string | null; sources: Record<string, { integrity: number; remainingDelay: number }> };

const stored = (page: Page, actorId: string) =>
  page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system as unknown as { energyShields: Shields }).energyShields, actorId);

const shield = (stacking: string, integrity: number, rechargeDelay: number, rechargeRate: number) => ({ stacking, integrity, rechargeDelay, rechargeRate });

const state = (integrity: number, remainingDelay = 0) => ({ integrity, remainingDelay });

test("shield state follows acquisition, replacement declined and accepted, Overshields, promotion, refresh and reactivation, stored on the Actor alone", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const create = (data: object) =>
    page.evaluate(async ({ actorId, data }) => (await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [data]))[0]!.id, { actorId, data });
  const updateItem = (id: string, data: object) =>
    page.evaluate(async ({ actorId, id, data }) => { await game.actors.get(actorId)!.items.get(id)!.update(data); }, { actorId, id, data });
  const adjust = (data: object) =>
    page.evaluate(async ({ actorId, data }) => { await game.actors.get(actorId)!.update(data); }, { actorId, data });
  const dialog = page.locator(".energy-shield-decision-dialog");

  // 1–2. An equipped exclusive shield becomes the primary at its baseline;
  // then it's partly depleted by hand.
  const armor = await create({ name: "Shield Harness", type: "gear", system: { equipped: true, energyShield: shield("exclusive", 80, 2, 10) } });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: armor, sources: { [armor]: state(80) } });
  await adjust({ [`system.energyShields.sources.${armor}`]: state(50, 1) });

  // 3–4. A competing exclusive shield asks first, comparing both as
  // primaries; Cancel keeps the primary and its state, and the newcomer
  // stays unselected with no state.
  const spare = await create({ name: "Spare Shield", type: "gear", system: { equipped: true, energyShield: shield("exclusive", 60, 3, 10) } });
  await expect(dialog.locator("tr[data-current]")).toContainText("Shield Harness");
  await expect(dialog.locator("tr[data-current]")).toContainText("50 / 80");
  await expect(dialog.locator(`tr[data-shield-source="${spare}"]`)).toContainText("60 / 60");
  await dialog.locator('button[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(250);
  expect(await stored(page, actorId)).toEqual({ primarySourceId: armor, sources: { [armor]: state(50, 1) } });

  // 5. Introducing it again (re-equipped) and switching: it starts at its
  // baseline, and the old exclusive primary keeps no state.
  await updateItem(spare, { "system.equipped": false });
  await page.waitForTimeout(250);
  await updateItem(spare, { "system.equipped": true });
  await dialog.locator('button[data-action="confirm"]').click();
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: spare, sources: { [spare]: state(60) } });

  // 6. A stackable and an Overshield-only source join as Overshields at
  // their own Integrity. The stackable one's Change raises the primary's
  // maximum, never its current Integrity.
  const halo = await create({
    name: "Halo", type: "trait",
    system: { active: true, energyShield: shield("stackable", 25, 1, 5), changes: { computed: [{ id: "c1", enabled: true, target: "energyShieldIntegrity", mode: "add", formula: "20", source: { id: "", name: "" } }], conditional: [] } },
  });
  const ring = await create({ name: "Overcharge Ring", type: "trait", system: { active: true, energyShield: shield("overshieldOnly", 10, 0, 0) } });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: spare, sources: { [spare]: state(60), [halo]: state(25), [ring]: state(10) } });

  // 7. Each Overshield pool is adjusted on its own.
  await adjust({ [`system.energyShields.sources.${halo}.integrity`]: 7, [`system.energyShields.sources.${ring}.integrity`]: 3 });

  // 8–9. Removing the primary promotes the stackable Overshield, which
  // keeps its state; the remaining exclusive source isn't chosen for the
  // user, and the Overshield-only source can't be primary.
  await page.evaluate(async ({ actorId, spare }) => { await game.actors.get(actorId)!.items.get(spare)!.delete(); }, { actorId, spare });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: halo, sources: { [halo]: state(7), [ring]: state(3) } });

  // 10–11. The refresh, as one Actor update: the recharging primary to its
  // resolved maximum (25 + its own Change's 20), the non-recharging
  // Overshield left depleted.
  const updates = await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    let count = 0;
    const hook = Hooks.on("updateActor", (document: unknown) => { if ((document as Actor).id === actorId) count += 1; });
    await (actor as unknown as { refreshEnergyShields(): Promise<boolean> }).refreshEnergyShields();
    Hooks.off("updateActor", hook);
    return count;
  }, actorId);
  expect(updates).toBe(1);
  expect(await stored(page, actorId)).toEqual({ primarySourceId: halo, sources: { [halo]: state(45), [ring]: state(3) } });

  // 12. A source that stops contributing loses its state, and returns at
  // its baseline.
  await updateItem(ring, { "system.active": false });
  await expect.poll(async () => (await stored(page, actorId)).sources[ring]).toBeUndefined();
  await updateItem(ring, { "system.active": true });
  await expect.poll(async () => (await stored(page, actorId)).sources[ring]).toEqual(state(10));

  // 13. Prepared without a sheet; the Item keeps the grant, the Actor the
  // state, and nothing derived is stored.
  const persisted = await page.evaluate(({ actorId, ring }) => {
    const actor = game.actors.get(actorId)!;
    const stage = (actor as unknown as { derivation: { energyShields: { primary: { itemId: string; maximum: { value: number } }; overshield: object; available: number; unselected: { itemId: string }[] } } }).derivation.energyShields;
    return {
      sheetOpen: Boolean((actor.sheet as unknown as { rendered?: boolean } | null)?.rendered),
      primary: [stage.primary.itemId, stage.primary.maximum.value],
      overshield: stage.overshield,
      available: stage.available,
      unselected: stage.unselected.map((source) => source.itemId),
      storedKeys: Object.keys((actor.toObject().system as { energyShields: object }).energyShields).sort(),
      ringGrant: (actor.items.get(ring)!.toObject().system as { energyShield: object }).energyShield,
    };
  }, { actorId, ring });
  expect(persisted).toEqual({
    sheetOpen: false,
    primary: [halo, 45],
    overshield: { value: 10, max: 10 },
    available: 55,
    unselected: [armor],
    storedKeys: ["primarySourceId", "sources"],
    ringGrant: shield("overshieldOnly", 10, 0, 0),
  });
});
