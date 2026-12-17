import { type Locator } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { e2ePlayerUserLabel } from "./support/e2e-users.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";
import { raw } from "./support/raw-socket.js";
import { collectPageErrors, openPlayerClient } from "./support/second-client.js";

// Phase 18A in a live world: body state written by an older build (only a
// `destroyed` flag per location) loads as a condition, for a world Actor
// and for a synthetic token Actor whose own delta still holds the flag;
// loading again changes nothing; switching between two anatomies that
// reuse location ids keeps each one's own state; a source that no longer
// exists keeps its entries; and restoring a location restores its Armor's
// Damage Resistance without refitting. The medical statistics derive from
// the effective maxima and their own Changes.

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

test("legacy destroyed flags load as conditions for world and synthetic Actors, idempotently, across anatomy swaps, with Armor restored", async ({ foundryPage: page, fixtureLane, browser }) => {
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

  // Written past every client, exactly as the older build stored it.
  const legacy = {
    [ids.human]: { rightArm: { destroyed: true }, leftArm: { destroyed: false } },
    [ids.twin]: { leftLeg: { destroyed: true } },
    [GHOST]: { head: { destroyed: true } },
  };
  await raw(page, { type: "Actor", action: "update", operation: { updates: [{ _id: actorId, system: { bodyState: legacy } }], modifiedTime: Date.now(), diff: false, recursive: true, render: false } });
  const stored = async () => (await raw(page, { type: "Actor", action: "get", operation: { query: { _id: actorId } } }))[0]!;
  expect((await stored())["system"]).toMatchObject({ bodyState: legacy });

  // An unlinked token whose own delta still says the right arm is fine and
  // the torso destroyed, in the old shape, over its base Actor.
  const placed = await page.evaluate(async ({ actorId, systemId, lane }) => {
    for (const scene of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await scene.delete();
    const scene = await Scene.create({ name: "[E2E] Medical", flags: { [systemId]: { e2eLane: lane } } });
    const [token] = await scene!.createEmbeddedDocuments("Token", [{ name: "PC", actorId, actorLink: false, x: 100, y: 100 }]);
    return { sceneId: scene!.id, tokenId: token!.id };
  }, { actorId, systemId: SYSTEM_ID, lane: fixtureLane });
  await raw(page, {
    type: "Token",
    action: "update",
    operation: { parentUuid: `Scene.${placed.sceneId}`, updates: [{ _id: placed.tokenId, delta: { system: { bodyState: { [ids.human]: { rightArm: { destroyed: false }, torso: { destroyed: true } } } } } }], modifiedTime: Date.now(), diff: false, recursive: true, render: false },
  });
  const storedActor = await stored();
  const [storedScene] = await raw(page, { type: "Scene", action: "get", operation: { query: { _id: placed.sceneId } } });

  const migrated = {
    [ids.human]: { rightArm: { condition: "destroyed", bone: "none", splinted: false }, leftArm: { condition: "healthy", bone: "none", splinted: false } },
    [ids.twin]: { leftLeg: { condition: "destroyed", bone: "none", splinted: false } },
    [GHOST]: { head: { condition: "destroyed", bone: "none", splinted: false } },
  };

  // Loading, as a fresh client does: the world Actor and the synthetic one
  // are each constructed from what is stored (the GM page rebuilds both
  // the same way, since a raw request's response isn't applied to it).
  const load = () =>
    page.evaluate(({ storedActor, storedScene, tokenId }) => {
      const C = (globalThis as unknown as { CONFIG: Record<string, { documentClass: new (data: object, context?: object) => { toObject(): Record<string, unknown> } }> }).CONFIG;
      const actor = new C["Actor"]!.documentClass(storedActor) as unknown as { system: { bodyState: object; dr: Dr }; toObject(): { system: { bodyState: object } } };
      (game.actors as unknown as { set(id: string, doc: unknown): void }).set((storedActor as { _id: string })._id, actor);
      const scene = new C["Scene"]!.documentClass(storedScene) as unknown as { tokens: Map<string, { actor: { system: { bodyState: object; dr: Dr } } }> };
      const synthetic = scene.tokens.get(tokenId)!.actor;
      const again = new C["Actor"]!.documentClass(actor.toObject()).toObject() as { system: { bodyState: object } };
      return {
        world: JSON.parse(JSON.stringify(actor.toObject().system.bodyState)) as object,
        twice: JSON.parse(JSON.stringify(again.system.bodyState)) as object,
        dr: JSON.parse(JSON.stringify(actor.system.dr)) as Dr,
        synthetic: JSON.parse(JSON.stringify(synthetic.system.bodyState)) as object,
        syntheticDr: JSON.parse(JSON.stringify(synthetic.system.dr)) as Dr,
      };
    }, { storedActor, storedScene: storedScene!, tokenId: placed.tokenId });
  const first = await load();
  expect(first.world).toEqual(migrated);
  expect(first.twice).toEqual(migrated);
  expect((await load()).world).toEqual(migrated);
  expect(JSON.stringify(first.world)).not.toContain("destroyed\":");
  // The stored world is untouched by loading.
  expect((await stored())["system"]).toMatchObject({ bodyState: legacy });
  // Destroyed: no figure, the Armor still fitted to it.
  expect(first.dr["rightArm"]).toMatchObject({ condition: "destroyed", operational: false, value: null, armorSources: [{ label: "Vest (Right Arm)" }] });
  expect(first.dr["leftArm"]).toMatchObject({ condition: "healthy", operational: true, value: 7 });
  // The token's own layer, migrated on its own: its false (Healthy)
  // overrides the base's Destroyed; its true destroys the torso.
  expect(first.synthetic).toMatchObject({ [ids.human]: { rightArm: { condition: "healthy" }, torso: { condition: "destroyed" }, leftArm: { condition: "healthy" } } });
  expect(first.syntheticDr["rightArm"]).toMatchObject({ operational: true, value: 13 });
  expect(first.syntheticDr["torso"]).toMatchObject({ operational: false, value: null });

  // A fresh player client loads the world the same way, and edits it.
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
    expect(loaded.bodyState).toEqual(migrated);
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
    expect((await read()).bodyState).toEqual(migrated);

    // Restoring the arm restores the Vest's DR, never having refitted it.
    const before = (await read()).assignments;
    await client.evaluate(async ({ actorId, human }) => {
      await game.actors.get(actorId)!.update({ [`system.bodyState.${human}.rightArm.condition`]: "healthy" });
    }, { actorId, human: ids.human });
    await expect.poll(async () => (await read()).dr["rightArm"]?.value).toBe(13);
    const after = await read();
    expect(after.assignments).toEqual(before);
    // Only the edited field changed; every other source's state persists.
    expect(after.bodyState).toEqual({ ...migrated, [ids.human]: { ...migrated[ids.human], rightArm: { condition: "healthy", bone: "none", splinted: false } } });
    expect(((await stored())["system"] as { bodyState: Record<string, unknown> }).bodyState[GHOST]).toBeDefined();
    expect(errors).toEqual([]);

    // The edit stored the condition beside the old flag (nothing rewrites
    // the record wholesale); after a reload the edit still stands.
    expect(((await stored())["system"] as { bodyState: Record<string, Record<string, object>> }).bodyState[ids.human]!["rightArm"]).toEqual({ destroyed: true, condition: "healthy" });
    await player.reload();
    await expect.poll(async () => (await read()).dr["rightArm"]?.condition).toBe("healthy");
    expect((await read()).dr["rightArm"]!.value).toBe(13);
  } finally {
    await player.close();
    await page.evaluate(async ({ actorId, sceneId }) => {
      await game.scenes.get(sceneId)?.delete();
      await game.actors.get(actorId)?.delete();
    }, { actorId, sceneId: placed.sceneId });
  }
});
