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
  effect("lost", "Wing Graze", { location: { scope: "location", sourceItemId: "race0", locationId: "wing" } }),
];

type Options = { medical?: MedicalSource; anatomy?: Anatomy | null; effects?: MedicalEffectInput[]; wounds?: number; fatigue?: number; warnings?: MedicalStage["warnings"] };

function render(options: Options = {}, shell = { width: 1000, height: 1400 }): string {
  const input: MedicalInput = {
    medical: options.medical ?? healthyMedical(),
    stage: stage(options.warnings),
    wounds: { value: options.wounds ?? 40 },
    fatigue: { value: options.fatigue ?? 0 },
    bodyState: { race1: { la: { condition: "destroyed", bone: "shatter", splinted: true } } },
    anatomy: options.anatomy === undefined ? centaur : options.anatomy,
    effects: options.effects ?? injuries,
    grants: { bleedingOut: [], unconscious: [], choking: [] },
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
  expect(order).toEqual(["data-medical-vitals", "data-medical-concerns", "data-medical-locations", "data-medical-effects", "data-medical-recovery"]);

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
  await expect(tab.locator("[data-medical-concern='bleedout'] [data-medical-reference]")).toHaveText("Default rate: 5 / Turn");
  await expect(tab.locator("[data-medical-looming]")).toHaveText("Looming Death bonus: +7 Rounds");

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
  await expect(rows).toHaveCount(5);
  await expect(tab.locator("tr[data-item-id='old'] .depleted")).toHaveText("Old Sprain");
  await expect(tab.locator("tr[data-item-id='old'] input[data-action='toggleEffectActive']")).not.toBeChecked();
  await expect(tab.locator("tr[data-item-id='fever'] td").nth(2)).toHaveText("Whole Body");
  await expect(tab.locator("tr[data-item-id='lost'] [data-location-unavailable]")).toContainText("unavailable");
  await expect(tab.locator("[data-medical-effects] button[data-action='createEffect']")).toHaveAttribute("data-group", "medical");

  await expect(tab.locator("[data-recovery] > :last-child")).toHaveText(["1 / day", "5 / day", "1 / hr", "8 hr"]);
  await expect(tab.locator("details[data-medical-rules]")).not.toHaveAttribute("open", /.*/);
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
  await expect(respiration.getByLabel("Breath left")).toHaveValue("6");
  await expect(respiration.getByLabel("Breath left")).toHaveAttribute("data-shown", "6");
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
