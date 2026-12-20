// Areas in a live world (Phase 19.6): what only Foundry can show. Geometry,
// Scatter and the card's markup are unit and browser tier (area*.test.ts,
// chat-action-card.spec.ts). The final gate's Launcher on a metric Scene
// (1 m squares): the shooter at (10, 10) m aims 40 m east by hand (the
// canvas is off here); the Test misses by 1 DoF; Scatter 4 with 4 + 6
// moves the impact 10 m right, where Kestrel stays in Blast and Finch
// enters Kill. The landing is moved and restored, confirmed, and leaves
// one Region and one card.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";

const ACTION = "launchGrenade001";

// Token centres in metres; a 1 × 1 token's corner is half a square off.
const TOKENS = { Vale: [48, 8], Rook: [52, 11], Kestrel: [54, 15], Finch: [51, 21] } as const;

async function setup(page: Page, lane: number) {
  const { actorId } = await resetFixtures(page, lane);
  return page.evaluate(async ({ actorId, action, tokens, systemId, lane }) => {
    for (const m of game.messages.contents.filter((m) => (m.flags[systemId] as { actionCard?: unknown } | undefined)?.actionCard)) await m.delete();
    for (const s of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await s.delete();
    const actor = game.actors.get(actorId)!;
    const lineup = Object.fromEntries(["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"].map((id) => [id, id === "wfr" ? 50 : 40]));
    await actor.createEmbeddedDocuments("Item", [
      {
        name: "Human",
        type: "race",
        system: {
          active: true,
          baseCharacteristics: lineup,
          baseSize: "normal",
          bodyLocations: {
            torso: { type: "torso", label: "Torso", placement: "none", order: 0 },
            left: { type: "arm", label: "Left Arm", placement: "left", order: 0 },
            right: { type: "arm", label: "Right Arm", placement: "right", order: 0 },
          },
        },
      },
      {
        name: "Launcher",
        type: "weapon",
        system: {
          carried: true,
          equipped: true,
          wielding: "twoHanded",
          actions: {
            items: {
              [action]: {
                id: action, name: "Launch", type: "rangedAttack", activation: { type: "half", cost: null },
                uses: { per: "day", value: 3, max: 3, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 0, formula: "", perAttack: false } },
                range: { type: "meters", value: "100" },
                attack: { held: "default", characteristic: "wfr", bonus: "", critical: { success: 1, failure: 100 }, firingModes: [{ id: "single", firing: { type: "semiAutomatic", rate: "1" }, charge: null }] },
                damage: { dice: { count: "2", die: "d10" }, base: "10", pierce: "4", types: ["piercing"], specialDamageBonus: "" },
                specialRules: { blast: { mode: "override", formula: "8" }, kill: { mode: "override", formula: "3" } },
              },
            },
          },
        },
      },
    ]);
    // Bystanders carry the lane's fixture flag, so the next reset removes them.
    const others: { id: string; name: keyof typeof tokens }[] = [];
    for (const name of Object.keys(tokens) as (keyof typeof tokens)[]) {
      const other = await Actor.create({ name, type: "pc", flags: { [systemId]: { e2eFixture: "bystander", e2eLane: lane } } });
      others.push({ id: other!.id, name });
    }
    const scene = (await Scene.create({ name: "[E2E] Range", width: 8000, height: 4000, padding: 0, grid: { type: 1, size: 100, distance: 1, units: "m" }, flags: { [systemId]: { e2eLane: lane } } }))!;
    const corner = ([x, y]: readonly number[]) => ({ x: x! * 100 - 50, y: y! * 100 - 50 });
    await scene.createEmbeddedDocuments("Token", [
      { name: actor.name, actorId: actor.id, ...corner([10, 10]), width: 1, height: 1, disposition: 1 },
      // Rook shares the shooter's disposition: a friendly in the area.
      ...others.map((other) => ({ name: other.name, actorId: other.id, ...corner(tokens[other.name]), width: 1, height: 1, disposition: other.name === "Rook" ? 1 : -1 })),
    ]);
    await scene.activate();
    await game.settings.set("core", "messageMode", "public");
    return { actorId, launcher: actor.items.getName("Launcher")!.id, sceneId: scene.id };
  }, { actorId, action: ACTION, tokens: TOKENS, systemId: SYSTEM_ID, lane });
}

// Native dice in order: [faces, value] for each die drawn.
const fix = (page: Page, dice: [number, number][]) =>
  page.evaluate((dice) => {
    const holder = window as unknown as { originalUniform?: () => number };
    holder.originalUniform ??= CONFIG.Dice.randomUniform;
    const queue = [...dice];
    CONFIG.Dice.randomUniform = () => {
      const next = queue.shift();
      return next === undefined ? holder.originalUniform!() : 1 - (next[1] - 0.5) / next[0];
    };
  }, dice);

test("a Launcher miss scatters 10 m right, is reviewed, moved and restored, and leaves one Region and one card", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setup(page, fixtureLane);
  const dialog = page.locator(".dos100-action-use-window");
  try {
    await page.evaluate(({ actorId, itemId, actionId }) => {
      const item = game.actors.get(actorId)!.items.get(itemId) as unknown as { useAction(id: string): Promise<void> };
      void item.useAction(actionId);
    }, { actorId: ids.actorId, itemId: ids.launcher, actionId: ACTION });
    const area = dialog.locator("[data-use-area]");
    await expect(area).toContainText("Blast 8 m · Kill 3 m");
    await expect(area).toContainText("The canvas is off");
    await expect(area.locator("[data-place]")).toHaveCount(0);

    // Aim by hand: 40 m east. The Test's range follows the aim, and the
    // projected area lists Vale and Rook in Kill and Kestrel in Blast,
    // warning that Rook is friendly.
    await area.locator("input[name='aimRange']").fill("40");
    await area.locator("input[name='aimRange']").press("Tab");
    await expect(dialog.locator("input[name='distance'][data-row='0']")).toHaveValue("40");
    await expect(area.locator("[data-use-area-count]")).toHaveText("Projected Area · 3");
    await expect(area.locator("[data-use-area-recipients] tr")).toHaveText([/Rook\s*Kill ×2\s*2.2 m/, /Vale\s*Kill ×2\s*2.8 m/, /Kestrel\s*Blast\s*6.4 m/]);
    await expect(area).toContainText("Friendly token in the area.");

    // Miss by exactly 1 DoF; damage 6 + 8 + 10 = 24; Scatter face 4, 4 + 6.
    const tn = Number(await dialog.locator("[data-use-row='0'] [data-test-tooltip]").textContent());
    await fix(page, [[100, tn + 15], [10, 6], [10, 8], [10, 4], [10, 4], [10, 6]]);
    await dialog.locator("[data-use-roll]").click();

    // The review: rolled and spent, waiting only on the landing.
    const landing = dialog.locator("[data-use-landing='0']");
    await expect(landing).toContainText("Missed · Scatter 4 · Right · 4 + 6 = 10 m");
    await expect(landing.locator("[data-use-landing-recipients] tr")).toHaveText([/Finch\s*Kill ×2 · 1.4 m · 48/, /Kestrel\s*Blast · 6.4 m · 24/]);
    // Move it 5 m back toward the aim by hand, then restore the roll.
    await landing.locator("input[name='moveMetres']").fill("5");
    await landing.locator("input[name='moveBearing']").fill("270");
    await landing.locator("[data-move]").click();
    await expect(landing).toContainText("Corrected by hand");
    await expect(landing.locator("[data-use-landing-recipients] tr")).toHaveText([/Kestrel\s*Blast · 4 m/, /Rook/, /Finch/, /Vale\s*Blast · 7.3 m/]);
    await landing.locator("[data-restore-landing]").click();
    await expect(landing).not.toContainText("Corrected by hand");
    await dialog.locator("[data-use-roll]").click();
    await expect(dialog).toHaveCount(0);

    const result = await page.evaluate(({ actorId, sceneId, systemId }) => {
      const message = game.messages.contents.filter((m) => ((m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`));
      const scene = game.scenes.get(sceneId)!;
      return {
        cards: message.map((m) => ({ content: m.content, rolls: m.rolls.length, execution: (m.flags[systemId] as { actionCard: { execution?: string } }).actionCard.execution })),
        regions: scene.regions.contents.map((r) => ({ shapes: r.shapes.map((s) => [s.type, s.radius]), area: r.flags[systemId]?.["area"] })),
      };
    }, { actorId: ids.actorId, sceneId: ids.sceneId, systemId: SYSTEM_ID });
    // One card: the Test, its damage, the direction and the distance.
    expect(result.cards).toHaveLength(1);
    const [card] = result.cards;
    expect(card!.rolls).toBe(4);
    expect(card!.content).toContain("Missed · Scatter 4 · Right · 4 + 6 = 10 m");
    expect(card!.content).toMatch(/Kestrel<\/strong><span>Blast · 6.4 m · 24/);
    expect(card!.content).toMatch(/Finch<\/strong><span>Kill ×2 · 1.4 m · 48/);
    expect(card!.content).not.toContain("Corrected by hand");
    // One Region, Blast and Kill together, linked to the same execution.
    expect(result.regions).toEqual([{ shapes: [["circle", 800], ["circle", 300]], area: expect.objectContaining({ execution: card!.execution, test: 1, hit: 1, zone: "radii", actionId: ACTION }) }]);
  } finally {
    await page.evaluate(async ({ sceneId }) => {
      const holder = window as unknown as { originalUniform?: () => number };
      if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
      await game.scenes.get(sceneId)?.delete();
    }, { sceneId: ids.sceneId });
  }
});
