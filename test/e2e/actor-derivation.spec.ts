import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { type Page } from "@playwright/test";

// The Actor's preparation, observed through the document alone: no sheet
// is opened, so nothing here depends on rendering.

type Snapshot = {
  encumbrance: { carried: number; felt: number; total: number };
  load: { carry: number | null; state: string | null };
  landFull: number | null;
  carriedValue: number;
  notes: string[];
  stored: Record<string, unknown>;
};

async function snapshot(page: Page, actorId: string): Promise<Snapshot> {
  return page.evaluate((actorId) => {
    const actor = game.actors.get(actorId)!;
    const system = actor.system as unknown as {
      encumbrance: { carried: number; felt: number; total: number; state: string | null; thresholds: { base: { carry: { value: number } } } | null };
      movement: { base: { full: { value: number | null } } };
      finances: { carried: number };
      conditionalNotes: Record<string, { value: string }[]>;
    };
    return {
      encumbrance: { carried: system.encumbrance.carried, felt: system.encumbrance.felt, total: system.encumbrance.total },
      load: { carry: system.encumbrance.thresholds?.base.carry.value ?? null, state: system.encumbrance.state },
      landFull: system.movement.base.full.value,
      carriedValue: system.finances.carried,
      notes: Object.values(system.conditionalNotes).flat().map((note) => note.value),
      stored: actor.toObject().system as Record<string, unknown>,
    };
  }, actorId);
}

test("physical totals, load, movement and Conditional Notes follow Item changes without a sheet, count each object once, and persist nothing", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const physical = (weight: number, price: number, extra: Record<string, unknown> = {}) => ({ weight: { actual: { base: weight }, felt: { base: weight } }, price: { base: price }, ...extra });
    // STR 5 and TOU 5: Carry Weight 5. AGI 40: Full Move 8.
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, id === "agi" ? 40 : 5]));
    await actor.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseSize: "normal", bodyLocations: {} } },
      { name: "Rucksack", type: "container", system: physical(2, 10, { equipped: true, weightBehavior: { type: "percent", value: 50, when: "equipped" } }) },
      { name: "Box", type: "magazine", system: { ...physical(0.5, 4), caliber: "9mm", capacity: 30, family: "stanag" } },
      { name: "Lucky Charm", type: "trait", system: { changes: { computed: [], conditional: [{ id: "note1", enabled: true, target: "allSkills", value: "+5 when lucky", source: { id: "", name: "" } }] } } },
    ]);
    const id = (name: string) => actor.items.getName(name)!.id;
    await actor.createEmbeddedDocuments("Item", [
      { name: "Bag", type: "container", system: physical(1, 5, { containerId: id("Rucksack") }) },
      { name: "Rifle", type: "weapon", system: physical(3, 100, { ammunition: { type: "detachable", families: ["stanag"], caliber: "9mm", magazineId: id("Box") } }) },
    ]);
    await actor.createEmbeddedDocuments("Item", [{ name: "Rope", type: "gear", system: physical(4, 2, { containerId: id("Bag"), stacking: { type: "stack", quantity: 2 } }) }]);
    return { rucksack: id("Rucksack"), rifle: id("Rifle"), charm: id("Lucky Charm") };
  }, actorId);

  // Rucksack 2 + Bag 1 + Rope 8 = 11 actual, contents felt halved (9 → 4.5);
  // Rifle 3 + its installed Box 0.5, counted once.
  const before = await snapshot(page, actorId);
  expect(before.encumbrance).toEqual({ carried: 14.5, felt: 10, total: 14.5 });
  expect(before.carriedValue).toBe(10 + 5 + 4 + 100 + 4);
  expect(before.notes).toEqual(["+5 when lucky"]);
  // Felt 10 is twice Carry Weight 5: heavily encumbered, movement halved.
  expect(before.load).toEqual({ carry: 5, state: "heavilyEncumbered" });
  expect(before.landFull).toBe(4);

  // Setting the Rucksack down: its contents stop burdening the bearer but
  // are still owned. Unequipping ends its reduction.
  await page.evaluate(async ({ actorId, rucksack, charm }) => {
    const actor = game.actors.get(actorId)!;
    await actor.items.get(rucksack)!.update({ "system.carried": false, "system.equipped": false });
    await actor.items.get(charm)!.update({ "system.active": false });
  }, { actorId, ...ids });
  const after = await snapshot(page, actorId);
  expect(after.encumbrance).toEqual({ carried: 3.5, felt: 3.5, total: 14.5 });
  expect(after.carriedValue).toBe(104);
  expect(after.notes).toEqual([]);
  expect(after.load).toEqual({ carry: 5, state: "normal" });
  expect(after.landFull).toBe(8);

  // Preparing again changes nothing, and none of it was written.
  await page.evaluate((actorId) => game.actors.get(actorId)!.prepareData(), actorId);
  expect(await snapshot(page, actorId)).toEqual(after);
  expect(after.stored["conditionalNotes"]).toBeUndefined();
  expect(after.stored["encumbrance"]).toBeUndefined();
  expect((after.stored["movement"] as { base: { full: object } }).base.full).toEqual({ formula: "" });
});
