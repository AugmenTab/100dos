import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { type Page } from "@playwright/test";

// The Energy Shield lifecycle in live Foundry, through the documents: Item
// writes reconcile the Actor's stored state once their cascade settles,
// and a competing exclusive source asks before replacing the primary.
// Only the decision dialog is UI; the markup is browser-tier.

type Shields = { primarySourceId: string | null; sources: Record<string, { integrity: number; remainingDelay: number }> };

const stored = (page: Page, actorId: string) =>
  page.evaluate((actorId) => (game.actors.get(actorId)!.toObject().system as unknown as { energyShields: Shields }).energyShields, actorId);

const shield = (stacking: string, integrity: number, rechargeDelay: number, rechargeRate: number) => ({ stacking, integrity, rechargeDelay, rechargeRate });

test("shield state follows acquisition, a declined replacement, explicit selection, refresh, unequipping and deletion", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const create = (data: object) =>
    page.evaluate(async ({ actorId, data }) => (await game.actors.get(actorId)!.createEmbeddedDocuments("Item", [data]))[0]!.id, { actorId, data });

  // An equipped exclusive shield becomes the primary at its baseline.
  const armor = await create({ name: "Shield Harness", type: "gear", system: { equipped: true, energyShield: shield("exclusive", 80, 2, 10) } });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: armor, sources: { [armor]: { integrity: 80, remainingDelay: 0 } } });

  // A stackable source joins as an Overshield at its own Integrity. Its
  // Change raises the primary's maximum, never its current Integrity.
  const halo = await create({
    name: "Halo", type: "trait",
    system: { active: true, energyShield: shield("stackable", 25, 1, 5), changes: { computed: [{ id: "c1", enabled: true, target: "energyShieldIntegrity", mode: "add", formula: "20", source: { id: "", name: "" } }], conditional: [] } },
  });
  await expect.poll(async () => (await stored(page, actorId)).sources[halo]).toEqual({ integrity: 25, remainingDelay: 0 });
  expect(await page.evaluate((actorId) => {
    const stage = (game.actors.get(actorId) as unknown as { derivation: { energyShields: { primary: { maximum: { value: number }; integrity: number }; overshield: { value: number; max: number } } } }).derivation.energyShields;
    return { max: stage.primary.maximum.value, integrity: stage.primary.integrity, overshield: stage.overshield };
  }, actorId)).toEqual({ max: 100, integrity: 80, overshield: { value: 25, max: 25 } });

  // A second exclusive shield asks first; Cancel keeps the primary and its
  // state, and the newcomer stays unselected with no state.
  const spare = await create({ name: "Spare Shield", type: "gear", system: { equipped: true, energyShield: shield("exclusive", 60, 3, 10) } });
  const dialog = page.locator(".energy-shield-decision-dialog");
  await expect(dialog.locator("tr[data-current]")).toContainText("Shield Harness");
  await expect(dialog.locator(`tr[data-shield-source="${spare}"]`)).toContainText("80 / 80");
  await dialog.locator('button[data-action="cancelDialog"]').click();
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(200);
  expect(await stored(page, actorId)).toEqual({ primarySourceId: armor, sources: { [armor]: { integrity: 80, remainingDelay: 0 }, [halo]: { integrity: 25, remainingDelay: 0 } } });

  // Choosing it later: it starts at its baseline as the primary; the old
  // exclusive primary keeps no state.
  await page.evaluate(({ actorId, spare }) => (game.actors.get(actorId) as unknown as { selectPrimaryEnergyShield(id: string): Promise<boolean> }).selectPrimaryEnergyShield(spare), { actorId, spare });
  expect(await stored(page, actorId)).toEqual({ primarySourceId: spare, sources: { [spare]: { integrity: 80, remainingDelay: 0 }, [halo]: { integrity: 25, remainingDelay: 0 } } });

  // A manual adjustment, then the refresh: one Actor update, back to each
  // resolved maximum with no delay.
  const updates = await page.evaluate(async ({ actorId, spare, halo }) => {
    const actor = game.actors.get(actorId)!;
    await actor.update({ [`system.energyShields.sources.${spare}`]: { integrity: 10, remainingDelay: 3 }, [`system.energyShields.sources.${halo}.integrity`]: 4 });
    let count = 0;
    const hook = Hooks.on("updateActor", (document: unknown) => { if ((document as Actor).id === actorId) count += 1; });
    await (actor as unknown as { refreshEnergyShields(): Promise<boolean> }).refreshEnergyShields();
    Hooks.off("updateActor", hook);
    return count;
  }, { actorId, spare, halo });
  expect(updates).toBe(1);
  expect(await stored(page, actorId)).toEqual({ primarySourceId: spare, sources: { [spare]: { integrity: 80, remainingDelay: 0 }, [halo]: { integrity: 25, remainingDelay: 0 } } });

  // Unequipping the primary: the stackable Overshield is promoted, keeping
  // its state; the remaining exclusive source isn't chosen for the user.
  await page.evaluate(async ({ actorId, spare, halo }) => {
    const actor = game.actors.get(actorId)!;
    await actor.update({ [`system.energyShields.sources.${halo}.integrity`]: 7 });
    await actor.items.get(spare)!.update({ "system.equipped": false });
  }, { actorId, spare, halo });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: halo, sources: { [halo]: { integrity: 7, remainingDelay: 0 } } });

  // Deleting the last contributing source discards its state.
  await page.evaluate(async ({ actorId, halo }) => { await game.actors.get(actorId)!.items.get(halo)!.delete(); }, { actorId, halo });
  await expect.poll(() => stored(page, actorId)).toEqual({ primarySourceId: null, sources: {} });
});
