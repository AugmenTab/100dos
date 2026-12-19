// Posting an Item's description to chat from the PC sheet (Phase 19.1):
// what only Foundry can show. The card's markup and styling are browser
// tier (chat-item-card.spec.ts), as is each sheet surface's control
// (pc-sheet-*.spec.ts), and the description pipeline is unit tested. Two
// tests share their setup: one Actor carrying every kind of source.
import { type Page } from "@playwright/test";
import { SYSTEM_ID } from "./support/constants.js";
import { expect, test } from "./support/diagnostics.js";
import { e2ePlayerUserLabel } from "./support/e2e-users.js";
import { resetFixtures } from "./support/fixtures.js";
import { openPcSheet, rerenderPcSheet } from "./support/pc-sheet.js";
import { collectPageErrors, openPlayerClient } from "./support/second-client.js";

type Card = { id: string; content: string; speaker: { actor?: string | null; token?: string | null; alias?: string }; whisper: string[]; blind: boolean; rolls: number; flag: { name: string; type: string; img: string; source: Record<string, unknown> } };

// Every card posted by this lane's Actor or one of its Tokens' synthetic
// Actors (which share its id), oldest first.
async function cards(page: Page, actorId: string): Promise<Card[]> {
  return page.evaluate(
    ({ actorId, systemId }) =>
      game.messages.contents
        .filter((m) => {
          const owner = (m.flags[systemId] as { itemCard?: { actorUuid: string } } | undefined)?.itemCard?.actorUuid;
          return owner !== undefined && owner.endsWith(`Actor.${actorId}`);
        })
        .map((m) => ({ id: m.id, content: m.content, speaker: m.speaker, whisper: m.whisper, blind: m.blind, rolls: m.rolls.length, flag: (m.flags[systemId] as { itemCard: Card["flag"] }).itemCard })),
    { actorId, systemId: SYSTEM_ID },
  );
}

// Removes this lane's cards, and any left by an Actor that no longer
// exists (an earlier run's).
async function deleteCards(page: Page, actorId: string): Promise<void> {
  await page.evaluate(
    async ({ actorId, systemId }) => {
      const stale = game.messages.contents.filter((m) => {
        const owner = (m.flags[systemId] as { itemCard?: { actorUuid: string } } | undefined)?.itemCard?.actorUuid;
        return owner !== undefined && (owner.endsWith(`Actor.${actorId}`) || !fromUuidSync(owner));
      });
      for (const message of stale) await message.delete();
    },
    { actorId, systemId: SYSTEM_ID },
  );
}

// What posting must never touch: the Actor and its Items, as stored.
async function stored(page: Page, actorId: string): Promise<string> {
  return page.evaluate((actorId) => {
    const { _stats, ...actor } = game.actors.get(actorId)!.toObject() as Record<string, unknown>;
    const items = (actor["items"] as Record<string, unknown>[]).map(({ _stats, ...item }) => item);
    return JSON.stringify({ ...actor, items });
  }, actorId);
}

async function setMessageMode(page: Page, mode: string): Promise<void> {
  await page.evaluate((mode) => game.settings.set("core", "messageMode", mode), mode);
}

function tab(sheet: ReturnType<Page["locator"]>, id: string) {
  return sheet.locator(`[role="tab"][data-group="primary"][data-tab="${id}"]`);
}

// One of each source: described, linked, empty, secret, inactive,
// unequipped, stored, granted, Skill, Education and a hand-made record.
async function setup(page: Page, lane: number) {
  const { actorId } = await resetFixtures(page, lane);
  await deleteCards(page, actorId);
  const ids = await page.evaluate(async (actorId) => {
    const actor = game.actors.get(actorId)!;
    const [fastFoot] = await actor.createEmbeddedDocuments("Item", [
      { name: "Fast Foot", type: "ability", system: { active: true, description: "<p>The character gains <strong>+1 Agility</strong> for movement.</p><ul><li>Sprinting</li></ul>" } },
    ]);
    const [pack] = await actor.createEmbeddedDocuments("Item", [{ name: "Pack", type: "container", system: { carried: true } }]);
    await actor.createEmbeddedDocuments("Item", [
      { name: "Robust", type: "trait", system: { description: "<p>+18 Wounds</p>" } },
      {
        name: "Broken",
        type: "trait",
        system: {
          description: `<p>Begins with the @UUID[${fastFoot!.uuid}]{Fast Foot} Ability and the @UUID[Item.missing0000000000]{Emotionally Broken} Ability. Roll [[/r 1d10]] or &#091;&#091;1d10&#093;&#093;.</p><section title="a > b" class="secret" id="secret-a"><p>GM eyes only.</p></section>`,
        },
      },
      { name: "Spartan-II", type: "soldierType", system: { active: true, description: "" } },
      { name: "Human", type: "race", system: { active: true, description: "<p>An ordinary human.</p>" } },
      { name: "Veteran", type: "template", system: { active: false, description: "<p>Years of service.</p>" } },
      { name: "Whispers", type: "trait", system: { description: '<section data-class="note" class="secret" id="secret-b"><p>Only the GM knows.</p></section>' } },
      { name: "Blank", type: "trait", system: { description: "<p><br></p><p>&nbsp;</p><p>&ZeroWidthSpace;</p>" } },
      { name: "Carbine", type: "weapon", system: { carried: true, equipped: false, description: "<p>A short rifle.</p>" } },
      { name: "Rope", type: "gear", system: { containerId: pack!.id, description: "<p>Fifteen metres.</p>" } },
      { name: "Plating", type: "armor", system: { carried: true, description: "<p>Layered plates.</p>" } },
      { name: "Venom", type: "effect", system: { active: false, description: "<p>Burns.</p>" } },
      { name: "Gland", type: "ability", system: { active: true, grants: [{ kind: "child", type: "trait", name: "Thick Hide", system: { description: "<p>Granted toughness.</p>" } }] } },
    ]);
    await actor.update({
      "system.skills.pilotGround": { name: "Pilot (Ground)", difficulty: "advanced", type: ["fieldcraft"], training: "plus10", characteristic: "int", characteristics: ["agi", "int"], pinned: false, description: "<p>Operating ground vehicles.</p>" },
      "system.skills.scrounge": { name: "Scrounge", difficulty: "basic", type: ["fieldcraft"], training: "none", characteristic: "per", characteristics: ["per"], pinned: false, description: "<p>A record made by hand.</p>" },
      "system.educations.engineering": { name: "Engineering", difficulty: "advanced", training: "plus10", selected: "int", characteristics: ["int"], skills: [], cost: { plus5: 50, plus10: 75 }, pinned: false, description: "<p>Building structures.</p>" },
    });
    const id = (name: string) => actor.items.getName(name)!.id;
    return { fastFoot: fastFoot!.id, fastFootUuid: fastFoot!.uuid, broken: id("Broken"), robust: id("Robust"), spartan: id("Spartan-II"), human: id("Human"), veteran: id("Veteran"), whispers: id("Whispers"), blank: id("Blank"), carbine: id("Carbine"), rope: id("Rope"), pack: pack!.id, plating: id("Plating"), venom: id("Venom"), hide: id("Thick Hide") };
  }, actorId);
  // The chat log in view, for the card's own interactions.
  await page.evaluate(async () => {
    ui.sidebar.expand();
    await ui.sidebar.changeTab("chat", "primary");
  });
  return { actorId, ids };
}

test("Item images and record books post one snapshot card each, from every surface and state, changing nothing", async ({ foundryPage: page, fixtureLane }) => {
  const { actorId, ids } = await setup(page, fixtureLane);
  await setMessageMode(page, "public");
  try {
    const before = await stored(page, actorId);
    const sheetId = await openPcSheet(page, actorId);
    const sheet = page.locator(`#${sheetId}`);
    const post = (id: string) => sheet.locator(`.tab.active[data-group="primary"] .item-image-button[data-item-id="${id}"]`);
    const expectCards = async (count: number) => expect.poll(async () => (await cards(page, actorId)).length).toBe(count);

    // Dashboard: the selected Race and Soldier Type resolve independently;
    // the empty Soldier Type warns and posts nothing.
    await post(ids.human).click();
    await expectCards(1);
    await post(ids.spartan).click();
    await expect(page.locator("#notifications")).toContainText("Spartan-II has no description to post.");
    await expectCards(1);

    // Features: described, linked, secret-only, blank-markup, inactive, granted.
    await tab(sheet, "features").click();
    await post(ids.fastFoot).click();
    await expectCards(2);
    await post(ids.broken).click();
    await expectCards(3);
    // Secret-only (behind a data-class attribute) and blank (a named
    // zero-width reference) each warn, and nothing at all is created.
    // Every creation this Actor's sheet attempts, posted or not.
    const hookId = await page.evaluate((actorId) => {
      (window as unknown as { cardAttempts: number }).cardAttempts = 0;
      return Hooks.on("preCreateChatMessage", (message) => {
        if (message.speaker.actor === actorId) (window as unknown as { cardAttempts: number }).cardAttempts += 1;
      });
    }, actorId);
    for (const [id, name] of [[ids.whispers, "Whispers"], [ids.blank, "Blank"]] as const) {
      await post(id).click();
      await expect(page.locator("#notifications")).toContainText(`${name} has no description to post.`);
    }
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { cardAttempts: number }).cardAttempts)).toBe(0);
    await page.evaluate((hookId) => Hooks.off("preCreateChatMessage", hookId), hookId);
    await expectCards(3);
    await post(ids.veteran).click();
    await post(ids.hide).click();
    await expectCards(5);

    // Inventory: an unequipped Weapon, Armor, and Rope stored in the Pack.
    await tab(sheet, "inventory").click();
    await sheet.locator(`.tab.active[data-group="primary"] [data-item-row="${ids.pack}"] [data-action="toggleContainerExpanded"]`).click();
    for (const id of [ids.carbine, ids.plating, ids.rope]) await post(id).click();
    await expectCards(8);

    // Combat: the unequipped Weapon's image posts without equipping it.
    await tab(sheet, "combat").click();
    await sheet.locator('[data-action="toggleCombatExpanded"][data-expand-key="unequipped"]').click();
    await post(ids.carbine).click();
    await expectCards(9);
    await expect(sheet.locator(`[data-unequipped-weapon="${ids.carbine}"]`)).toHaveCount(1);

    // Effects: an inactive Effect.
    await tab(sheet, "effects").click();
    await post(ids.venom).click();
    await expectCards(10);

    // Skills and Educations, from the Actor's own records.
    await tab(sheet, "skills").click();
    await sheet.getByRole("button", { name: "Post Pilot (Ground) to Chat" }).click();
    await sheet.getByRole("button", { name: "Post Scrounge to Chat" }).click();
    await sheet.getByRole("button", { name: "Post Engineering to Chat" }).click();
    await expectCards(13);

    // The keyboard posts exactly once; so does a click after rerenders
    // (the handler is delegated, never bound twice).
    await sheet.getByRole("button", { name: "Post Engineering to Chat" }).focus();
    await page.keyboard.press("Enter");
    await expectCards(14);
    await rerenderPcSheet(page, actorId);
    await rerenderPcSheet(page, actorId);
    await tab(sheet, "features").click();
    await post(ids.robust).click();
    await expectCards(15);
    await page.waitForTimeout(300);
    await expectCards(15);
    // An image control by keyboard: Enter, then Space, each exactly once.
    await post(ids.robust).focus();
    await page.keyboard.press("Enter");
    await expectCards(16);
    await page.keyboard.press("Space");
    await expectCards(17);
    await page.waitForTimeout(300);
    await expectCards(17);

    // A drag that starts on the image is the row's own drag: Foundry's
    // DragDrop starts it with that Item as the payload, and nothing posts.
    // It's released over empty space, so nothing is dropped or sorted.
    await page.evaluate((sheetId) => foundry.applications.instances.get(sheetId)!.setPosition({ left: 420, top: 40 }), sheetId);
    await tab(sheet, "inventory").click();
    await page.evaluate(() => {
      const payloads: string[] = [];
      (window as unknown as { dragPayloads: string[] }).dragPayloads = payloads;
      // Captured before the sheet's own handler runs (which may stop the
      // event), recording what that handler writes as the drag's data.
      window.addEventListener(
        "dragstart",
        (event) => {
          const transfer = event.dataTransfer;
          if (!transfer) return;
          const setData = transfer.setData.bind(transfer);
          transfer.setData = (format: string, data: string) => {
            if (format === "text/plain") payloads.push(data);
            setData(format, data);
          };
        },
        { capture: true, once: true },
      );
    });
    const box = (await post(ids.plating).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 40, box.y + 40, { steps: 6 });
    await page.mouse.move(200, 600, { steps: 6 });
    await page.mouse.up();
    const payloads = await page.evaluate(() => (window as unknown as { dragPayloads: string[] }).dragPayloads);
    expect(payloads).toHaveLength(1);
    expect(JSON.parse(payloads[0]!)).toMatchObject({ type: "Item", uuid: `Actor.${actorId}.Item.${ids.plating}` });
    await page.waitForTimeout(300);
    await expectCards(17);

    const posted = await cards(page, actorId);
    expect(posted.map((c) => c.flag.name)).toEqual(["Human", "Fast Foot", "Broken", "Veteran", "Thick Hide", "Carbine", "Plating", "Rope", "Carbine", "Venom", "Pilot (Ground)", "Scrounge", "Engineering", "Engineering", "Robust", "Robust", "Robust"]);
    expect(posted.map((c) => c.flag.type).slice(0, 3)).toEqual(["Race", "Ability", "Trait"]);
    // The sheet's own Actor speaks; nothing posted is whispered.
    for (const card of posted) {
      expect(card.speaker.actor).toBe(actorId);
      expect(card.whisper).toEqual([]);
    }
    expect(posted[11]!.flag.source).toEqual({ kind: "skill", identifier: "scrounge" });
    expect(posted[11]!.flag.img).toBe("icons/svg/book.svg");
    expect(posted[1]!.flag.source).toMatchObject({ kind: "item", itemId: ids.fastFoot, type: "ability" });

    // Content: formatting kept, the secret gone (behind a `>` in its
    // title), links kept unresolved (each viewer resolves them), and both
    // rolls (literal and as character references) inert: no `[[` in the
    // stored string, and nothing was rolled at creation.
    const broken = posted[2]!.content;
    expect(posted[1]!.content).toContain("<strong>+1 Agility</strong>");
    expect(posted[1]!.content).toContain("<li>Sprinting</li>");
    expect(broken).not.toContain("GM eyes only");
    expect(broken).not.toContain("secret");
    expect(broken).toContain(`@UUID[${ids.fastFootUuid}]{Fast Foot}`);
    expect(broken).not.toContain("[[");
    expect(broken.match(/\[\u200b\[(\/r )?1d10]]/g)).toHaveLength(2);
    expect(posted.every((c) => c.rolls === 0)).toBe(true);

    // Nothing about the Actor or its Items changed; nothing was equipped.
    expect(await stored(page, actorId)).toBe(before);

    // In the log: one link resolves, the missing one renders broken, a
    // link click opens its Item without collapsing the card, the header
    // collapses and expands it, and nothing was rolled. The sheet would
    // cover the log.
    await page.evaluate((sheetId) => foundry.applications.instances.get(sheetId)?.close(), sheetId);
    const card = page.locator(`#chat [data-message-id="${posted[2]!.id}"] details.dos100-chat-card`);
    await card.scrollIntoViewIfNeeded();
    await expect(card).toHaveAttribute("open", "");
    await expect(card.locator("a.content-link", { hasText: "Fast Foot" })).toHaveAttribute("data-uuid", ids.fastFootUuid);
    await expect(card.locator("a.content-link.broken")).toContainText("Emotionally Broken");
    await expect(card.locator(".inline-roll")).toHaveCount(0);
    await expect(card).toContainText("1d10]] or");
    await card.locator("a.content-link", { hasText: "Fast Foot" }).click();
    await expect(page.locator(".application.sheet", { hasText: "Fast Foot" }).first()).toBeVisible();
    await expect(card).toHaveAttribute("open", "");
    await page.evaluate((uuid) => fromUuidSync(uuid)?.sheet.close(), ids.fastFootUuid);
    await card.locator("summary").click();
    await expect(card).not.toHaveAttribute("open", "");
    await card.locator("summary").click();
    await expect(card).toHaveAttribute("open", "");

    // A snapshot: editing then deleting the source changes no card, and a
    // fresh render of the log shows the same text, the link now broken.
    await page.evaluate(
      async ({ actorId, ids }) => {
        const actor = game.actors.get(actorId)!;
        await actor.items.get(ids.broken)!.update({ name: "Mended", "system.description": "<p>Rewritten.</p>" });
        await actor.items.get(ids.fastFoot)!.delete();
      },
      { actorId, ids },
    );
    const after = await cards(page, actorId);
    expect(after.map((c) => c.content)).toEqual(posted.map((c) => c.content));
    await page.evaluate((id) => ui.chat.updateMessage(game.messages.get(id)!), posted[2]!.id);
    const rerendered = page.locator(`#chat [data-message-id="${posted[2]!.id}"] details.dos100-chat-card`);
    await expect(rerendered.locator("summary strong")).toHaveText("Broken");
    await expect(rerendered).toContainText("Begins with the");
    await expect(rerendered.locator("a.content-link.broken")).toHaveCount(2);
    await expect(rerendered.locator(".inline-roll")).toHaveCount(0);
    expect((await cards(page, actorId))[2]!.rolls).toBe(0);
  } finally {
    await deleteCards(page, actorId);
  }
});

test("cards respect the message mode, speak as the sheet's Token, and stay hidden from a Player the mode excludes", async ({ foundryPage: page, fixtureLane, browser }) => {
  const { actorId, ids } = await setup(page, fixtureLane);
  const sceneId = await page.evaluate(
    async ({ actorId, systemId, lane }) => {
      for (const scene of game.scenes.filter((s) => s.getFlag(systemId, "e2eLane") === lane)) await scene.delete();
      const scene = (await Scene.create({ name: "[E2E] Item Chat", flags: { [systemId]: { e2eLane: lane } } }))!;
      await scene.createEmbeddedDocuments("Token", [{ name: "PC", actorId, actorLink: false, x: 100, y: 100 }]);
      return scene.id;
    },
    { actorId, systemId: SYSTEM_ID, lane: fixtureLane },
  );
  try {
    const gmId = await page.evaluate(() => game.user!.id);
    const sheet = page.locator(`#${await openPcSheet(page, actorId)}`);
    const robust = sheet.locator(`.item-image-button[data-item-id="${ids.robust}"]`);
    await tab(sheet, "features").click();

    // Each mode as core applies it, never downgraded to public.
    for (const mode of ["gm", "blind", "self", "public"]) {
      await setMessageMode(page, mode);
      await robust.click();
      await expect.poll(async () => (await cards(page, actorId)).length).toBe(["gm", "blind", "self", "public"].indexOf(mode) + 1);
    }
    const [gm, blind, self, open] = await cards(page, actorId);
    expect(gm!.whisper).toContain(gmId);
    expect(gm!.blind).toBe(false);
    expect(blind!.blind).toBe(true);
    expect(blind!.whisper).toContain(gmId);
    expect(self!.whisper).toEqual([gmId]);
    expect(open!.whisper).toEqual([]);

    // The unlinked Token's own sheet speaks as that Token.
    const token = await page.evaluate(
      async ({ sceneId }) => {
        const token = game.scenes.get(sceneId)!.tokens.find((t) => t.name === "PC")!;
        await token.actor!.sheet.render(true);
        return { id: token.id, sheetId: token.actor!.sheet.id };
      },
      { sceneId },
    );
    const tokenSheet = page.locator(`#${token.sheetId}`);
    await tab(tokenSheet, "features").click();
    await tokenSheet.locator(`.item-image-button[data-item-id="${ids.robust}"]`).click();
    await expect.poll(async () => (await cards(page, actorId)).length).toBe(5);
    expect((await cards(page, actorId))[4]!.speaker).toMatchObject({ token: token.id, scene: sceneId, actor: actorId });
    await page.evaluate((sheetId) => foundry.applications.instances.get(sheetId)?.close(), token.sheetId);

    // A Player sees the public card and none of the restricted ones.
    const player = await openPlayerClient(browser, fixtureLane);
    try {
      const errors = collectPageErrors(player.page);
      const visible = await player.page.evaluate((ids) => ids.map((id) => game.messages.get(id)?.visible ?? false), [gm!.id, blind!.id, self!.id, open!.id]);
      expect(visible).toEqual([false, false, false, true]);
      expect(await player.page.evaluate(() => game.user!.name)).toBe(e2ePlayerUserLabel(fixtureLane));
      expect(errors).toEqual([]);
    } finally {
      await player.close();
    }
  } finally {
    await setMessageMode(page, "public");
    await deleteCards(page, actorId);
    await page.evaluate((sceneId) => game.scenes.get(sceneId)?.delete(), sceneId);
  }
});
