// Applying damage in a live world (Phase 19.8): what only Foundry can
// show. The calculation, rows and form are unit and browser tier
// (apply-damage*.test.ts, apply-damage.spec.ts). One setup
// (support/attack-fixture.ts): a rifle on Auto (3) at Sable (Harness 10 /
// 60, 40 Wounds, DR 4); #1 hits for 18, #2 misses, #3 hits for 20, all
// Pierce 6 to the Torso. From the Attack card no defense is assumed: #1
// spends the shield (8 reaches the body, Pierce stopped: 4 Wounds) and #3
// lands in full (Pierce 6 beats DR 4: 20 Wounds). Cancel changes nothing;
// a change behind the form's back writes nothing and refreshes; one
// deliberate click (a double click) writes once, with no message. A
// response card offers its own Apply Damage, after defenses.
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { type Flagged, fireAtSable, fixDice, messages, press, sableState, setupAttack, teardownAttack } from "./support/attack-fixture.js";
import { openPlayerClient } from "./support/second-client.js";

test.describe.configure({ mode: "serial" });

test("Apply Damage from the Attack and a response card: reviewed costs written once, stale results refused, owners only", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setupAttack(page, fixtureLane, "[E2E] Apply Damage");
  const player = await openPlayerClient(browser, fixtureLane);
  const form = page.locator(".dos100-apply-damage-window");
  try {
    const attack = await fireAtSable(page, ids);
    const card = page.locator(`#chat [data-message-id="${attack.id}"]`);
    const start = await sableState(page, ids.sableId);
    expect(start).toMatchObject({ wounds: 40, temp: 0, shields: [10] });

    // Apply Damage closes Sable's control group; the Player, not owning
    // her, sees none.
    const apply = card.locator("[data-card-controls] > button:last-child");
    await expect(apply).toHaveAttribute("data-apply-damage", "");
    await expect(player.page.locator(`#chat [data-message-id="${attack.id}"] [data-apply-damage]`)).toHaveCount(0);

    // The form: Sable's three rows, her two hits checked, the reviewed
    // pools; Cancel changes nothing.
    await press(page, apply);
    await expect(form).toHaveCount(1);
    await expect(form.locator("tr[data-damage-row]")).toHaveCount(3);
    await expect(form.locator("input[name='damageSelect']:checked")).toHaveCount(2);
    await expect(form.locator("[data-damage-pool='0'] span")).toHaveText("10 → 0 / 60");
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("40 → 16");
    await expect(form.locator("tr[data-damage-row='1.1'] [data-damage-wounds]")).toHaveText("4");
    await expect(form.locator("tr[data-damage-row='3.1'] [data-damage-wounds]")).toHaveText("20");
    await expect(form.locator("tr[data-damage-row='2.1'] [data-damage-wounds]")).toHaveText("—");
    await form.locator("[data-action='cancelDialog']").click();
    await expect(form).toHaveCount(0);
    expect(await sableState(page, ids.sableId)).toEqual(start);

    // Reopened, Sable loses a Wound behind the form's back (its refresh
    // held off): the click writes nothing, warns, and the form refreshes
    // to the new figures.
    await press(page, apply);
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("40 → 16");
    await page.evaluate(async (sableId) => {
      const app = [...foundry.applications.instances.values()].find((a) => a.element?.classList.contains("dos100-apply-damage-window")) as unknown as { render: unknown };
      app.render = () => Promise.resolve(app);
      await game.actors.get(sableId)!.update({ "system.wounds.value": 39 });
      delete (app as { render?: unknown }).render;
    }, ids.sableId);
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("40 → 16");
    // Messages about this fixture (other lanes post their own meanwhile).
    const ours = async () => (await messages(page)).filter((m) => [attack.id, ids.sableId, ids.actorId].some((id) => JSON.stringify(m).includes(id))).length;
    const before = await ours();
    await form.locator("[data-damage-apply]").click();
    await expect(page.locator("#notifications .notification.warning", { hasText: "defenses changed" })).toHaveCount(1);
    await expect(form).toHaveCount(1);
    expect(await sableState(page, ids.sableId)).toEqual({ ...start, wounds: 39 });
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("39 → 15");

    // One deliberate click (even doubled) writes what was reviewed, once,
    // and posts nothing.
    await form.locator("[data-damage-apply]").dblclick();
    await expect(form).toHaveCount(0);
    await expect.poll(() => sableState(page, ids.sableId)).toEqual({ wounds: 15, temp: 0, shields: [0] });
    expect(await ours()).toBe(before);

    // A response: #1 evaded, #3 left unopposed. Its card's Apply Damage
    // starts after defenses: only #3 checked, against the current pools.
    await press(page, card.locator("[data-card-controls] button[data-respond='evade']"));
    const respond = page.locator(".dos100-response-window");
    await respond.locator("[data-row-select='3']").uncheck();
    await fixDice(page, [[100, 5]]);
    await press(page, respond.locator("[data-response-roll]"));
    await expect(respond).toHaveCount(0);
    const isResponse = (m: Flagged) => (m.flags[SYSTEM_ID] as { responseCard?: { source: { messageId: string } } } | undefined)?.responseCard?.source.messageId === attack.id;
    await expect.poll(async () => (await messages(page)).filter(isResponse).length).toBe(1);
    const response = (await messages(page)).find(isResponse)!;
    const responseApply = page.locator(`#chat [data-message-id="${response.id}"] [data-response-actions] button[data-apply-damage]`);
    await expect(responseApply).toHaveCount(1);
    await press(page, responseApply);
    await expect(form.locator("[data-damage-context]")).toContainText("Response");
    await expect(form.locator("tr[data-damage-row]")).toHaveCount(3);
    await expect(form.locator("tr[data-damage-row='1.1'] [data-result]")).toHaveText("Evaded");
    await expect(form.locator("input[name='damageSelect']:checked")).toHaveCount(1);
    await expect(form.locator("tr[data-damage-row='3.1'] input[name='damageSelect']")).toBeChecked();
    await expect(form.locator("[data-damage-pool='1'] span")).toContainText("15 → -5");

    // A Wounds update a hook cancels resolves without writing: reported as
    // nothing written, never as applied, and the form stays to try again.
    await page.evaluate(() => {
      Hooks.once("preUpdateActor", () => false);
    });
    await form.locator("[data-damage-apply]").click();
    await expect(page.locator("#notifications .notification.warning", { hasText: "nothing was written" })).toHaveCount(1);
    await expect(form).toHaveCount(1);
    expect(await sableState(page, ids.sableId)).toEqual({ wounds: 15, temp: 0, shields: [0] });
    await form.locator("form").press("Escape");
    await expect(form).toHaveCount(0);

    // The response card applies on its own: Sable's owning Player, after
    // the Attack's card is deleted and the page reloaded.
    await page.evaluate(async ({ sableId, userId, attackId }) => {
      await game.actors.get(sableId)!.update({ [`ownership.${userId}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
      await game.messages.get(attackId)!.delete();
    }, { sableId: ids.sableId, userId: player.userId, attackId: attack.id });
    await player.reload();
    const playerForm = player.page.locator(".dos100-apply-damage-window");
    const playerApply = player.page.locator(`#chat [data-message-id="${response.id}"] [data-response-actions] button[data-apply-damage]`);
    await expect(playerApply).toHaveCount(1);
    await press(player.page, playerApply);
    await expect(playerForm.locator("tr[data-damage-row='3.1'] input[name='damageSelect']")).toBeChecked();
    await expect(playerForm.locator("[data-damage-pool='1'] span")).toContainText("15 → -5");
    await playerForm.locator("[data-damage-apply]").click();
    await expect(playerForm).toHaveCount(0);
    await expect.poll(() => sableState(page, ids.sableId)).toEqual({ wounds: -5, temp: 0, shields: [0] });
  } finally {
    await teardownAttack(page, ids.sceneId);
    await player.close();
  }
});
