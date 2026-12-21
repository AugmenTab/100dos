import { type Page } from "@playwright/test";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet } from "./support/pc-sheet.js";

// Phase 19.3 in a live world: embedded objects are Actor records written
// through the executor. Confirmed consequences ingest once, in attack and
// hit order, crossing a Needle threshold at the exact triggering hit; the
// Medical tab adds, edits and removes records through its dialog, refuses
// stale edits, opens a group from its concern, keeps a former anatomy's
// label, and persists across reopening.

const at = (type: string, label: string, placement: string, order: number) => ({ type, label, placement, order });
const HUMAN = {
  head: at("head", "Head", "none", 0),
  torso: at("torso", "Torso", "none", 0),
  leftArm: at("arm", "Arm", "left", 0),
  rightArm: at("arm", "Arm", "right", 0),
  leftLeg: at("leg", "Leg", "left", 0),
  rightLeg: at("leg", "Leg", "right", 0),
};
const LINEUP = { str: 40, tou: 40, agi: 40, wfr: 40, wfm: 40, int: 40, per: 40, crg: 40, cha: 40, ldr: 40 };

type Embedded = { objects: Record<string, { kind: string; quantity: number; threshold: number | null; source: { label: string }; location: { label: string } | null }>; events: Record<string, { dice: number; trigger: { testIndex: number; hitIndex: number } }>; ingested: string[] };

const embedded = (page: Page, actorId: string) => page.evaluate((actorId) => JSON.parse(JSON.stringify((game.actors.get(actorId)!.toObject().system as { embedded: unknown }).embedded)) as unknown, actorId) as Promise<Embedded>;

test("embedded objects ingest once, cross at the exact hit, and are managed from Medical", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId } = await resetFixtures(page, fixtureLane);
  const race1 = await page.evaluate(
    async ({ actorId, body, lineup }) => {
      const actor = game.actors.get(actorId)!;
      const [race] = await actor.createEmbeddedDocuments("Item", [
        { name: "Human", type: "race", system: { active: true, baseCharacteristics: lineup, baseMythicCharacteristics: { str: null, tou: null, agi: null }, baseSize: "normal", bodyLocations: body } },
      ]);
      return race!.id;
    },
    { actorId, body: HUMAN, lineup: LINEUP },
  );

  // 1. The gate fixture, ingested as confirmed consequences: weapon A
  // lodges 3 + 1 across two locations, the identical weapon B 2.
  const ingest = (consequences: object[]) =>
    page.evaluate(
      async ({ actorId, consequences }) => {
        const result = await game.dos100.embedded.ingest(game.actors.get(actorId)!, consequences as never);
        return JSON.parse(JSON.stringify(result)) as { ok: boolean; value?: { changed: boolean; outcomes: { key: string; outcome: string; events: string[] }[] } };
      },
      { actorId, consequences },
    );
  const loc = (locationId: string, label: string) => ({ sourceItemId: race1, locationId, label });
  const A = { instance: "Actor.grunt.Item.needlerA", itemUuid: null, label: "Type-33 Needler" };
  const B = { instance: "Scene.s.Token.t2.Actor.grunt.Item.needlerA", itemUuid: null, label: "Type-33 Needler" };
  const hit = (executionId: string, testIndex: number, hitIndex: number, extra: object = {}) => ({
    provenance: { executionId, testIndex, hitIndex, roundId: null, messageId: null },
    order: 1,
    status: "confirmed",
    hit: true,
    rules: { needle: 5, spike: false, arrow: false, impaled: false },
    quantity: 1,
    shieldIntercepted: false,
    woundDamage: null,
    damage: "",
    location: loc("torso", "Torso"),
    source: A,
    shooter: { actorUuid: null, tokenUuid: null, label: "Grunt A" },
    ...extra,
  });
  const seeded = await ingest([
    hit("e1", 0, 0, { quantity: 3, location: loc("leftArm", "Left Arm") }),
    hit("e1", 1, 0),
    hit("e2", 0, 0, { quantity: 2, source: B, shooter: { actorUuid: null, tokenUuid: null, label: "Grunt B" }, location: loc("rightLeg", "Right Leg"), order: 2 }),
  ]);
  expect(seeded.ok).toBe(true);

  const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
  await sheet.locator('[role="tab"][data-group="primary"][data-tab="medical"]').click();
  const tab = sheet.locator('.tab[data-tab="medical"]');
  const counts = tab.locator("[data-embedded-needles] [data-embedded-count] strong");
  await expect(counts).toHaveText(["4 / 5", "2 / 5"]);
  await expect(tab.locator("[data-embedded-concerns]")).toHaveCount(0);
  await expect(tab.locator("tr[data-location='leftArm'] [data-location-embedded]")).toHaveText("Needle × 3 · Type-33 Needler");

  // 2. A miss on Test 1, then a confirmed lodging on Test 2 hit 1: exactly
  // one 5D10 Supercombine, attributed to that hit; Test 2 hit 2 still lodges.
  const crossing = await ingest([hit("e3", 2, 1, { order: 3 }), hit("e3", 1, 0, { hit: false, order: 3 }), hit("e3", 2, 0, { order: 3 })]);
  expect(crossing.value!.outcomes.map((o) => [o.key, o.outcome, o.events.length])).toEqual([
    ["e3/1/0", "notLodged", 0],
    ["e3/2/0", "lodged", 1],
    ["e3/2/1", "lodged", 0],
  ]);
  let stored = await embedded(page, actorId);
  expect(Object.values(stored.events)).toEqual([expect.objectContaining({ dice: 5, trigger: expect.objectContaining({ testIndex: 2, hitIndex: 0 }) })]);
  await expect(counts).toHaveText(["2 / 5", "1 / 5"]);

  // 3. Retrying the same event writes nothing and adds no event.
  const retry = await ingest([hit("e3", 2, 0, { order: 3 }), hit("e3", 1, 0, { hit: false, order: 3 })]);
  expect(retry.value).toMatchObject({ changed: false });
  expect(Object.keys((await embedded(page, actorId)).events)).toHaveLength(1);

  // 4. A provisional hit and an unresolved shield stay pending, writing
  // nothing; an intercepted one never lodges.
  const pending = await ingest([hit("e4", 0, 0, { status: "provisional" }), hit("e4", 0, 1, { shieldIntercepted: null }), hit("e4", 0, 2, { shieldIntercepted: true })]);
  expect(pending.value!.outcomes.map((o) => o.outcome)).toEqual(["pending", "pending", "notLodged"]);
  await expect(counts).toHaveText(["2 / 5", "1 / 5"]);

  // 5. Add by hand: a Spike, validated, then a Needle explicitly joining
  // the second listed group, which makes it ready: a concern, never an
  // event.
  const dialog = page.locator("[data-embedded-dialog]");
  await tab.locator("h3 [data-action='addEmbedded']").click();
  await dialog.locator("[name='kind']").selectOption("spike");
  await dialog.locator("[name='weapon']").fill("Spiker");
  await dialog.locator("[name='damage']").fill("-1");
  await dialog.locator("[data-action='save']").click();
  await expect(page.getByText("a valid damage value or formula").first()).toBeVisible();
  await dialog.locator("[name='damage']").fill("8");
  await dialog.locator("[name='location']").selectOption(`${race1}.torso`);
  await dialog.locator("[data-action='save']").click();
  await expect(dialog).toHaveCount(0);
  await expect(tab.locator("[data-embedded-others] tbody > tr[data-embedded-row]")).toContainText(["Spike"]);

  await tab.locator("[data-embedded-needles] tr[data-embedded-row]").nth(1).locator("[data-action='addEmbedded']").click();
  await expect(dialog.locator("[name='weapon']")).toHaveJSProperty("readOnly", true);
  await dialog.locator("[name='quantity']").fill("4");
  await dialog.locator("[data-action='save']").click();
  await expect(counts).toHaveText(["2 / 5", "5 / 5"]);
  expect(Object.keys((await embedded(page, actorId)).events)).toHaveLength(1);

  // 6. The concern opens and focuses that group.
  const cue = tab.locator("[data-embedded-concerns] button").first();
  // Groups list by their oldest remaining Needle, so after the crossing
  // Grunt B's group comes first and the joined one is Grunt A's.
  await expect(cue).toContainText("Supercombine · Type-33 Needler · Grunt A");
  await cue.click();
  const groupRow = tab.locator("[data-embedded-needles] tr[data-embedded-row]").nth(1);
  await expect(groupRow).toBeFocused();
  await expect(tab.locator("[data-embedded-needles] [data-embedded-record]")).toHaveCount(2);

  // 7. A threshold correction applies to the group; a stale edit is refused.
  const record = tab.locator("[data-embedded-needles] [data-embedded-record]").first();
  await record.locator("[data-action='editEmbedded']").click();
  // Another window changes every record meanwhile, without re-rendering
  // this sheet.
  await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const objects = (actor.toObject().system as { embedded: { objects: Record<string, unknown> } }).embedded.objects;
    const update = Object.fromEntries(Object.keys(objects).map((id) => [`system.embedded.objects.${id}.notes`, "changed elsewhere"]));
    await (actor as unknown as { update(data: object, options: object): Promise<unknown> }).update(update, { render: false });
  }, actorId);
  await dialog.locator("[name='threshold']").fill("8");
  await dialog.locator("[data-action='save']").click();
  await expect(page.getByText(/wasn't changed/).first()).toBeVisible();
  await expect(counts).toHaveText(["2 / 5", "5 / 5"]);
  await expect(dialog).toHaveCount(0);
  await tab.locator("[data-embedded-needles] [data-embedded-record]").first().locator("[data-action='editEmbedded']").click();
  await dialog.locator("[name='threshold']").fill("8");
  await dialog.locator("[data-action='save']").click();
  await expect(counts).toHaveText(["2 / 5", "5 / 8"]);
  // No longer ready: only the Spike's concern remains.
  await expect(tab.locator("[data-embedded-concerns] button")).toHaveText([/Spike × 1/]);

  // 8. Remove one record, confirmed; Wounds are untouched.
  const woundsBefore = await page.evaluate((actorId) => (game.actors.get(actorId)!.system as { wounds: { value: number } }).wounds.value, actorId);
  await tab.locator("[data-embedded-others] [data-action='removeEmbedded']").click();
  await page.locator(".application.dialog [data-action='yes']").click();
  await expect(tab.locator("[data-embedded-others]")).toHaveCount(0);
  expect(await page.evaluate((actorId) => (game.actors.get(actorId)!.system as { wounds: { value: number } }).wounds.value, actorId)).toBe(woundsBefore);

  // 9. A changed anatomy keeps the recorded label, marked unavailable.
  await page.evaluate(
    async ({ actorId, race1 }) => {
      const actor = game.actors.get(actorId)!;
      await actor.items.get(race1)!.update({ "system.active": false });
    },
    { actorId, race1 },
  );
  await tab.locator("[data-embedded-needles] tr[data-embedded-row]").first().locator("[data-action='toggleEmbeddedExpanded']").click();
  await expect(tab.locator("[data-embedded-needles] [data-embedded-record] [data-location-unavailable]").first()).toContainText("(not in current anatomy)");

  // 10. Persistence: a fresh sheet reads the same records; narrow, nothing
  // scrolls sideways.
  await page.evaluate((actorId) => game.actors.get(actorId)!.sheet!.close(), actorId);
  const reopened = page.locator(`#${await openPcSheet(page, actorId)}`);
  await reopened.locator('[role="tab"][data-group="primary"][data-tab="medical"]').click();
  await expect(reopened.locator("[data-embedded-needles] [data-embedded-count] strong")).toHaveText(["2 / 5", "5 / 8"]);
  await page.evaluate((actorId) => (game.actors.get(actorId)!.sheet as unknown as { setPosition(p: object): void }).setPosition({ width: 520 }), actorId);
  const overflow = await reopened.locator(".primary-tab-content").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  stored = await embedded(page, actorId);
  expect(stored.ingested).toContain("e3/2/0");
});
