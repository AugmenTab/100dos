import { type Locator } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { e2ePlayerUserLabel } from "./support/e2e-users.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { raw } from "./support/raw-socket.js";
import { collectPageErrors, openPlayerClient } from "./support/second-client.js";

// Phase 18A in a live world: a fresh client loads body state keyed by
// anatomy source; switching between two anatomies that reuse location ids
// keeps each one's own state; a source that no longer exists keeps its
// entries; and restoring a location restores its Armor's Damage Resistance
// without refitting. The medical statistics derive from the effective
// maxima and their own Changes.

const BODY = {
  head: { type: "head", label: "Head", placement: "none", order: 0 },
  torso: { type: "torso", label: "Torso", placement: "none", order: 0 },
  leftArm: { type: "arm", label: "Left Arm", placement: "left", order: 0 },
  rightArm: { type: "arm", label: "Right Arm", placement: "right", order: 0 },
  leftLeg: { type: "leg", label: "Left Leg", placement: "left", order: 0 },
  rightLeg: { type: "leg", label: "Right Leg", placement: "right", order: 0 },
};
const GHOST = "ghostSource00001";
const openTab = (sheet: Locator, tab: string) => sheet.locator(`[role="tab"][data-group="primary"][data-tab="${tab}"]`).click();

type Dr = Record<string, { value: number | null; condition: string; operational: boolean; armorSources: { label: string }[] }>;

test("body state loads per anatomy source, survives anatomy swaps and a missing source, and restores Armor", async ({ foundryPage: page, fixtureLane, browser }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const ids = await page.evaluate(async ({ actorId, body, playerName }) => {
    const actor = game.actors.get(actorId)!;
    const player = game.users.find((u) => u.name === playerName)!;
    await actor.update({ ownership: { default: 0, [player.id]: 3 } });
    const lineup = { str: 40, tou: 54, agi: 40, wfr: 40, wfm: 40, int: 40, per: 40, crg: 40, cha: 40, ldr: 40 };
    await actor.createEmbeddedDocuments("Item", [
      { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: null, tou: 2, agi: null }, baseSize: "normal", bodyLocations: body } },
      // A second anatomy reusing every location id.
      { name: "Twin", type: "race", system: { active: false, baseCharacteristics: lineup, baseMythicCharacteristics: { str: null, tou: 2, agi: null }, baseSize: "normal", bodyLocations: body } },
      { name: "Vest", type: "armor", system: { equipped: true, protection: { arm: { location: { type: "arm", label: "Right Arm", placement: "right", order: 0 }, rating: { piercing: 6, slashing: 6, bludgeoning: 6 }, permutationHardpoints: 0 } } } },
      { name: "Grit", type: "ability", system: { active: true, changes: { computed: [{ id: "grit", enabled: true, target: "deathThreshold", mode: "add", formula: "5", source: { id: "", name: "" } }], conditional: [] } } },
    ]);
    return { human: actor.items.getName("Human")!.id, twin: actor.items.getName("Twin")!.id, vest: actor.items.getName("Vest")!.id };
  }, { actorId, body: BODY, playerName: e2ePlayerUserLabel(fixtureLane) });

  // The Human's right arm and the Twin's left leg destroyed, and a source
  // that is no longer on the Actor.
  const recorded = {
    [ids.human]: { rightArm: { condition: "destroyed", bone: "none", splinted: false }, leftArm: { condition: "healthy", bone: "none", splinted: false } },
    [ids.twin]: { leftLeg: { condition: "destroyed", bone: "none", splinted: false } },
    [GHOST]: { head: { condition: "destroyed", bone: "none", splinted: false } },
  };
  await page.evaluate(({ actorId, recorded }) => game.actors.get(actorId)!.update({ "system.bodyState": recorded }), { actorId, recorded });
  const stored = async () => (await raw(page, { type: "Actor", action: "get", operation: { query: { _id: actorId } } }))[0]!;
  expect((await stored())["system"]).toMatchObject({ bodyState: recorded });

  // A fresh player client loads the world, and edits it.
  const player = await openPlayerClient(browser, fixtureLane);
  try {
    const client = player.page;
    const errors = collectPageErrors(client);
    const read = () => client.evaluate((actorId) => {
      const actor = game.actors.get(actorId)!;
      const system = actor.system as unknown as { dr: Dr; medical: { statistics: Record<string, { value: number | null }>; warnings: object }; wounds: { max: number } };
      return {
        bodyState: JSON.parse(JSON.stringify((actor.toObject().system as { bodyState: object }).bodyState)) as Record<string, Record<string, { condition: string }>>,
        dr: JSON.parse(JSON.stringify(system.dr)) as Dr,
        assignments: JSON.parse(JSON.stringify((actor.toObject().system as { armorAssignments: object }).armorAssignments)) as object,
        death: system.medical.statistics["deathThreshold"]!.value,
        woundsMax: system.wounds.max,
        warnings: system.medical.warnings,
      };
    }, actorId);
    const loaded = await read();
    expect(loaded.bodyState).toEqual(recorded);
    // Destroyed: no figure, the Armor still fitted to it.
    expect(loaded.dr["rightArm"]).toMatchObject({ condition: "destroyed", operational: false, value: null, armorSources: [{ label: "Vest (Right Arm)" }] });
    expect(loaded.dr["leftArm"]).toMatchObject({ condition: "healthy", operational: true, value: 7 });
    // 40 + 2 × (5 + 2) = 54 Wounds; Grit's +5 makes the threshold −59.
    expect([loaded.woundsMax, loaded.death]).toEqual([54, -59]);
    expect(loaded.warnings).toEqual({ wounds: "unconscious", fatigue: null });

    // Combat names the condition in place of figures.
    const sheet = client.locator(`#${await openPcSheet(client, actorId)}`);
    await openTab(sheet, "combat");
    const rightArm = sheet.locator("[data-combat-dr] tr[data-dr-location='rightArm']");
    await expect(rightArm).toHaveAttribute("data-dr-disabled", "destroyed");
    await expect(rightArm.locator("[data-dr-condition]")).toHaveText("Destroyed");

    // Switch to the Twin (same location ids): its own left leg, and a
    // healthy right arm with the Vest's DR; then back again.
    const swap = (off: string, on: string) => client.evaluate(async ({ actorId, off, on }) => {
      const actor = game.actors.get(actorId)!;
      await actor.items.get(off)!.update({ "system.active": false });
      await actor.items.get(on)!.update({ "system.active": true });
    }, { actorId, off, on });
    await swap(ids.human, ids.twin);
    await expect.poll(async () => (await read()).dr["leftLeg"]?.condition).toBe("destroyed");
    expect((await read()).dr["rightArm"]).toMatchObject({ condition: "healthy", value: 13 });
    await expect(rightArm).not.toHaveAttribute("data-dr-disabled");
    await swap(ids.twin, ids.human);
    await expect.poll(async () => (await read()).dr["rightArm"]?.condition).toBe("destroyed");
    expect((await read()).dr["leftLeg"]).toMatchObject({ condition: "healthy" });
    expect((await read()).bodyState).toEqual(recorded);

    // Restoring the arm restores the Vest's DR, never having refitted it.
    const before = (await read()).assignments;
    await client.evaluate(async ({ actorId, human }) => {
      await game.actors.get(actorId)!.update({ [`system.bodyState.${human}.rightArm.condition`]: "healthy" });
    }, { actorId, human: ids.human });
    await expect.poll(async () => (await read()).dr["rightArm"]?.value).toBe(13);
    const after = await read();
    expect(after.assignments).toEqual(before);
    // Only the edited field changed; every other source's state persists.
    expect(after.bodyState).toEqual({ ...recorded, [ids.human]: { ...recorded[ids.human], rightArm: { condition: "healthy", bone: "none", splinted: false } } });
    expect(((await stored())["system"] as { bodyState: Record<string, unknown> }).bodyState[GHOST]).toBeDefined();
    expect(errors).toEqual([]);
  } finally {
    await player.close();
    await page.evaluate((actorId) => game.actors.get(actorId)?.delete(), actorId);
  }
});
