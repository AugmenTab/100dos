// Responding to an Attack in a live world (Phase 19.7): what only Foundry
// can show. The rules, projections and markup are unit and browser tier
// (responses*.test.ts, response-*-view.test.ts, responses.spec.ts). One
// setup (support/attack-fixture.ts): a rifle on Auto (3) fired at Sable
// (Shield 10 / 60) on a Scene; Tests 1 and 3 hit, 2 misses. The card's
// controls appear only for Sable's owners; the dialog cancels without a
// trace, then rolls one Evasion and posts one response card, leaving the
// Attack, its user and Sable as they were.
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { type Flagged, fireAtSable, fixDice, messages, press, sableState, setupAttack, teardownAttack } from "./support/attack-fixture.js";
import { openPlayerClient } from "./support/second-client.js";

test.describe.configure({ mode: "serial" });

test("a defender responds from the Attack card: owners only, cancel leaves no trace, one Evasion rolls and posts its own card", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setupAttack(page, fixtureLane, "[E2E] Responses");
  const player = await openPlayerClient(browser, fixtureLane);
  const window = page.locator(".dos100-response-window");
  try {
    const attack = await fireAtSable(page, ids);
    const responses = async () => (await messages(page)).filter((m: Flagged) => (m.flags[SYSTEM_ID] as { responseCard?: { source: { messageId: string } } } | undefined)?.responseCard?.source.messageId === attack.id);
    const card = page.locator(`#chat [data-message-id="${attack.id}"]`);
    const before = { sable: await sableState(page, ids.sableId), content: attack.content, flag: JSON.stringify(attack.flags) };

    // One control row under Sable's heading, only for her owners: the GM
    // sees it; the Player sees the card but no controls until given Sable.
    const controls = card.locator("[data-card-controls] button[data-respond='evade']");
    await expect(controls).toHaveCount(1);
    const evade = () => press(page, controls);
    await expect(card.locator("[data-card-target] + [data-card-controls]")).toHaveCount(1);
    const theirs = player.page.locator(`#chat [data-message-id="${attack.id}"]`);
    await expect(theirs.locator("[data-action-card]")).toHaveCount(1);
    await expect(theirs.locator("[data-card-controls]")).toHaveCount(0);

    // The dialog: every executed Test, Sable's two hits checked, an Evade TN
    // for each; Cancel posts nothing and changes nothing.
    await evade();
    await expect(window).toHaveCount(1);
    await expect(window.locator("[data-response-row]")).toHaveCount(3);
    await expect(window.locator("[data-row-select]:checked")).toHaveCount(2);
    await expect(window.locator("[data-response-tn]")).toHaveCount(2);
    await expect(window.locator("[data-response-base]")).toHaveAttribute("aria-label", "Evade · AGI 60");
    await expect(window.locator("[data-scenario='0']")).toContainText("10");
    await window.locator("[data-action='cancelDialog']").click();
    await expect(window).toHaveCount(0);
    expect(await responses()).toHaveLength(0);

    // Again, by keyboard where it counts: Test 3 is left unopposed, Test 1
    // evaded with an 05. Sable's +10 to AGI Tests is chosen (her WFM one
    // isn't an Evasion's), re-priced behind the form, then rolled.
    const quick = (modifier: number) => page.evaluate(async ({ sableId, modifier }) => {
      const sable = game.actors.get(sableId)!;
      const row = (id: string, target: string, value: number) => ({ id, enabled: true, target, value: "When ready", modifier: value, source: { id: "", name: "" } });
      const system = { active: true, changes: { conditional: [row("agi", "agiTests", modifier), row("wfm", "wfmTests", -10)] } };
      const item = sable.items.getName("Quick");
      if (item) await item.update({ system });
      else await sable.createEmbeddedDocuments("Item", [{ name: "Quick", type: "trait", system }]);
    }, { sableId: ids.sableId, modifier });
    await quick(5);
    await evade();
    const base = window.locator("[data-response-base]");
    const chosen = window.getByRole("checkbox", { name: "Quick" });
    await expect(window.locator("[data-response-notes] li")).toHaveCount(1);
    await expect(chosen).not.toBeChecked();
    await chosen.focus();
    await page.keyboard.press("Space");
    await expect(base).toHaveAttribute("aria-label", "Evade · AGI 65");
    await expect(chosen).toBeFocused();
    await quick(10);
    await expect(base).toHaveAttribute("aria-label", "Evade · AGI 70");
    await expect(window.locator("[data-response-tn]")).toHaveText(["70", "60"]);
    await window.locator("[data-row-select='3']").uncheck();
    await expect(window.locator("[data-response-roll]")).toHaveText("Roll 1 Evasion");
    await fixDice(page, [[100, 5]]);
    await press(page, window.locator("[data-response-roll]"));
    await expect(window).toHaveCount(0);
    await expect.poll(async () => (await responses()).length).toBe(1);
    const response = (await responses())[0]!;
    type Row = { test: number; outcome: string; lands: boolean; attempt: { roll: number; tn: number; conditionals?: { label: string; value: number }[] } | null };
    const flag = (response.flags[SYSTEM_ID] as { responseCard: { version: number; defender: { name: string }; source: { messageId: string }; rows: Row[] } }).responseCard;
    expect(flag).toMatchObject({ version: 1, defender: { name: "Sable-127" }, source: { messageId: attack.id } });
    expect(flag.rows.map((r) => [r.test, r.outcome, r.lands])).toEqual([[1, "evaded", false], [2, "miss", false], [3, "unopposed", true]]);
    expect(flag.rows[0]!.attempt).toMatchObject({ tn: 70, conditionals: [{ label: "Quick", value: 10 }] });
    expect(response.rolls).toBe(1);
    expect(response.whisper).toBe(0);
    expect(response.content).toContain("1 Hit Remains · #3");
    // The Attack, its card and Sable are as they were.
    const after = (await messages(page)).find((m) => m.id === attack.id)!;
    expect(after.content).toBe(before.content);
    expect(JSON.stringify(after.flags)).toBe(before.flag);
    expect(await sableState(page, ids.sableId)).toEqual(before.sable);

    // The weapon deleted: the card's frozen snapshot still opens the dialog.
    await page.evaluate(async ({ actorId, rifle }) => { await game.actors.get(actorId)!.items.get(rifle)!.delete(); }, { actorId: ids.actorId, rifle: ids.rifle });
    await evade();
    await expect(window.locator("[data-response-row]")).toHaveCount(3);
    await window.locator("form").press("Escape");
    await expect(window).toHaveCount(0);

    // Given Sable, the Player sees her controls.
    await page.evaluate(async ({ sableId, userId }) => { await game.actors.get(sableId)!.update({ ownership: { [userId]: 3 } }); }, { sableId: ids.sableId, userId: player.userId });
    await player.reload();
    await expect(player.page.locator(`#chat [data-message-id="${attack.id}"] [data-card-controls] button[data-respond='evade']`)).toHaveCount(1);

    // A card from before responses were automated says so, once, and
    // offers only Apply Damage.
    await page.evaluate(async ({ id, systemId }) => {
      const message = game.messages.get(id)!;
      const flags = structuredClone(message.flags) as Record<string, { actionCard: { resolution: Record<string, unknown> } }>;
      delete flags[systemId]!.actionCard.resolution.opposition;
      await message.update({ flags }, { recursive: false });
    }, { id: attack.id, systemId: SYSTEM_ID });
    await expect(card.locator("[data-card-controls-older]")).toHaveCount(1);
    await expect(card.locator("[data-card-controls] button[data-respond]")).toHaveCount(0);
    await expect(card.locator("[data-card-controls] button[data-apply-damage]")).toHaveCount(1);
  } finally {
    await teardownAttack(page, ids.sceneId);
    await player.close();
  }
});
