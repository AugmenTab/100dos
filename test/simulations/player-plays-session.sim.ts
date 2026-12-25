// Journey: an ordinary session with a finished character — use an Ability,
// run out of uses, take damage, pick up a status and an Effect, and get the
// Ability back when the encounter ends. Beats the system can't perform yet
// stay in the script as pending, in the order they'd happen.
import { PcSheetView } from "./support/sheets.js";
import { expect, test } from "./support/table.js";
import { SYSTEM_ID } from "../e2e/support/constants.js";

test("a player plays through a combat encounter", async ({ table }) => {
  const hero = table.name("Kara Voss");
  const strike = table.name("Power Strike");

  await table.givenCharacter("a built character with a pinned once-per-encounter attack and an Energy Shield", {
    name: hero,
    system: {
      wounds: { value: 20, max: 20 },
      skills: { investigation: { name: "Investigation", difficulty: "basic", type: [], training: "plus20", characteristic: "int", characteristics: ["int", "per", "cha"], pinned: false, description: "" } },
    },
    items: [
      { name: table.name("Human"), type: "race", system: { active: true, baseCharacteristics: Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, 40])), baseSize: "normal", bodyLocations: {} } },
      { name: table.name("Shield Harness"), type: "gear", system: { equipped: true, energyShield: { stacking: "exclusive", integrity: 60, rechargeDelay: 2, rechargeRate: 10 } } },
      {
        name: strike,
        type: "ability",
        system: {
          actions: {
            pinned: true,
            items: {
              strike0000000001: {
                id: "strike0000000001",
                name: "Power Strike",
                type: "meleeAttack",
                activation: { type: "full", cost: null },
                // As the sheet creates an Attack (abstract-item-sheet.ts).
                attack: { held: "default", bonus: "", critical: { success: 1, failure: 100 } },
                damage: { dice: { count: "1", die: "d10" }, base: "3", pierce: "0", types: ["bludgeoning"], specialDamageBonus: "" },
                // max is seeded: nothing in the UI can set it (see the GM journey).
                uses: { per: "encounter", value: 1, max: 1, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 1, formula: "", perAttack: false } },
              },
            },
          },
        },
      },
    ],
  });

  const strikeUses = async (): Promise<number> => {
    const ability = (await table.actor(hero)).items.find((i) => i.name === strike)!;
    return (ability.system.actions as { items: Record<string, { uses: { value: number } }> }).items.strike0000000001!.uses.value;
  };

  let pc!: PcSheetView;
  // Other workers post to the same chat: only this hero's messages.
  const heroMessages = () => table.page.locator("#chat .chat-message").filter({ hasText: hero });

  await table.beat("open the character from the Actors directory", async () => {
    pc = new PcSheetView(table, await table.open("actors", hero));
    await pc.tab("dashboard");
  });

  await table.beat("use Power Strike from Quick Use: plan the Attack, roll it and read the card, spending its one use", async () => {
    await pc.root.getByRole("button", { name: strike }).click();
    const dialog = table.page.locator(".dos100-action-use-window");
    // It takes a Full Action, so that is all the form offers.
    const length = dialog.getByLabel("Attack Count");
    await expect(length).toHaveValue("full");
    await expect(length.locator("option")).toHaveText(["Full Action"]);
    await expect(dialog.locator("[data-use-row]")).toHaveCount(1);
    expect(await strikeUses()).toBe(1);
    await dialog.getByRole("button", { name: "Roll" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(strikeUses).toBe(0);
    await table.page.evaluate(async () => {
      ui.sidebar.expand();
      await ui.sidebar.changeTab("chat", "primary");
    });
    const card = heroMessages().locator(".dos100-action-card").last();
    await expect(card.locator("summary strong")).toContainText("Power Strike");
    await expect(card.locator("[data-card-row]").first()).toHaveAttribute("data-outcome", /success|failure/);
  });

  await table.beat("try Power Strike again: a warning, and nothing spent", async () => {
    await pc.root.getByRole("button", { name: strike }).click();
    await expect(table.page.locator("#notifications")).toContainText(`${strike}: Power Strike: No uses remaining.`);
    expect(await strikeUses()).toBe(0);
  });

  const shieldIntegrity = async (): Promise<number | undefined> => {
    const shields = (await table.actor(hero)).system.energyShields as { primarySourceId: string | null; sources: Record<string, { integrity: number }> };
    return shields.primarySourceId ? shields.sources[shields.primarySourceId]?.integrity : undefined;
  };

  await table.beat("the Energy Shield takes the first hits: lower its Integrity on the Dashboard", async () => {
    const shields = pc.root.getByRole("group", { name: "Energy Shields" });
    await expect(shields).toContainText("/ 60");
    const integrity = shields.getByRole("spinbutton", { name: `${table.name("Shield Harness")} Integrity` });
    await expect(integrity).toHaveValue("60");
    await integrity.fill("0");
    await integrity.press("Tab");
    await expect.poll(shieldIntegrity).toBe(0);
  });

  await table.beat("take 8 damage by lowering Wounds", async () => {
    const wounds = pc.root.getByRole("group", { name: "Wounds" }).getByRole("spinbutton", { name: "Current Wounds" });
    await wounds.fill("12");
    await wounds.blur();
    await expect.poll(async () => (await table.actor(hero)).system.wounds).toMatchObject({ value: 12 });
  });

  await table.beat("get stunned from the Effects tab", async () => {
    const effects = await pc.tab("effects");
    await effects.locator('button[data-action="toggleStatus"][data-status-id="stunned"]').click();
    await expect.poll(async () => (await table.actor(hero)).statuses).toContain("stunned");
  });

  await table.pending("see the stun penalize tests", "statuses carry no Changes and no Changes engine exists");

  await table.beat("gain a temporary Effect and switch it on", async () => {
    const effects = await pc.tab("effects");
    await effects.getByRole("button", { name: "Add Temporary Effect" }).click();
    const toggle = effects.getByRole("checkbox", { name: "Toggle Active: New Effect" });
    await expect(toggle).toHaveCount(1);
    const wasActive = await toggle.isChecked();
    await toggle.click();
    await expect.poll(async () => (await table.actor(hero)).items.find((i) => i.name === "New Effect")?.system.active).toBe(!wasActive);
  });

  await table.beat("the GM runs the encounter to its end, and Power Strike comes back", async () => {
    // The GM's encounter goes through the API: adding a combatant in the
    // Combat Tracker needs a token on the canvas, which the harness disables.
    await table.page.evaluate(
      async ({ hero, systemId, lane }) => {
        const actor = game.actors.getName(hero)!;
        const combat = await Combat.create({ flags: { [systemId]: { simLane: lane } } });
        await combat!.createEmbeddedDocuments("Combatant", [{ actorId: actor.id }]);
        await combat!.startCombat();
        await combat!.delete();
      },
      { hero, systemId: SYSTEM_ID, lane: table.lane },
    );
    await expect.poll(strikeUses).toBe(1);
  });

  await table.pending("let the shield recharge round by round", "no combat-round processing exists");

  await table.beat("refresh the Energy Shield from the Dashboard after the fight", async () => {
    await pc.tab("dashboard");
    await pc.root.getByRole("button", { name: "Refresh Energy Shields" }).click();
    await expect.poll(shieldIntegrity).toBe(60);
    await expect(pc.root.getByRole("group", { name: "Energy Shields" }).getByRole("spinbutton")).toHaveValue("60");
  });

  await table.beat("make a Hard Investigation test and read the result in chat", async () => {
    const skills = await pc.tab("skills");
    await skills.locator('[data-action="rollTest"][data-test-id="investigation"]').click();
    const dialog = table.page.locator(".dos100-test-dialog-window");
    // INT 40 + 20, then Hard (-20).
    await expect(dialog.locator("output[data-test-target]")).toHaveText("60");
    await dialog.getByLabel("Difficulty").selectOption({ label: "Hard (-20)" });
    await expect(dialog.locator("output[data-test-target]")).toHaveText("40");
    await dialog.getByRole("button", { name: "Roll Test" }).click();
    await expect(dialog).toHaveCount(0);
    await table.page.evaluate(async () => {
      ui.sidebar.expand();
      await ui.sidebar.changeTab("chat", "primary");
    });
    const card = heroMessages().locator(".dos100-test-card").last();
    await expect(card.locator("summary strong")).toHaveText("Investigation Test");
    await expect(card.getByRole("button", { name: "Target 40" })).toBeVisible();
    await expect(card.locator("[data-test-outcome]")).toHaveText(/Success|Failure/);
  });
  await table.pending("rest to recover Wounds and Fatigue", "the Rest button has no handler");

  await table.close(pc.root);
});
