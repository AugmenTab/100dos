// Browser-tier coverage for the Medical tab's markup and layout, rendered
// from the real Medical context (medical-context.ts; its unit tests prove
// what it prepares) inside the sheet's own shell, so the page's width and
// its one vertical scroll are real. Writes, stale refusals and windows
// need Foundry and are e2e.
import { type Page, expect, test } from "@playwright/test";
import type { Anatomy } from "../../src/module/derivation/composition.js";
import { MEDICAL_STATISTICS, type MedicalStage } from "../../src/module/derivation/medical.js";
import { type MedicalSource, healthyMedical } from "../../src/module/medical.js";
import { type MedicalEffectInput, type MedicalInput, medicalContext } from "../../src/module/sheets/actors/medical-context.js";
import { type EmbeddedObject, type EmbeddedState, needleGroupKey } from "../../src/module/embedded-objects.js";
import { needleKey, objectKey } from "../../src/module/sheets/actors/embedded-context.js";
import { buildDashboardContext } from "./support/dashboard-context.js";
import { formatLang, renderPage } from "./support/render.js";
import { inPcShell } from "./support/sheet-shell.js";

const text = { format: formatLang, number: (value: number) => String(value) };

const STATISTICS: Partial<Record<(typeof MEDICAL_STATISTICS)[number], number>> = {
  deathThreshold: -54,
  unconsciousThreshold: 5,
  comaThreshold: 10,
  naturalHealing: 1,
  assistedHealing: 5,
  bleedoutRate: 5,
  breathCapacity: 10,
  loomingDeathBonus: 7,
  unconsciousDuration: 3,
  fatigueRecovery: 1,
  fullFatigueRecovery: 8,
};

function stage(warnings: MedicalStage["warnings"] = { wounds: null, fatigue: null }): MedicalStage {
  const statistics = Object.fromEntries(MEDICAL_STATISTICS.map((id) => [id, { value: STATISTICS[id] ?? null, contributions: [{ label: "Toughness modifier", value: 1 }] }]));
  return { statistics: statistics as unknown as MedicalStage["statistics"], warnings };
}

const at = (type: string, label: string, placement: string, order: number) => ({ type, label, placement, order });

// Nine locations: four legs share a label and two sides each.
const centaur = {
  source: { itemId: "race1", label: "Centaur" },
  locations: {
    head: at("head", "Head", "none", 0),
    torso: at("torso", "Human Torso", "none", 0),
    body: at("torso", "Horse Body", "none", 1),
    la: at("arm", "Arm", "left", 0),
    ra: at("arm", "Arm", "right", 0),
    fl: at("leg", "Leg", "left", 0),
    fr: at("leg", "Leg", "right", 0),
    hl: at("leg", "Leg", "left", 1),
    hr: at("leg", "Leg", "right", 1),
  },
} as unknown as Anatomy;

const counted = { kind: "counted", formula: "", value: 3, unit: "round", expiration: null, event: null, remaining: 2 } as const;

function effect(id: string, name: string, overrides: Partial<MedicalEffectInput> = {}): MedicalEffectInput {
  return {
    id,
    name,
    img: "icons/svg/blood.svg",
    active: true,
    effective: true,
    urgent: false,
    treatment: "",
    location: { scope: "none", sourceItemId: null, locationId: null },
    duration: { ...counted },
    ...overrides,
  };
}

const injuries: MedicalEffectInput[] = [
  effect("arterial", "Arterial Bleeding From A Very Long And Unpleasantly Descriptive Wound", {
    urgent: true,
    treatment: "Tourniquet, then a Medical Test",
    location: { scope: "location", sourceItemId: "race1", locationId: "la" },
  }),
  effect("burn", "Burn", { location: { scope: "location", sourceItemId: "race1", locationId: "la" } }),
  effect("fever", "Fever", { location: { scope: "wholeBody", sourceItemId: null, locationId: null } }),
  effect("old", "Old Sprain", { active: false, effective: false, location: { scope: "location", sourceItemId: "race1", locationId: "fl" } }),
  effect("held", "Withdrawal", { active: true, effective: false, heldOffBy: "Stim Implant" }),
  effect("lost", "Wing Graze", { location: { scope: "location", sourceItemId: "race0", locationId: "wing" } }),
];

type Options = {
  medical?: MedicalSource;
  anatomy?: Anatomy | null;
  effects?: MedicalEffectInput[];
  wounds?: number;
  fatigue?: number;
  warnings?: MedicalStage["warnings"];
  death?: MedicalInput["death"];
  bodyState?: MedicalInput["bodyState"];
  embedded?: EmbeddedState;
  embeddedExpanded?: Set<string>;
};

function render(options: Options = {}, shell = { width: 1000, height: 1400 }): string {
  const input: MedicalInput = {
    medical: options.medical ?? healthyMedical(),
    stage: stage(options.warnings),
    wounds: { value: options.wounds ?? 40 },
    fatigue: { value: options.fatigue ?? 0 },
    bodyState: options.bodyState ?? { race1: { la: { condition: "destroyed", bone: "shatter", splinted: true } } },
    anatomy: options.anatomy === undefined ? centaur : options.anatomy,
    effects: options.effects ?? injuries,
    grants: { bleedingOut: [], unconscious: [], choking: [] },
    death: options.death ?? { dead: false, pending: [], editable: true },
    embedded: options.embedded,
    embeddedExpanded: options.embeddedExpanded,
  };
  const base = buildDashboardContext();
  const actor = {
    ...base.actor,
    system: {
      ...base.actor.system,
      wounds: { value: input.wounds.value, temp: 0, max: 60, contributions: [] },
      fatigue: { value: input.fatigue.value, max: 10, penalty: 0, contributions: [] },
    },
  };
  const html = renderPage(
    "actors/pc/medical.hbs",
    { ...base, actor, sheetId: "sheet", tabs: { primary: { medical: { active: true } } }, medical: medicalContext(input, text) },
    { partials: ["actors/pc/shared/resources.hbs"], wrapperClass: "pc-sheet-body" },
  );
  return inPcShell(html, shell);
}

const tops = (page: Page, selector: string) => page.locator(selector).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));

test("Medical lays out its five sections from the prepared context, with no form fields of its own", async ({ page }) => {
  await page.setContent(render());
  const tab = page.locator("[data-tab='medical']");
  await expect(tab).toHaveClass(/pc-page-stack/);
  const order = await tab.locator(":scope > section").evaluateAll((els) => els.map((el) => el.getAttributeNames().find((n) => n.startsWith("data-medical"))));
  expect(order).toEqual(["data-medical-vitals", "data-medical-concerns", "data-medical-locations", "data-medical-embedded", "data-medical-effects", "data-medical-recovery"]);
  // No embedded objects: a stable empty state and the Add control.
  await expect(tab.locator("[data-embedded-empty]")).toHaveText("No embedded objects. Use Add to record one.");
  await expect(tab.locator("[data-medical-embedded] button[data-action='addEmbedded']")).toHaveCount(1);

  // One set of resources, unnamed, each id unique.
  await expect(tab.locator("[name]")).toHaveCount(0);
  const ids = await tab.locator("[id]").evaluateAll((els) => els.map((el) => el.id));
  expect(new Set(ids).size).toBe(ids.length);
  await expect(tab.locator('input[data-medical-field="system.wounds.value"]')).toHaveAttribute("id", "sheet-medical-wounds-value");

  // Thresholds, with their comparisons; nothing to warn of.
  await expect(tab.locator("[data-threshold] > :last-child")).toHaveText(["≤ -54", "≥ 5", "> 10"]);
  await expect(tab.locator("[data-medical-warnings]")).toHaveCount(0);

  // The three controls are always there; well, they reveal nothing.
  await expect(tab.locator("[data-medical-concern]")).toHaveCount(3);
  await expect(tab.locator("[data-medical-concern] [data-medical-field]")).toHaveCount(0);
  await expect(tab.locator("[data-medical-concern='bleedout'] [data-medical-reference]")).toHaveText("Default Rate: 5 / Turn");
  await expect(tab.locator("[data-medical-looming]")).toHaveText("Looming Death Bonus: +7 Rounds");

  // Only the active urgent Effect is a concern.
  const urgent = tab.locator("[data-medical-urgent] button");
  await expect(urgent).toHaveCount(1);
  await expect(urgent).toHaveAttribute("data-action", "editItem");
  await expect(urgent).toHaveAttribute("data-item-id", "arterial");
  await expect(urgent).toContainText("Left Arm");

  // Nine locations, in anatomy order, repeated labels told apart.
  await expect(tab.locator("[data-medical-locations] tbody th")).toHaveText(["Head", "Human Torso", "Horse Body", "Left Arm", "Right Arm", "Leg 1", "Leg 2", "Leg 3", "Leg 4"]);
  const leftArm = tab.locator("tr[data-location='la']");
  await expect(leftArm.locator("select[data-body-field='condition']")).toHaveValue("destroyed");
  await expect(leftArm.locator("select[data-body-field='condition']")).toBeEnabled();
  await expect(leftArm.locator("th span")).toHaveClass("depleted");
  await expect(leftArm.locator("input[data-body-field='splinted']")).toBeChecked();
  await expect(leftArm.locator("[data-location-injuries] button")).toHaveText([/^Arterial Bleeding/, "Burn"]);
  // The inactive injury is not linked from its location.
  await expect(tab.locator("tr[data-location='fl'] [data-location-injuries]")).toHaveText("—");

  // Every medical Effect, inactive and unavailable ones included.
  const rows = tab.locator("[data-medical-effects] tbody tr");
  await expect(rows).toHaveCount(6);
  await expect(tab.locator("tr[data-item-id='old'] .depleted")).toHaveText("Old Sprain");
  // On, but held off by what grants it: not struck through, and says so.
  const held = tab.locator("tr[data-item-id='held'] .suppressed");
  await expect(held).toHaveText("Withdrawal");
  await expect(held).toHaveAttribute("data-tooltip", /suppressed while Stim Implant/);
  const lines = async (id: string) => tab.locator(`tr[data-item-id='${id}'] .dense-table-link span`).evaluate((el) => getComputedStyle(el).textDecorationLine);
  expect([await lines("old"), await lines("held")]).toEqual(["line-through", "underline"]);
  await expect(tab.locator("tr[data-item-id='old'] input[data-action='toggleEffectActive']")).not.toBeChecked();
  await expect(tab.locator("tr[data-item-id='fever'] td").nth(2)).toHaveText("Whole Body");
  await expect(tab.locator("tr[data-item-id='lost'] [data-location-unavailable]")).toContainText("unavailable");
  await expect(tab.locator("[data-medical-effects] button[data-action='createEffect']")).toHaveAttribute("data-group", "medical");

  // Treatment and Recovery: the four figures, explained; no rules text.
  await expect(tab.locator("[data-recovery] > :last-child")).toHaveText(["1 / day", "5 / day", "1 / hr", "8 hr"]);
  await expect(tab.locator("[data-recovery] [data-tooltip-html]")).toHaveCount(4);
  await expect(tab.locator("[data-recovery]").last()).toContainText("Full Recovery");
  await expect(tab.locator("[data-medical-recovery] details")).toHaveCount(0);
});

test("Body Locations offer only what each category takes: a dash where a field doesn't apply, a Lost part's kept values disabled", async ({ page }) => {
  await page.setContent(
    render({
      bodyState: {
        race1: {
          torso: { condition: "healthy", bone: "shatter", splinted: false },
          la: { condition: "lost", bone: "fracture", splinted: true },
          body: { condition: "lost", bone: "shatter", splinted: false },
        },
      },
    }),
  );
  const row = (id: string) => page.locator(`tr[data-location='${id}']`);
  const options = (id: string) => row(id).locator("select[data-body-field='condition'] option").evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value));
  // Head: three conditions, no bone or splint.
  expect(await options("head")).toEqual(["healthy", "destroyed", "lost"]);
  await expect(row("head").locator("[data-body-inapplicable]")).toHaveText(["—", "—"]);
  await expect(row("head").locator("[data-body-field='bone'], [data-body-field='splinted']")).toHaveCount(0);
  // Torso: a Shatter with no limb condition; no splint.
  expect(await options("torso")).toEqual(["healthy", "destroyed", "lost"]);
  await expect(row("torso").locator("select[data-body-field='bone']")).toHaveValue("shatter");
  await expect(row("torso").locator("select[data-body-field='bone']")).toBeEnabled();
  await expect(row("torso").locator("[data-body-inapplicable='splinted']")).toHaveText("—");
  // A Lost torso keeps its bone injury, disabled.
  await expect(row("body").locator("select[data-body-field='bone']")).toHaveValue("shatter");
  await expect(row("body").locator("select[data-body-field='bone']")).toBeDisabled();
  // A Lost arm keeps both, disabled; its condition stays editable.
  expect(await options("la")).toEqual(["healthy", "broken", "useless", "destroyed", "lost"]);
  await expect(row("la").locator("select[data-body-field='condition']")).toBeEnabled();
  await expect(row("la").locator("select[data-body-field='bone']")).toHaveValue("fracture");
  await expect(row("la").locator("select[data-body-field='bone']")).toBeDisabled();
  await expect(row("la").locator("input[data-body-field='splinted']")).toBeChecked();
  await expect(row("la").locator("input[data-body-field='splinted']")).toBeDisabled();
  // A healthy leg takes everything.
  await expect(row("fl").locator("select[data-body-field='bone'], input[data-body-field='splinted']")).toHaveCount(2);
  await expect(row("fl").locator("[data-body-inapplicable]")).toHaveCount(0);
});

test("Dead shows compactly with Revive; a cause entered while alive prompts once, carrying its warning; otherwise neither", async ({ page }) => {
  const deadly = { wounds: -54, warnings: { wounds: "death", fatigue: null } as MedicalStage["warnings"] };
  // Well: no death control at all.
  await page.setContent(render());
  await expect(page.locator("[data-medical-dead], [data-medical-death-prompt], [data-action='markDead'], [data-action='reviveActor']")).toHaveCount(0);
  // At the threshold, dismissed or seen on opening: only the passive warning.
  await page.setContent(render(deadly));
  await expect(page.locator("[data-medical-death-prompt]")).toHaveCount(0);
  await expect(page.locator("[data-medical-warnings] li")).toHaveText(["Wounds -54 are at or below the death threshold (-54)."]);
  // Just entered: the prompt carries the cause, the warning isn't repeated.
  await page.setContent(render({ ...deadly, death: { dead: false, pending: ["wounds", "head"], editable: true } }));
  const prompt = page.getByRole("alert", { name: "Possible Death" });
  await expect(prompt.locator("li:not(.dos100-button-row)")).toHaveText(["Wounds -54 are at or below the death threshold (-54).", "Every Head is Lost or Destroyed."]);
  await expect(prompt.getByRole("button")).toHaveText(["Mark Dead", "Dismiss"]);
  await expect(page.locator("[data-medical-warnings]")).toHaveCount(0);
  await expect(prompt.locator("button.simple-button")).toHaveCount(2);
  // Dead: the indicator, Revive for an editor, no prompt; the warning stays.
  await page.setContent(render({ ...deadly, death: { dead: true, pending: [], editable: true } }));
  const dead = page.getByRole("status").filter({ hasText: "Dead" });
  await expect(dead.locator("strong")).toHaveText("Dead");
  await expect(dead.getByRole("button")).toHaveText("Revive");
  await expect(page.locator("[data-medical-death-prompt]")).toHaveCount(0);
  // Both banners: the message, then the actions together on a row beneath it.
  const below = async (banner: import("@playwright/test").Locator, message: string) => {
    const text = (await banner.locator("li", { hasText: message }).first().boundingBox())!;
    const buttons = await banner.getByRole("button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    for (const top of buttons) expect(top).toBeGreaterThanOrEqual(text.y + text.height - 1);
    expect(new Set(buttons.map(Math.round)).size).toBe(1);
  };
  await below(dead, "Dead");
  await page.setContent(render({ ...deadly, death: { dead: false, pending: ["wounds"], editable: true } }));
  await below(page.getByRole("alert", { name: "Possible Death" }), "death threshold");
  await page.setContent(render({ ...deadly, death: { dead: true, pending: [], editable: true } }));
  await expect(page.locator("[data-medical-warnings] li")).toHaveCount(1);
  // Dead, seen by a user who can't edit: the indicator alone.
  await page.setContent(render({ ...deadly, death: { dead: true, pending: [], editable: false } }));
  await expect(page.locator("[data-medical-dead]")).toHaveText("Dead");
  await expect(page.locator("[data-action='reviveActor']")).toHaveCount(0);
});

test("each control state reveals its labelled fields, a blank value reading as unknown", async ({ page }) => {
  const medical = healthyMedical();
  medical.bleedout = { state: "active", rate: null };
  medical.consciousness = { state: "unconscious", cause: "Blow to the head", remaining: null, unit: "minute" };
  medical.respiration = { state: "holdingBreath", turns: 6 };
  await page.setContent(render({ medical }));
  const bleedout = page.getByRole("group", { name: "Bleedout" });
  await expect(bleedout.getByRole("combobox", { name: "Bleedout" })).toHaveValue("active");
  await expect(bleedout.getByLabel("Rate")).toHaveValue("");
  await expect(bleedout.getByLabel("Rate")).toHaveAttribute("placeholder", "Default");
  await expect(bleedout).toContainText("Wounds / Turn");
  const consciousness = page.getByRole("group", { name: "Consciousness" });
  await expect(consciousness.getByLabel("Remaining")).toHaveAttribute("placeholder", "Unknown");
  await expect(consciousness.getByLabel("Unit")).toHaveValue("minute");
  await expect(consciousness.getByLabel("Cause")).toHaveValue("Blow to the head");
  const respiration = page.getByRole("group", { name: "Respiration" });
  await expect(respiration.getByLabel("Breath Left")).toHaveValue("6");
  await expect(respiration.getByLabel("Breath Left")).toHaveAttribute("data-shown", "6");
});

test("warnings read as text below the figures; with no anatomy, one row says why", async ({ page }) => {
  await page.setContent(render({ wounds: -60, fatigue: 12, warnings: { wounds: "death", fatigue: "coma" }, anatomy: null, effects: [] }));
  await expect(page.locator("[data-medical-warnings] li")).toHaveText([
    "Wounds -60 are at or below the death threshold (-54).",
    "Fatigue 12 is above the coma threshold (10).",
  ]);
  await expect(page.locator("[data-medical-locations] tbody tr")).toHaveCount(1);
  await expect(page.locator("[data-medical-locations] tbody")).toContainText("No anatomy");
  await expect(page.locator("[data-medical-effects] tbody")).toHaveText("No medical Effects.");
  await expect(page.locator("[data-medical-urgent]")).toHaveCount(0);
});

// The study's example: Grunt A's Needler at 4/5 across two locations,
// Grunt B's identical Needler at 2/5, a Spike, an Arrow and an Impaled
// Object, one recorded on a limb the anatomy no longer has.
function studyObjects(): EmbeddedState {
  const loc = (locationId: string, label: string) => ({ sourceItemId: "race1", locationId, label });
  const shooter = (label: string) => ({ actorUuid: null, tokenUuid: null, label });
  const needle = (order: number, quantity: number, location: EmbeddedObject["location"], who: string, instance: string): EmbeddedObject => ({
    kind: "needle",
    group: needleGroupKey(instance),
    order,
    quantity,
    threshold: 5,
    damage: "",
    location,
    source: { instance, itemUuid: null, label: "Type-33 Needler" },
    shooter: shooter(who),
    provenance: null,
    notes: "",
  });
  const other = (order: number, kind: EmbeddedObject["kind"], label: string, who: string, location: EmbeddedObject["location"], damage: string): EmbeddedObject => ({
    kind,
    group: `o${order}`,
    order,
    quantity: 1,
    threshold: null,
    damage,
    location,
    source: { instance: `o${order}`, itemUuid: null, label },
    shooter: shooter(who),
    provenance: null,
    notes: "",
  });
  return {
    objects: {
      n1: needle(1, 3, loc("la", "Left Arm"), "Grunt A", "A"),
      n2: needle(2, 1, loc("torso", "Torso"), "Grunt A", "A"),
      n3: needle(3, 2, loc("fr", "Right Leg"), "Grunt B", "B"),
      s1: other(4, "spike", "Spiker", "Brute", loc("torso", "Torso"), "8"),
      a1: other(5, "arrow", "Longbow", "Archer", { sourceItemId: "race0", locationId: "wing", label: "Wing" }, "6"),
      i1: other(6, "impaled", "Combat Knife With An Unreasonably Long Engraved Name", "Raider", null, "1D10 + 4"),
    },
    events: {},
    ingested: [],
    sequence: 7,
  };
}

test("Embedded Objects group Needles per weapon instance, list the others, cue concerns and summarize each location", async ({ page }) => {
  const embedded = studyObjects();
  // Grunt A's group is ready after a fifth Needle.
  embedded.objects.n2 = { ...embedded.objects.n2!, quantity: 2 };
  await page.setContent(render({ embedded, embeddedExpanded: new Set([needleKey(needleGroupKey("A")), objectKey("s1")]) }));
  const section = page.locator("[data-medical-embedded]");
  await expect(section.locator("[data-embedded-empty]")).toHaveCount(0);
  const needles = section.locator("[data-embedded-needles] tbody > tr[data-embedded-row]");
  await expect(needles).toHaveCount(2);
  await expect(needles.locator("[data-embedded-count] strong")).toHaveText(["5 / 5", "2 / 5"]);
  await expect(needles.first().locator("td[data-ready]")).toHaveCount(2);
  await expect(needles.first().locator(".pc-embedded-pips i.on")).toHaveCount(5);
  await expect(needles.nth(1)).toContainText("3 more");
  await expect(needles.first()).toContainText("5D10 · Blast (1)");
  // The expanded group lists each contribution with its controls.
  const records = section.locator("[data-embedded-detail] [data-embedded-record]");
  await expect(records).toHaveCount(2);
  await expect(records.first()).toContainText("Left Arm");
  await expect(records.first()).toContainText("3 Needles");
  await expect(records.first().locator("[data-action='editEmbedded'], [data-action='removeEmbedded']")).toHaveCount(2);
  await expect(section.locator("[data-action='clearEmbeddedGroup']")).toHaveAttribute("data-embedded-ids", "n1 n2");
  // Others, one by one, with the trigger; the expanded Spike explains itself.
  const others = section.locator("[data-embedded-others] tbody > tr[data-embedded-row]");
  await expect(others.locator("td:nth-child(2)")).toHaveText(["Spike", "Arrow", "Impaled Object"]);
  await expect(others.nth(1).locator("[data-location-unavailable]")).toHaveText("Wing (not in current anatomy)");
  await expect(others.nth(2)).toContainText("Unspecified");
  await expect(others.nth(2)).toContainText("Full Roll");
  await expect(section.locator(`[data-embedded-detail='${objectKey("s1")}']`)).toContainText("Replaces the generic impalement rule");
  // Immediate Concerns name the ready group and each kind; each opens it.
  const cues = page.locator("[data-embedded-concerns] button");
  await expect(cues).toHaveText([/Supercombine · Type-33 Needler · Grunt A\s+5 \/ 5/, /Spike × 1\s+Movement/, /Arrow × 1\s+Move \/ Attack/, /Impaled Object × 1\s+Movement/]);
  await expect(cues.first()).toHaveAttribute("data-embedded-key", needleKey(needleGroupKey("A")));
  // Each Body Location summarizes its objects, opening their rows.
  await expect(page.locator("tr[data-location='la'] [data-location-embedded]")).toHaveText("Needle × 3 · Type-33 Needler");
  await expect(page.locator("tr[data-location='torso'] [data-location-embedded]")).toHaveText(["Needle × 2 · Type-33 Needler", "Spike · Spiker"]);
  // Row targets exist for focus, each unique.
  await expect(section.locator(`#sheet-embedded-${needleKey(needleGroupKey("A"))}`)).toHaveAttribute("tabindex", "-1");
  // No demo controls.
  await expect(page.getByRole("button", { name: /Simulate/ })).toHaveCount(0);
});

test("a view-only Medical tab shows embedded objects without their controls", async ({ page }) => {
  await page.setContent(render({ embedded: studyObjects(), embeddedExpanded: new Set([needleKey(needleGroupKey("A"))]), death: { dead: false, pending: [], editable: false } }));
  await expect(page.locator("[data-medical-embedded] [data-action='addEmbedded'], [data-action='editEmbedded'], [data-action='removeEmbedded'], [data-action='clearEmbeddedGroup']")).toHaveCount(0);
  await expect(page.locator("[data-embedded-record]")).toHaveCount(2);
});

for (const width of [1000, 560, 420]) {
  test(`at ${width}px embedded objects fit without sideways scrolling`, async ({ page }) => {
    await page.setViewportSize({ width: width + 100, height: 900 });
    await page.setContent(render({ embedded: studyObjects(), embeddedExpanded: new Set([needleKey(needleGroupKey("A")), objectKey("i1")]) }, { width, height: 800 }));
    const overflow = await page.locator(".primary-tab-content").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    for (const table of ["[data-embedded-needles]", "[data-embedded-others]"]) {
      const wide = await page.locator(table).evaluate((el) => el.scrollWidth - (el.parentElement?.clientWidth ?? 0));
      expect(wide).toBeLessThanOrEqual(1);
    }
    await expect(page.locator("[data-embedded-needles] th[data-medical-secondary]")).toBeVisible({ visible: width >= 760 });
  });
}

for (const width of [1000, 760, 560]) {
  test(`at ${width}px the page fits its width, the vitals ${width >= 760 ? "side by side" : "with the thresholds below"}`, async ({ page }) => {
    await page.setViewportSize({ width: width + 100, height: 900 });
    await page.setContent(render({}, { width, height: 800 }));
    const [wounds, fatigue, thresholds] = await tops(page, ".pc-medical-vitals > .simple-stat-table");
    expect(fatigue).toBe(wounds);
    if (width >= 760) expect(thresholds).toBe(wounds);
    else expect(thresholds).toBeGreaterThan(wounds!);
    // The three controls stay, side by side.
    const concerns = await tops(page, ".pc-medical-concerns > *");
    expect(new Set(concerns).size).toBe(1);
    // Treatment gives way when narrow.
    await expect(page.locator("[data-medical-effects] th[data-medical-secondary]")).toBeVisible({ visible: width >= 760 });
    // No horizontal overflow of the page.
    const overflow = await page.locator(".primary-tab-content").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
