// Areas in a live world (Phase 19.6): what only Foundry can show. Geometry,
// Scatter and the card's markup are unit and browser tier (area*.test.ts,
// chat-action-card.spec.ts). The final gate's Launcher on a metric Scene
// (1 m squares): the shooter at (10, 10) m aims 40 m east by hand (the
// canvas is off here); the Test misses by 1 DoF; Scatter 4 with 4 + 6
// moves the impact 10 m right, where Kestrel stays in Blast and Finch
// enters Kill. The landing is moved and restored, confirmed, and leaves
// one area and one card.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPlayerClient } from "./support/second-client.js";

const ACTION = "launchGrenade001";

// Each test activates its own Scene, and the viewed Scene is the world's:
// they run one after the other.
test.describe.configure({ mode: "serial" });

// Token centres in metres; a 1 × 1 token's corner is half a square off.
const TOKENS = { Vale: [48, 8], Rook: [52, 11], Kestrel: [54, 15], Finch: [51, 21] } as const;

async function setup(page: Page, lane: number) {
  const { actorId } = await resetFixtures(page, lane);
  return page.evaluate(async ({ actorId, action, tokens, systemId, lane }) => {
    // Only this lane's cards: another lane may be cleaning up its own.
    for (const m of game.messages.contents.filter((m) => ((m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`))) await m.delete();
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

test("a Launcher miss scatters 10 m right, is reviewed, moved and restored, and leaves one area and one card", async ({ foundryPage: page, fixtureLane }) => {
  const ids = await setup(page, fixtureLane);
  const dialog = page.locator(".dos100-action-use-window");
  try {
    // Kestrel and Finch are targeted (the canvas is off: the user's target
    // set is given directly), so the Test's target can change after aiming.
    await page.evaluate(({ sceneId }) => {
      const scene = game.scenes.get(sceneId)!;
      const pick = (name: string) => {
        const document = scene.tokens.getName(name)! as unknown as { actor: unknown };
        return { document, actor: document.actor };
      };
      const user = game.user as unknown as { targets: unknown };
      (window as unknown as { originalTargets?: unknown }).originalTargets = user.targets;
      user.targets = new Set([pick("Kestrel"), pick("Finch")]);
    }, { sceneId: ids.sceneId });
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
    const range = dialog.locator("input[name='distance'][data-row='0']");
    await expect(range).toHaveValue("40");
    // The range stays the aim's when the target changes, singly or in
    // bulk; a distance typed over it is a correction, kept until cleared.
    await dialog.locator("select[name='target'][data-row='0']").selectOption({ label: "Finch" });
    await expect(range).toHaveValue("40");
    await range.fill("35");
    await range.press("Tab");
    await dialog.locator("select[name='target'][data-row='0']").selectOption({ label: "Kestrel" });
    await expect(range).toHaveValue("35");
    await range.fill("");
    await range.press("Tab");
    await expect(range).toHaveValue("40");
    await dialog.locator("[data-assign]", { hasText: "Finch" }).click();
    await expect(range).toHaveValue("40");
    // Nonlethal, for this use only: on the card and in its snapshot.
    // Through the same Overrides editor as Ammunition, kept while the
    // Attack Count changes, and all of it removable at once.
    const overrides = page.locator(".override-editor-dialog");
    const nonlethal = async () => {
      await dialog.locator("[data-action='editAttackOverrides']").click();
      await overrides.locator("[data-action='editOverrideSpecialRules']").click();
      const rules = page.locator(".special-rules-dialog");
      await rules.locator("[data-rule-id-row='nonlethal'] select").selectOption({ label: "Override" });
      await rules.locator("[data-action='saveAndClose']").click();
      await expect(rules).toHaveCount(0);
      await overrides.locator("[data-action='saveOverrides']").click();
      await expect(overrides).toHaveCount(0);
    };
    await nonlethal();
    await expect(dialog.locator(".dos100-pills")).toContainText("Nonlethal");
    await dialog.locator("[data-action='clearUseOverrides']").click();
    await expect(dialog.locator(".dos100-pills")).toHaveCount(0);
    await nonlethal();
    await dialog.locator("select[name='length']").selectOption("custom");
    await dialog.locator("select[name='length']").selectOption("half");
    await expect(dialog.locator(".dos100-pills")).toContainText("Nonlethal");
    await expect(area.locator("[data-use-area-count]")).toHaveText("Projected Area · 3");
    await expect(area.locator("[data-use-area-recipients] tr")).toHaveText([/Rook\s*Kill ×2\s*2.2 m/, /Vale\s*Kill ×2\s*2.8 m/, /Kestrel\s*Blast\s*6.4 m/]);
    await expect(area).toContainText("Friendly token in the area.");

    // Miss by exactly 1 DoF; damage 6 + 8 + 10 = 24; Scatter face 4, 4 + 6.
    const tn = Number(await dialog.locator("[data-use-row='0'] [data-test-tooltip]").textContent());
    await fix(page, [[100, tn + 15], [10, 6], [10, 8], [10, 4], [10, 4], [10, 6]]);
    // The use's first save is refused, and later its Actor's reference: the
    // rolled use is held in the dialog (never fresh dice), saved again with
    // the same execution and dice on Confirm, and the reference is
    // reconciled apart. Their logged stops are provoked here on purpose.
    await page.evaluate((actorId) => {
      Hooks.once("preUpdateUser", () => false);
      const id = Hooks.on("preUpdateActor", (actor) => {
        if (actor.id !== actorId) return;
        Hooks.off("preUpdateActor", id);
        return false;
      });
      const holder = window as unknown as { originalError?: typeof console.error };
      holder.originalError = console.error;
      console.error = (...args: unknown[]) => {
        if (/^100DOS \| Couldn't (keep or reserve the use at keep|reference a kept use)/.test(String(args[0]))) return;
        holder.originalError!(...args);
      };
    }, ids.actorId);
    await dialog.locator("[data-use-roll]").click();

    // The review: rolled, waiting only on the landing; nothing is kept yet.
    const landing = dialog.locator("[data-use-landing='0']");
    await expect(landing).toContainText("Missed · Scatter 4 · Right · 4 + 6 = 10 m");
    await expect(dialog.locator("[data-use-notice]")).toContainText("couldn't be finished");
    const kept = () =>
      page.evaluate(({ actorId, systemId }) => {
        const all = (game.user!.getFlag(systemId, "pendingUses") ?? {}) as Record<string, { actorUuid: string } | null>;
        return Object.values(all).filter((r) => r?.actorUuid.endsWith(`Actor.${actorId}`)).length;
      }, { actorId: ids.actorId, systemId: SYSTEM_ID });
    expect(await kept()).toBe(0);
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
    // Finished from the one roll: nothing left kept, and one card with its dice.
    expect(await kept()).toBe(0);

    const result = await page.evaluate(({ actorId, sceneId, systemId }) => {
      const message = game.messages.contents.filter((m) => ((m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`));
      const scene = game.scenes.get(sceneId)!;
      return {
        cards: message.map((m) => {
          const flag = (m.flags[systemId] as { actionCard: { execution?: string; resolution: { use: unknown } } }).actionCard;
          return { content: m.content, rolls: m.rolls.length, execution: flag.execution, use: flag.resolution.use };
        }),
        regions: scene.regions.contents.map((r) => ({ color: String((r as unknown as { color: unknown }).color), shapes: r.shapes.map((s) => [s.type, s.radius]), area: r.flags[systemId]?.["area"] })),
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
    expect(card!.content).toContain("For this use · + Nonlethal");
    expect(card!.use).toEqual({ damageType: null, rules: [{ id: "nonlethal", change: "enable" }] });
    // Blast, then Kill over it in its own darker colour, both linked to the
    // same execution.
    const area1 = expect.objectContaining({ execution: card!.execution, test: 1, hit: 1, zone: "radii", actionId: ACTION });
    // The server may store the pair, created in one write, in either order.
    const bySize = [...result.regions].sort((a, b) => Number(b.shapes[0]![1]) - Number(a.shapes[0]![1]));
    expect(bySize).toEqual([{ color: "#d9822b", shapes: [["circle", 800]], area: area1 }, { color: "#b0611a", shapes: [["circle", 300]], area: area1 }]);
  } finally {
    await page.evaluate(async ({ sceneId }) => {
      const holder = window as unknown as { originalUniform?: () => number; originalError?: typeof console.error };
      if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
      if (holder.originalError) console.error = holder.originalError;
      // The user's own target set again.
      const kept = (window as unknown as { originalTargets?: unknown }).originalTargets;
      if (kept) (game.user as unknown as { targets: unknown }).targets = kept;
      await game.scenes.get(sceneId)?.delete();
    }, { sceneId: ids.sceneId });
  }
});

// The same miss, kept and recovered (19.6 review): closing the review keeps
// the rolled use and reopening resumes it; Kestrel walking out during the
// review leaves the area; a card that fails after its Region is finished
// later with no second area; and Finch, hidden, is only on the GMs'
// companion card.
test("a closed review resumes, reads the Scene live, finishes a failed card once, and keeps a hidden token off the public card", async ({ foundryPage: page, fixtureLane, browser }) => {
  const ids = await setup(page, fixtureLane);
  const player = await openPlayerClient(browser, fixtureLane);
  const dialog = page.locator(".dos100-action-use-window");
  const open = () =>
    page.evaluate(({ actorId, itemId, actionId }) => {
      const item = game.actors.get(actorId)!.items.get(itemId) as unknown as { useAction(id: string): Promise<void> };
      void item.useAction(actionId);
    }, { actorId: ids.actorId, itemId: ids.launcher, actionId: ACTION });
  const state = () =>
    page.evaluate(({ actorId, sceneId, systemId }) => {
      type Flag = { execution: string; withheld?: true; resolution: { version: number; recipients: { name: string }[]; areas: { regions: string[] }[] } };
      const messages = game.messages.contents.filter((m) => ((m.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard?.actorUuid ?? "").endsWith(`Actor.${actorId}`));
      // The record is the user's; the shared Actor holds only a reference.
      type Kept = { actorUuid: string; stage: string; steps: Record<string, unknown> } | null;
      const all = (game.user!.getFlag(systemId, "pendingUses") ?? {}) as Record<string, Kept>;
      // Only this lane's Actor: lanes may share the GM.
      const kept = Object.values(all).filter((r) => r?.actorUuid.endsWith(`Actor.${actorId}`));
      const refs = (game.actors.get(actorId)!.getFlag(systemId, "pendingUses") ?? {}) as Record<string, Record<string, unknown> | null>;
      return {
        cards: messages.map((m) => ({ content: m.content, rolls: m.rolls.length, whisper: m.whisper.length, flag: (m.flags[systemId] as { actionCard: Flag }).actionCard })),
        regions: game.scenes.get(sceneId)!.regions.contents.map((r) => r.id),
        kept: kept.map((r) => ({ stage: r!.stage, steps: Object.keys(r!.steps) })),
        refs: Object.values(refs).filter((r) => !!r).map((r) => ({ keys: Object.keys(r!).sort(), user: r!["user"] === game.user!.id, json: JSON.stringify(r) })),
      };
    }, { actorId: ids.actorId, sceneId: ids.sceneId, systemId: SYSTEM_ID });
  try {
    // Each launch costs one of the Action's charges: a spend to displace.
    await page.evaluate(async ({ sceneId, actorId, itemId, action }) => {
      const finch = game.scenes.get(sceneId)!.tokens.getName("Finch")!;
      await finch.update({ hidden: true });
      await game.actors.get(actorId)!.items.get(itemId)!.update({ [`system.actions.items.${action}.uses.actionCost.value`]: 1 });
    }, { sceneId: ids.sceneId, actorId: ids.actorId, itemId: ids.launcher, action: ACTION });
    await open();
    // The next use starts from the authored rules: the last one's Nonlethal
    // was for that use only.
    await expect(dialog.locator("[data-action='editAttackOverrides']")).toHaveCount(1);
    await expect(dialog.locator(".dos100-pills")).toHaveCount(0);
    const area = dialog.locator("[data-use-area]");
    await area.locator("input[name='aimRange']").fill("40");
    await area.locator("input[name='aimRange']").press("Tab");
    await expect(dialog.locator("input[name='distance'][data-row='0']")).toHaveValue("40");
    const tn = Number(await dialog.locator("[data-use-row='0'] [data-test-tooltip]").textContent());
    await fix(page, [[100, tn + 15], [10, 6], [10, 8], [10, 4], [10, 4], [10, 6]]);
    await dialog.locator("[data-use-roll]").click();
    const landing = dialog.locator("[data-use-landing='0']");
    await expect(landing).toContainText("Missed · Scatter 4 · Right · 4 + 6 = 10 m");

    // Closing keeps the rolled use: nothing posted, placed or confirmed.
    await dialog.locator("form").press("Escape");
    await expect(dialog).toHaveCount(0);
    let now = await state();
    // Only the spend is reserved; nothing is posted, placed or delivered.
    expect(now).toMatchObject({ cards: [], regions: [], kept: [{ stage: "review", steps: ["item", "magazine"] }] });
    // The Actor's reference carries no dice and no recipients.
    expect(now.refs).toHaveLength(1);
    expect(now.refs[0]).toMatchObject({ keys: ["actionId", "id", "itemId", "user", "version"], user: true });
    expect(now.refs[0]!.json).not.toMatch(/Finch|rolls|Kestrel/);

    // A second owner of the Actor neither resumes the GM's use nor sees
    // its dice or recipients: their Action opens fresh.
    await page.evaluate(async ({ actorId, userId }) => { await game.actors.get(actorId)!.update({ ownership: { [userId]: 3 } }); }, { actorId: ids.actorId, userId: player.userId });
    await player.reload();
    const theirs = await player.page.evaluate(({ actorId, itemId, actionId, systemId }) => {
      const item = game.actors.get(actorId)!.items.get(itemId) as unknown as { useAction(id: string): Promise<void> };
      void item.useAction(actionId);
      return { own: game.user!.getFlag(systemId, "pendingUses") ?? null, ref: JSON.stringify(game.actors.get(actorId)!.getFlag(systemId, "pendingUses")) };
    }, { actorId: ids.actorId, itemId: ids.launcher, actionId: ACTION, systemId: SYSTEM_ID });
    // No record at all: a lane's earlier use, finished, leaves an empty flag.
    expect(theirs.own ?? {}).toEqual({});
    expect(theirs.ref).not.toMatch(/Finch|rolls/);
    const playerDialog = player.page.locator(".dos100-action-use-window");
    await expect(playerDialog.locator("input[name='aimRange']")).toHaveCount(1);
    await expect(playerDialog).not.toContainText("Missed · Scatter");
    await playerDialog.locator("form").press("Escape");
    await expect(playerDialog).toHaveCount(0);

    // Reopening resumes the same landing (no fresh dice), and a token that
    // leaves the area meanwhile is no longer caught.
    await open();
    await expect(landing).toContainText("Missed · Scatter 4 · Right · 4 + 6 = 10 m");
    await expect(landing.locator("[data-use-landing-recipients] tr")).toHaveText([/Finch\s*Kill ×2/, /Kestrel\s*Blast/]);
    await page.evaluate(async ({ sceneId }) => {
      await game.scenes.get(sceneId)!.tokens.getName("Kestrel")!.update({ x: 6950, y: 3450 });
    }, { sceneId: ids.sceneId });
    await expect(landing.locator("[data-use-landing-recipients] tr")).toHaveText([/Finch\s*Kill ×2/]);

    // The card fails after its Region is placed: the use stays, unfinished.
    // Its logged stop is provoked here on purpose: kept out of the
    // diagnostics, and only that one.
    await page.evaluate(() => {
      Hooks.once("preCreateChatMessage", () => false);
      const holder = window as unknown as { originalError?: typeof console.error };
      holder.originalError = console.error;
      console.error = (...args: unknown[]) => {
        if (String(args[0]).startsWith("100DOS | Action use stopped at card")) return;
        holder.originalError!(...args);
      };
    });
    await dialog.locator("[data-use-roll]").click();
    await expect(dialog).toContainText("Unfinished Use");
    now = await state();
    expect(now.cards).toEqual([]);
    expect(now.regions).toHaveLength(2);
    expect(now.kept).toEqual([{ stage: "commit", steps: ["item", "magazine", "freeze", "deliveries", "regions"] }]);

    // Another client's use read the same charges and wrote after this one:
    // its name takes this use's revision. Finish rechecks before the card
    // and stops on the conflict, with nothing posted and nothing charged
    // twice; the frozen recipients and the Region stay.
    const charges = () =>
      page.evaluate(({ actorId, itemId, action }) => {
        const system = game.actors.get(actorId)!.items.get(itemId)!.system as unknown as { actions: { items: Record<string, { uses: { value: number } }> } };
        return system.actions.items[action]!.uses.value;
      }, { actorId: ids.actorId, itemId: ids.launcher, action: ACTION });
    expect(await charges()).toBe(2);
    await page.evaluate(async ({ actorId, itemId, systemId }) => {
      const item = game.actors.get(actorId)!.items.get(itemId)!;
      const ledger = item.getFlag(systemId, "spend") as { rev: number; recent: { rev: number; execution: string }[] };
      await item.update({ [`flags.${systemId}.spend`]: { rev: ledger.rev, recent: ledger.recent.map((e) => (e.rev === ledger.rev ? { ...e, execution: "another-use" } : e)) } });
    }, { actorId: ids.actorId, itemId: ids.launcher, systemId: SYSTEM_ID });
    await dialog.locator("[data-use-roll]").click();
    await expect(dialog.locator("[data-spend-by-hand]")).toBeVisible();
    now = await state();
    expect(now.cards).toEqual([]);
    expect(now.regions).toHaveLength(2);
    expect(now.kept).toEqual([{ stage: "commit", steps: ["item", "magazine", "freeze", "deliveries", "regions"] }]);
    expect(await charges()).toBe(2);

    // This time the card is posted, but the checkpoint after it isn't kept.
    // Only this Actor's card arms the refusal: other lanes post cards too.
    await page.evaluate(({ actorId, systemId }) => {
      const id = Hooks.on("createChatMessage", (message) => {
        const flag = (message.flags[systemId] as { actionCard?: { actorUuid: string } } | undefined)?.actionCard;
        if (!flag?.actorUuid.endsWith(`Actor.${actorId}`)) return;
        Hooks.off("createChatMessage", id);
        Hooks.once("preUpdateUser", () => false);
      });
    }, { actorId: ids.actorId, systemId: SYSTEM_ID });
    // The rounds were adjusted by hand: the use goes on, charging nothing.
    await dialog.locator("[data-spend-by-hand]").click();
    await expect.poll(async () => (await state()).cards.length).toBe(1);
    await expect(dialog).toContainText("Unfinished Use");
    await page.evaluate(() => {
      const holder = window as unknown as { originalError?: typeof console.error };
      if (holder.originalError) console.error = holder.originalError;
    });
    expect((await state()).kept).toEqual([{ stage: "commit", steps: ["item", "magazine", "freeze", "deliveries", "regions"] }]);
    expect(await charges()).toBe(2);

    // Reopened from what was kept, Finish finds that card: no second one,
    // and no second area; the GMs' companion is posted once.
    await dialog.locator("form").press("Escape");
    await expect(dialog).toHaveCount(0);
    await open();
    await expect(dialog).toContainText("Unfinished Use");
    await dialog.locator("[data-use-roll]").click();
    await expect(dialog).toHaveCount(0);
    now = await state();
    expect(now.regions).toHaveLength(2);
    expect([now.kept, now.refs]).toEqual([[], []]);
    expect(now.cards).toHaveLength(2);
    const pub = now.cards.find((c) => !c.flag.withheld)!;
    const gm = now.cards.find((c) => c.flag.withheld)!;
    expect(pub.rolls).toBe(4);
    expect(pub.whisper).toBe(0);
    expect(pub.content).not.toContain("Finch");
    expect(pub.content).not.toContain("Kestrel");
    expect(pub.flag.resolution.version).toBe(2);
    expect(JSON.stringify(pub.flag.resolution)).not.toContain("Finch");
    expect(pub.flag.resolution.areas[0]!.regions).toEqual(now.regions);
    expect(gm.whisper).toBeGreaterThan(0);
    expect(gm.content).toContain("Finch");
    expect(gm.flag.execution).toBe(pub.flag.execution);
    expect(gm.flag.resolution.recipients.map((r) => r.name)).toContain("Finch");
  } finally {
    await page.evaluate(async ({ sceneId, actorId, systemId }) => {
      const holder = window as unknown as { originalUniform?: () => number; originalError?: typeof console.error };
      if (holder.originalUniform) CONFIG.Dice.randomUniform = holder.originalUniform;
      if (holder.originalError) console.error = holder.originalError;
      await game.actors.get(actorId)?.unsetFlag(systemId, "pendingUses");
      const all = (game.user?.getFlag(systemId, "pendingUses") ?? {}) as Record<string, { actorUuid: string } | null>;
      for (const [id, r] of Object.entries(all)) if (r?.actorUuid.endsWith(`Actor.${actorId}`)) await game.user?.unsetFlag(systemId, `pendingUses.${id}`);
      await game.scenes.get(sceneId)?.delete();
    }, { sceneId: ids.sceneId, actorId: ids.actorId, systemId: SYSTEM_ID });
    await player.close();
  }
});
