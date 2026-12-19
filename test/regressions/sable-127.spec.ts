// Regression: build the reference character Sable-127 from nothing, through
// the sheet, and compare the result with the owner's export of the
// original (fixtures/sable-127/reference.json).
//
// Every authored value on the Actor is entered the way a player enters it:
// the Actor is created from the sidebar, Items are dragged onto the sheet,
// XP is recorded through the purchase prompts, and medical history is set
// with the Medical page's own controls. Foundry's document API is used only
// to stock the world with the standalone Items Sable is built from
// (fixtures/sable-127/world-items.json), to clean up, and to read state for
// the assertions. See docs/regression-sable-127.md.
import { readFileSync } from "node:fs";
import { type Locator, type Page } from "@playwright/test";
import { test as base, expect } from "../e2e/support/diagnostics.js";
import { ensureCleanJoin } from "../e2e/support/session.js";
import { waitForGameReady } from "../e2e/support/foundry-session.js";
import {
  ABILITIES,
  ACTOR_NAME,
  ADVANCES,
  ARMOR,
  BASICS,
  BODY_LOCATIONS,
  CREATION,
  CURRENT,
  EDUCATION_TARGETS,
  EDUCATION_TRAINING,
  EDUCATIONS,
  FACTION_TRAININGS,
  LANGUAGES,
  LUCK_UPGRADES,
  MEDICAL_CONTROLS,
  PINNED_EDUCATIONS,
  PINNED_SKILLS,
  RETARGET,
  SKILL_EDITS,
  SKILL_TRAINING,
  SKILLS,
  SOLDIER_TYPE,
  STARTING_XP,
  SUPPORT_POINTS,
  TEMPLATES,
  TRAITS,
  WEAPON_TRAININGS,
  WOUND_UPGRADES,
} from "./fixtures/sable-127/construction.js";
import { collectedState } from "./support/projection.js";
import {
  describeDifferences,
  differences,
  normalize,
  normalizeExport,
  semanticIds,
  userIds,
  type Json,
  type JsonObject,
} from "./support/semantic.js";

type WorldItem = {
  _id: string;
  name: string;
  type: string;
  system: JsonObject;
};

const FIXTURES = "test/regressions/fixtures/sable-127";
const reference = JSON.parse(
  readFileSync(`${FIXTURES}/reference.json`, "utf8"),
) as JsonObject;
const worldItems = JSON.parse(
  readFileSync(`${FIXTURES}/world-items.json`, "utf8"),
) as WorldItem[];
const expectedDerived = JSON.parse(
  readFileSync(`${FIXTURES}/expected-derived.json`, "utf8"),
) as {
  system: JsonObject;
  derivation: JsonObject;
  statuses: string[];
  collected: JsonObject;
};

const worldItem = (name: string): WorldItem => {
  const item = worldItems.find((i) => i.name === name);
  if (!item) throw new Error(`world-items.json has no "${name}".`);
  return item;
};

// The prepared fields preparation publishes onto actor.system
// (derivation/prepare-pc.ts), read by property: a TypeDataModel serializes
// to its source alone.
const PREPARED_FIELDS = [
  "xp",
  "finances",
  "conditionalNotes",
  "characteristics",
  "mythicCharacteristics",
  "language",
  "size",
  "initiative",
  "perceptiveRange",
  "luck",
  "wounds",
  "fatigue",
  "dr",
  "medical",
  "energyShields",
  "movement",
  "encumbrance",
  "skills",
  "education",
  "educations",
];

// The fixture world Items have fixed ids, so a leftover set (a run that was
// killed outright) is removed first. The Actor is this run's own, found by
// id; teardown runs whatever happened to the test.
const test = base.extend<{ sable: Sable }>({
  sable: async ({ foundryPage: page }, use) => {
    const sable = new Sable(page);
    await sable.removeWorldItems();
    try {
      await sable.stockWorld();
      await use(sable);
    } finally {
      await sable.removeActor();
      await sable.removeWorldItems();
    }
  },
});

/** The table Sable is built at: the GM's world, the sidebar, the sheet. */
class Sable {
  sheet!: Locator;
  // The Actor this run created, once the sidebar has made it.
  actorId: string | null = null;

  constructor(readonly page: Page) {}

  get id(): string {
    if (!this.actorId) throw new Error("Sable-127 hasn't been created yet.");
    return this.actorId;
  }

  get xpDialog(): Locator {
    return this.page.locator(".ability-acquisition-dialog");
  }

  // ── World setup and teardown (document API) ──────────────────────────

  async stockWorld(): Promise<void> {
    await this.page.evaluate(
      async (items) => {
        await Item.createDocuments(items, { keepId: true });
      },
      worldItems as unknown as object[],
    );
  }

  async removeWorldItems(): Promise<void> {
    await this.page.evaluate(
      async (ids) => {
        for (const item of game.items.filter((i) => ids.includes(i.id)))
          await item.delete();
      },
      worldItems.map((i) => i._id),
    );
  }

  async removeActor(): Promise<void> {
    if (!this.actorId) return;
    await this.page.evaluate(
      (id) => game.actors.get(id)?.delete(),
      this.actorId,
    );
    this.actorId = null;
  }

  // ── Gestures ──────────────────────────────────────────────────────────

  async openDirectory(directory: "actors" | "items"): Promise<Locator> {
    const tab = this.page.locator(
      `#sidebar [data-action="tab"][data-tab="${directory}"]`,
    );
    if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
    const panel = this.page.locator(`#${directory}`);
    await expect(panel).toBeVisible();
    return panel;
  }

  /** Sidebar "Create Actor": name and type, then Foundry opens the sheet. */
  async createActor(): Promise<void> {
    const before = await this.page.evaluate(
      (name) => game.actors.filter((a) => a.name === name).map((a) => a.id),
      ACTOR_NAME,
    );
    const panel = await this.openDirectory("actors");
    await panel.locator('[data-action="createEntry"]').click();
    const dialog = this.page.locator("dialog.application.dialog", {
      has: this.page.locator('select[name="type"]'),
    });
    await dialog.locator('input[name="name"]').fill(ACTOR_NAME);
    await dialog.locator('select[name="type"]').selectOption("pc");
    await dialog.locator('button[data-action="ok"]').click();
    await expect(dialog).toHaveCount(0);
    const created = await this.page.waitForFunction(
      ({ name, before }) =>
        game.actors
          .filter((a) => a.name === name && !before.includes(a.id))
          .map((a) => a.id)[0] ?? null,
      { name: ACTOR_NAME, before },
    );
    this.actorId = (await created.jsonValue()) as string;
    await this.attachSheet();
  }

  /** The rendered sheet, moved clear of the sidebar it is dragged onto from. */
  async attachSheet(): Promise<void> {
    const id = await this.page.waitForFunction((actorId) => {
      const sheet = game.actors.get(actorId)?.sheet;
      return sheet?.rendered ? sheet.id : null;
    }, this.id);
    const sheetId = (await id.jsonValue()) as string;
    await this.page.evaluate(
      (id) =>
        foundry.applications.instances
          .get(id)
          ?.setPosition({ left: 10, top: 10 }),
      sheetId,
    );
    this.sheet = this.page.locator(`#${sheetId}`);
  }

  async tab(id: string): Promise<Locator> {
    await this.sheet
      .locator(`[role="tab"][data-group="primary"][data-tab="${id}"]`)
      .click();
    const panel = this.sheet.locator(
      `.tab[data-group="primary"][data-tab="${id}"]`,
    );
    await expect(panel).toHaveClass(/active/);
    return panel;
  }

  async recordTab(id: string): Promise<Locator> {
    await this.tab("record");
    await this.sheet
      .locator(`[role="tab"][data-group="record"][data-tab="${id}"]`)
      .click();
    const panel = this.sheet.locator(
      `.tab[data-group="record"][data-tab="${id}"]`,
    );
    await expect(panel).toHaveClass(/active/);
    return panel;
  }

  /** Type into a field and leave it, which submits it. */
  async enter(field: Locator, value: string): Promise<void> {
    await field.fill(value);
    await field.blur();
  }

  /**
   * Drag a world Item's sidebar entry onto the sheet, as in the player
   * simulations (test/simulations/support/table.ts): Foundry's own
   * dragstart fills the payload and the sheet's own drop handler receives
   * it. Addressed by entry id: other specs may hold Items of the same name.
   */
  async drag(name: string, onTab: string): Promise<void> {
    await this.tab(onTab);
    await this.openDirectory("items");
    const id = worldItem(name)._id;
    const source = this.page.locator(
      `#items .directory-item[data-entry-id="${id}"]`,
    );
    const target = this.sheet.locator(".window-content");
    await expect(source).toHaveCount(1);
    const box = await target.boundingBox();
    if (!box) throw new Error("The sheet isn't on screen.");
    const dropped = await source.evaluate(
      (entry, { x, y }) => {
        const data = new DataTransfer();
        const at = {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer: data,
          clientX: x,
          clientY: y,
        };
        entry.dispatchEvent(
          new DragEvent("dragstart", { ...at, clientX: 0, clientY: 0 }),
        );
        const under = document.elementFromPoint(x, y);
        if (under) {
          under.dispatchEvent(new DragEvent("dragenter", at));
          under.dispatchEvent(new DragEvent("dragover", at));
          under.dispatchEvent(new DragEvent("drop", at));
        }
        entry.dispatchEvent(
          new DragEvent("dragend", { ...at, clientX: 0, clientY: 0 }),
        );
        return data.getData("text/plain");
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(dropped, `dragging "${name}" should carry it`).toContain(id);
  }

  /** Answer a purchase prompt (acquisition, training change, Education): Record or Skip. */
  async answerXp(
    choice: "record" | "skip",
    expectedText?: string,
  ): Promise<void> {
    await expect(this.xpDialog).toBeVisible();
    if (expectedText) await expect(this.xpDialog).toContainText(expectedText);
    const button =
      choice === "record"
        ? 'button[data-action="create"], button[data-action="record"]'
        : 'button[data-action="skip"]';
    await this.xpDialog.locator(button).click();
    await expect(this.xpDialog).toHaveCount(0);
  }

  /** Confirm a coordinated XP operation's prompt, optionally at another amount. */
  async confirmXp(
    fill: { name?: string; choice?: string; amount?: string } = {},
  ): Promise<void> {
    await expect(this.xpDialog).toBeVisible();
    if (fill.choice)
      await this.xpDialog
        .locator('select[name="choice"]')
        .selectOption(fill.choice);
    if (fill.name)
      await this.xpDialog.locator('input[name="name"]').fill(fill.name);
    if (fill.amount !== undefined)
      await this.xpDialog.locator('input[name="amount"]').fill(fill.amount);
    await this.xpDialog.locator('button[data-action="confirm"]').click();
    await expect(this.xpDialog).toHaveCount(0);
  }

  /** Open an owned Item's sheet from its Features row. */
  async ownedItemSheet(name: string): Promise<Locator> {
    const features = await this.tab("features");
    await features
      .getByRole("button", { name: `Edit ${name}`, exact: true })
      .click();
    const id = await this.page.waitForFunction(
      ({ actorId, item }) => {
        const sheet = game.actors.get(actorId)?.items.getName(item)?.sheet;
        return sheet?.rendered ? sheet.id : null;
      },
      { actorId: this.id, item: name },
    );
    return this.page.locator(`#${(await id.jsonValue()) as string}`);
  }

  async closeWindow(window: Locator): Promise<void> {
    await window.locator('.window-header [data-action="close"]').click();
    await expect(window).toHaveCount(0);
  }

  // ── Reading state (assertions only) ───────────────────────────────────

  /** The Actor's stored source, for polling a write. */
  async source(): Promise<JsonObject> {
    return this.page.evaluate(
      (id) => game.actors.get(id)!.toObject().system as JsonObject,
      this.id,
    );
  }

  /** What "Export Data" would write for the Actor, as an object. */
  async exported(): Promise<JsonObject> {
    return this.page.evaluate((id) => {
      const actor = game.actors.get(id) as unknown as {
        toCompendium(pack: null, options: object): object;
      };
      return JSON.parse(
        JSON.stringify(actor.toCompendium(null, { clearSource: false })),
      ) as JsonObject;
    }, this.id);
  }

  /** The latest preparation: published fields and every derivation stage. */
  async prepared(): Promise<{
    system: JsonObject;
    derivation: JsonObject;
    statuses: string[];
  }> {
    return this.page.evaluate(
      ({ id, fields }) => {
        const actor = game.actors.get(id)!;
        const plain = (value: unknown) =>
          JSON.parse(
            JSON.stringify(value ?? null, (_k, x) =>
              x instanceof Map
                ? Object.fromEntries(x)
                : x instanceof Set
                  ? [...x]
                  : x,
            ),
          ) as Json;
        const system = Object.fromEntries(
          fields.map((key) => [key, plain(actor.system[key])]),
        ) as JsonObject;
        const derivation = Object.fromEntries(
          Object.entries(actor.derivation ?? {}).map(([key, value]) => [
            key,
            plain(value),
          ]),
        ) as JsonObject;
        return { system, derivation, statuses: [...actor.statuses] };
      },
      { id: this.id, fields: PREPARED_FIELDS },
    );
  }

  /** Wait until every queued write (XP, ledger, Energy Shields) has landed. */
  async settle(ledgerLength: number): Promise<void> {
    await expect
      .poll(
        async () =>
          ((await this.source()).xp as { ledger: unknown[] }).ledger.length,
      )
      .toBe(ledgerLength);
    await this.page.evaluate(
      (id) => game.dos100.energyShields.settled(game.actors.get(id)!),
      this.id,
    );
  }
}

/** The checkpoints the plan names, read from the prepared Actor and shown on the sheet. */
async function assertCheckpoints(sable: Sable): Promise<void> {
  const { system, derivation, statuses } = await sable.prepared();
  const at = (path: string): Json =>
    path
      .split(".")
      .reduce<Json>((node, key) => (node as JsonObject)?.[key] ?? null, system);
  expect({
    str: at("characteristics.str.value"),
    tou: at("characteristics.tou.value"),
    mythicStr: at("mythicCharacteristics.str.value"),
    mythicTou: at("mythicCharacteristics.tou.value"),
    carry: at("encumbrance.thresholds.base.carry.value"),
    lift: at("encumbrance.thresholds.base.lift.value"),
    push: at("encumbrance.thresholds.base.push.value"),
    language: [at("language.value"), at("language.max")],
    naturalHealing: at("medical.statistics.naturalHealing.value"),
    assistedHealing: at("medical.statistics.assistedHealing.value"),
    fullRecovery: at("medical.statistics.fullFatigueRecovery.value"),
    shieldMax: at("energyShields.primary.maximum.value"),
    shield: [
      at("energyShields.primary.integrity"),
      at("energyShields.primary.remainingDelay"),
      at("energyShields.primary.rechargeRate.value"),
      at("energyShields.primary.rechargeDelay.value"),
    ],
    xp: [at("xp.earned"), at("xp.spent"), at("xp.available"), at("xp.tier")],
  }).toEqual({
    str: 90,
    tou: 61,
    mythicStr: 7,
    mythicTou: 5,
    carry: 211,
    lift: 633,
    push: 1055,
    language: [3, 3],
    naturalHealing: 2,
    assistedHealing: 6,
    fullRecovery: 8,
    shieldMax: 125,
    shield: [125, 0, 50, 2],
    xp: [20000, 21100, -1100, 6],
  });

  const exported = await sable.exported();
  const ledger = ((exported.system as JsonObject).xp as JsonObject)
    .ledger as JsonObject[];
  expect([
    ledger.length,
    ledger.filter((e) => e.type === "reward").length,
    ledger.filter((e) => e.type === "purchase").length,
  ]).toEqual([30, 1, 29]);
  const items = exported.items as JsonObject[];
  expect([
    items.length,
    items.filter(
      (i) =>
        ((i.flags as JsonObject)?.["100dos"] as JsonObject | undefined)
          ?.grantedBy,
    ).length,
  ]).toEqual([27, 5]);
  expect((exported.effects as JsonObject[]).map((e) => e._id).sort()).toEqual([
    "dos100CtlBleedOt",
    "dos100CtlUncnscs",
  ]);

  // The whole Actor, against the reference export.
  const found = differences(
    normalizeExport(reference),
    normalizeExport(exported),
  );
  expect(found, describeDifferences(found)).toEqual([]);

  // Every prepared value, against the reviewed expected-derived fixture.
  // The collection and containment stages are compared as their
  // projection (support/projection.ts): effective activation, grants as
  // collected, collected Changes and Notes, and containment.
  const { collection, containment, ...stages } = derivation;
  const expectedSide = normalize(
    {
      system: expectedDerived.system,
      derivation: expectedDerived.derivation,
      statuses: expectedDerived.statuses,
      collected: expectedDerived.collected,
    },
    semanticIds(reference),
    userIds(reference),
  );
  const actualSide = normalize(
    {
      system,
      derivation: stages,
      statuses,
      collected: collectedState(
        collection as JsonObject,
        containment as JsonObject,
      ),
    },
    semanticIds(exported),
    userIds(exported),
  );
  const derived = differences(expectedSide, actualSide);
  expect(derived, describeDifferences(derived)).toEqual([]);

  // On screen: the Dashboard's pins, and a clean validation.
  const dashboard = await sable.tab("dashboard");
  await expect(
    dashboard.locator(".pc-dashboard-pinned-skills button"),
  ).toHaveText(["Evasion", "Aeronautics"]);
  await expect(
    dashboard.locator('.pc-dashboard-quick-use [data-action="useQuickItem"]'),
  ).toHaveAttribute("aria-label", SUPPORT_POINTS);
  const settings = await sable.tab("settings");
  await settings.locator('[data-action="validateActor"]').click();
  const validation = sable.page.locator("[data-actor-validation]");
  await expect(validation.locator("[data-validation-success]")).toBeVisible();
  await validation.locator('[data-action="cancelDialog"]').click();
  await expect(validation).toHaveCount(0);
}

test("Sable-127 is built from scratch through the sheet and matches the reference export", async ({
  sable,
  foundryPage: page,
}) => {
  // About 150 sheet interactions, each a real Foundry round-trip.
  test.setTimeout(600_000);
  let ledger = 0;

  await test.step("create the Actor from the sidebar and fill in the Dashboard", async () => {
    await sable.createActor();
    const dashboard = await sable.tab("dashboard");
    for (const [field, value] of Object.entries(BASICS))
      await sable.enter(
        dashboard.locator(`[name="system.basic.${field}"]`),
        value,
      );
    await expect
      .poll(async () => (await sable.source()).basic)
      .toEqual({
        height: BASICS.height,
        weight: Number(BASICS.weight),
        age: Number(BASICS.age),
        gender: BASICS.gender,
      });
  });

  await test.step("buy the Soldier Type and record the Starting XP", async () => {
    await sable.drag(SOLDIER_TYPE, "dashboard");
    await sable.answerXp("record", SOLDIER_TYPE);
    await expect(
      sable.sheet.locator(
        'select[data-composition-select="soldierType"] option:checked',
      ),
    ).toHaveText(SOLDIER_TYPE);
    const xp = await sable.recordTab("xp");
    await xp.locator('[data-action="addLedgerTransaction"]').click();
    const dialog = page.locator(".application.ability-acquisition-dialog");
    await dialog.locator('select[name="type"]').selectOption("reward");
    await dialog
      .locator('input[name="description"]')
      .fill(STARTING_XP.description);
    await dialog.locator('input[name="value"]').fill(STARTING_XP.value);
    await dialog.locator('[data-action="record"]').click();
    await expect(dialog).toHaveCount(0);
    await sable.settle((ledger += 2));
  });

  await test.step("allot creation points and buy advancements in Basics", async () => {
    const basics = await sable.recordTab("basics");
    for (const [id, points] of Object.entries(CREATION))
      await sable.enter(
        basics.locator(`[name="system.characteristics.${id}.creation"]`),
        String(points),
      );
    await expect
      .poll(async () =>
        Object.fromEntries(
          Object.entries(
            (await sable.source()).characteristics as Record<
              string,
              { creation: number }
            >,
          ).map(([id, c]) => [id, c.creation]),
        ),
      )
      .toEqual(CREATION);
    for (const id of ADVANCES) {
      await basics
        .locator(
          `[data-advance-control="characteristic-${id}"] [data-xp-direction="purchase"]`,
        )
        .click();
      await sable.confirmXp();
      await sable.settle((ledger += 1));
    }
  });

  await test.step("acquire Languages by dropping their Stamps; English is free", async () => {
    for (const language of LANGUAGES) {
      await sable.drag(language.name, "features");
      await sable.confirmXp(
        language.amount === null ? {} : { amount: language.amount },
      );
      await sable.settle((ledger += 1));
    }
  });

  await test.step("buy Wound and Luck upgrades in Basics", async () => {
    const basics = await sable.recordTab("basics");
    for (let i = 0; i < WOUND_UPGRADES; i++) {
      await basics
        .locator(
          '[data-advance-control="wounds"] [data-xp-direction="purchase"]',
        )
        .click();
      await sable.confirmXp();
      await sable.settle((ledger += 1));
    }
    for (let i = 0; i < LUCK_UPGRADES; i++) {
      await basics
        .locator('[data-advance-control="luck"] [data-xp-direction="purchase"]')
        .click();
      await sable.confirmXp();
      await sable.settle((ledger += 1));
    }
  });

  await test.step("take the free Weapon and Faction Trainings in Combat", async () => {
    const combat = await sable.tab("combat");
    for (const id of WEAPON_TRAININGS) {
      await combat.locator('[data-action="purchaseWeaponTraining"]').click();
      await sable.confirmXp({ choice: id, amount: "0" });
      await sable.settle((ledger += 1));
    }
    for (const name of FACTION_TRAININGS) {
      await combat.locator('[data-action="purchaseFactionTraining"]').click();
      await sable.confirmXp({ name, amount: "0" });
      await sable.settle((ledger += 1));
    }
  });

  await test.step("delete the zero-value ledger entries the free acquisitions left", async () => {
    const xp = await sable.recordTab("xp");
    const zeroRows = xp
      .locator("tbody tr")
      .filter({ has: page.locator(".dense-table-value", { hasText: /^0$/ }) });
    const zeros = await zeroRows.count();
    expect(zeros).toBe(1 + WEAPON_TRAININGS.length + FACTION_TRAININGS.length);
    for (let remaining = zeros; remaining > 0; remaining--) {
      await zeroRows
        .first()
        .locator('[data-action="deleteLedgerTransaction"]')
        .click();
      await expect(zeroRows).toHaveCount(remaining - 1);
    }
    await sable.settle((ledger -= zeros));
  });

  await test.step("add Skills by dropping them, then train them", async () => {
    for (const name of SKILLS) await sable.drag(name, "features");
    const skills = await sable.tab("skills");
    for (const id of SKILLS.map(
      (name) => worldItem(name).system.identifier as string,
    )) {
      await expect(
        skills.locator(`select[name="system.skills.${id}.training"]`),
      ).toHaveCount(1);
    }
    for (const edit of SKILL_EDITS) {
      await skills
        .locator(`[data-action="editSkill"][data-identifier="${edit.id}"]`)
        .click();
      const dialog = page.locator(".actor-skill-dialog");
      await dialog
        .locator('select[name="system.difficulty"]')
        .selectOption(edit.difficulty);
      for (const [tier, cost] of Object.entries(edit.cost))
        await dialog.locator(`input[name="system.cost.${tier}"]`).fill(cost);
      for (const type of edit.types)
        await dialog
          .locator(`input[data-array-field="system.type"][value="${type}"]`)
          .check();
      for (const id of edit.characteristics)
        await dialog
          .locator(
            `input[data-array-field="system.characteristics"][value="${id}"]`,
          )
          .check();
      await dialog.locator('button[data-action="saveAndClose"]').click();
      await expect(dialog).toHaveCount(0);
      await skills
        .locator(`select[name="system.skills.${edit.id}.characteristic"]`)
        .selectOption(edit.characteristic);
      await expect
        .poll(
          async () =>
            (
              (await sable.source()).skills as Record<
                string,
                { characteristic: string; difficulty: string }
              >
            )[edit.id],
        )
        .toMatchObject({
          characteristic: edit.characteristic,
          difficulty: edit.difficulty,
        });
    }
    for (const step of SKILL_TRAINING) {
      await skills
        .locator(`select[name="system.skills.${step.id}.training"]`)
        .selectOption(step.to);
      await sable.answerXp(step.xp);
      if (step.xp === "record") await sable.settle((ledger += 1));
      await expect(
        skills.locator(`select[name="system.skills.${step.id}.training"]`),
      ).toHaveValue(step.to);
    }
  });

  await test.step("add Educations by dropping them, training and targeting Aeronautics", async () => {
    for (const name of EDUCATIONS) {
      await sable.drag(name, "features");
      await sable.answerXp("record", name);
      await sable.settle((ledger += 1));
      const id = worldItem(name).system.identifier as string;
      for (const step of EDUCATION_TRAINING.filter((t) => t.id === id)) {
        const skills = await sable.tab("skills");
        await skills
          .locator(`select[name="system.educations.${id}.training"]`)
          .selectOption(step.to);
        await sable.answerXp("record");
        await sable.settle((ledger += 1));
      }
    }
    const skills = await sable.tab("skills");
    for (const target of EDUCATION_TARGETS) {
      await skills
        .locator(`select[name="system.educations.${target.id}.selected"]`)
        .selectOption(target.skill);
      await expect
        .poll(
          async () =>
            (
              (await sable.source()).educations as Record<
                string,
                { selected: string }
              >
            )[target.id]!.selected,
        )
        .toBe(target.skill);
    }
  });

  await test.step("pin Evasion and Aeronautics", async () => {
    const skills = await sable.tab("skills");
    for (const id of PINNED_SKILLS) {
      await skills
        .locator(`[data-action="togglePinnedSkill"][data-identifier="${id}"]`)
        .click();
      await expect(
        skills.locator(
          `[data-action="togglePinnedSkill"][data-identifier="${id}"]`,
        ),
      ).toHaveAttribute("aria-pressed", "true");
    }
    for (const id of PINNED_EDUCATIONS) {
      await skills
        .locator(
          `[data-action="togglePinnedEducation"][data-identifier="${id}"]`,
        )
        .click();
      await expect(
        skills.locator(
          `[data-action="togglePinnedEducation"][data-identifier="${id}"]`,
        ),
      ).toHaveAttribute("aria-pressed", "true");
    }
  });

  await test.step("add Templates and Traits by dropping them; granted Items follow", async () => {
    for (const name of [...TEMPLATES, ...TRAITS]) {
      await sable.drag(name, "features");
      await expect(
        (await sable.tab("features")).getByRole("button", {
          name: `Edit ${name}`,
          exact: true,
        }),
      ).toHaveCount(1);
    }
    await expect
      .poll(() =>
        page.evaluate(
          (id) =>
            game.actors
              .get(id)!
              .items.filter((i) => Boolean(i.getFlag("100dos", "grantedBy")))
              .length,
          sable.id,
        ),
      )
      .toBe(5);
  });

  await test.step("retarget Lifestyle: Hunter's Change to the WFR Characteristic", async () => {
    const owned = await sable.ownedItemSheet(RETARGET.item);
    await owned
      .locator('[role="tab"][data-group="primary"][data-tab="changes"]')
      .click();
    const changeId = (
      worldItem(RETARGET.item).system.changes as {
        computed: Array<{ id: string; target: string }>;
      }
    ).computed.find((c) => c.target === RETARGET.from)!.id;
    await owned
      .locator(`[data-action="editChange"][data-identifier="${changeId}"]`)
      .click();
    const editor = page.locator(".change-editor-dialog");
    await editor.locator('button[data-action="selectTarget"]').click();
    const picker = page.locator(".change-target-picker-dialog");
    await picker
      .locator(`nav button[data-category="${RETARGET.category}"]`)
      .click();
    await picker
      .locator(`button[data-action="pickTarget"][data-target="${RETARGET.to}"]`)
      .click();
    await expect(picker).toHaveCount(0);
    await editor.locator('button[data-action="saveAndClose"]').click();
    await expect(editor).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(
          ({ actorId, item, id }) =>
            (
              game.actors.get(actorId)!.items.getName(item)!.system.changes
                .computed as Array<{ id: string; target: string }>
            ).find((c) => c.id === id)?.target,
          { actorId: sable.id, item: RETARGET.item, id: changeId },
        ),
      )
      .toBe(RETARGET.to);
    await sable.closeWindow(owned);
  });

  await test.step("pin Support Points to Quick Use and show it in Combat", async () => {
    const owned = await sable.ownedItemSheet(SUPPORT_POINTS);
    const flags = () =>
      page.evaluate(
        ({ actorId, item }) => {
          const system = game.actors.get(actorId)!.items.getName(item)!.system;
          return [system.actions.pinned, system.showInCombatTab];
        },
        { actorId: sable.id, item: SUPPORT_POINTS },
      );
    await owned.locator('input[name="system.actions.pinned"]').check();
    await expect.poll(flags).toEqual([true, false]);
    await owned.locator('input[name="system.showInCombatTab"]').check();
    await expect.poll(flags).toEqual([true, true]);
    await sable.closeWindow(owned);
  });

  await test.step("acquire the Abilities: the Spartan-II ones free, the rest bought", async () => {
    for (const ability of ABILITIES) {
      await sable.drag(ability.name, "features");
      await sable.answerXp(ability.xp, ability.name);
      if (ability.xp === "record") await sable.settle((ledger += 1));
    }
  });

  await test.step("carry and equip the Compass armor", async () => {
    await sable.drag(ARMOR, "inventory");
    const inventory = await sable.tab("inventory");
    const itemId = await page.evaluate(
      ({ actorId, item }) => game.actors.get(actorId)!.items.getName(item)!.id,
      { actorId: sable.id, item: ARMOR },
    );
    const equip = inventory.locator(
      `[data-action="toggleItemEquipped"][data-item-id="${itemId}"]`,
    );
    if ((await equip.getAttribute("aria-pressed")) !== "true")
      await equip.click();
    await expect(equip).toHaveAttribute("aria-pressed", "true");
  });

  await test.step("set current Wounds and Luck on the Dashboard", async () => {
    const dashboard = await sable.tab("dashboard");
    await sable.enter(
      dashboard.locator('[data-medical-field="system.wounds.value"]'),
      CURRENT.wounds,
    );
    await sable.enter(
      dashboard.locator('input[name="system.luck.value"]'),
      CURRENT.luck,
    );
    await expect
      .poll(async () => {
        const s = (await sable.source()) as {
          wounds: { value: number };
          luck: { value: number };
        };
        return [s.wounds.value, s.luck.value];
      })
      .toEqual([Number(CURRENT.wounds), Number(CURRENT.luck)]);
  });

  await test.step("record and resolve the medical history on the Medical page", async () => {
    const medical = await sable.tab("medical");
    for (const step of MEDICAL_CONTROLS) {
      await medical
        .locator(`select[data-medical-control="${step.control}"]`)
        .selectOption(step.state);
      await expect(
        medical.locator(`select[data-medical-control="${step.control}"]`),
      ).toHaveAttribute("data-shown", step.state);
      if (step.then) {
        await medical
          .locator(`[data-medical-field="${step.then.field}"]`)
          .selectOption(step.then.value);
        await expect(
          medical.locator(`[data-medical-field="${step.then.field}"]`),
        ).toHaveAttribute("data-shown", step.then.value);
      }
    }
    for (const step of BODY_LOCATIONS) {
      const condition = `select[data-body-field="condition"][data-location-id="${step.location}"]`;
      await medical.locator(condition).selectOption(step.condition);
      await expect(medical.locator(condition)).toHaveAttribute(
        "data-shown",
        step.condition,
      );
    }
    const prompt = medical.locator('[data-action="dismissDeathPrompt"]');
    if (await prompt.count()) await prompt.click();
  });

  await test.step("the built character matches the reference", async () => {
    await sable.settle(ledger);
    await assertCheckpoints(sable);
  });

  await test.step("the character is the same after its sheet is closed and reopened", async () => {
    await sable.closeWindow(sable.sheet);
    await (await sable.openDirectory("actors"))
      .locator(
        `.directory-item[data-entry-id="${sable.id}"] [data-action="activateEntry"]`,
      )
      .click();
    await sable.attachSheet();
    await assertCheckpoints(sable);
  });

  await test.step("the character is the same after the Foundry client reloads", async () => {
    await page.reload();
    await ensureCleanJoin(page, () => waitForGameReady(page));
    await page.evaluate(() =>
      game.dos100.inventory.testing.setExecutorUser(game.user!.id),
    );
    await page.evaluate(
      (id) => game.actors.get(id)!.sheet.render(true),
      sable.id,
    );
    await sable.attachSheet();
    await assertCheckpoints(sable);
    await sable.closeWindow(sable.sheet);
  });
});
