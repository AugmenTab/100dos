// The Action card's own rendering (templates/chat/action-card.hbs, built by
// chat/action-card-view.ts from a real execution with fixed dice): Attack
// rows grouped by target in first-appearance order with their original
// numbers, Burst children, the Drop interruption, Healing's shared amount,
// and the gallery widths. Rolling and posting are the live tier's.
import { type Page, expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { type ActionCardMeta, attackCardView, cardAreas, otherCardView } from "../../src/module/chat/action-card-view.js";
import { finalAreas, landing, projectileArea } from "../../src/module/execution/area-use.js";
import { type Dice, type PlannedAttack, type PlannedRound, executeAttacks } from "../../src/module/execution/attack-execution.js";
import { DEFAULT_CRITICAL, damageResult } from "../../src/module/execution/attack-resolution.js";

const text = { localize: (key: string) => formatLang(key), format: formatLang, number: (value: number) => String(value) };

const damage = { count: 3, die: "d10" as const, base: 6, pierce: 12, specialDamage: 0, types: [] };
const round = (position: number, name: string): PlannedRound => ({ position, name, standard: name === "FMJ", damage, homing: false, diceMinimum: null, outcomes: [] });
const math = (target: number) => ({ contributions: [{ label: "WFR", value: 65 }, { label: "Target Switches", value: target - 65 }], ordinary: target, target, calledPenalty: 0, blocked: null, damage: "full" as const, automatic: false });
const HUMAN = { id: "human", name: "Human Trooper With A Very Long Name", img: null };
const CENTAUR = { id: "centaur", name: "Centaur", img: null };

function plan(targets: (typeof HUMAN | null)[], roundsPer = 1): PlannedAttack[] {
  return targets.map((target, i) => ({
    index: i,
    group: i < 4 ? 0 : 1,
    target,
    distance: target ? 32 : null,
    manualDistance: false,
    calledLocation: null,
    math: math(65 - 10 * i),
    rounds: Array.from({ length: roundsPer }, (_, j) => round(i * roundsPer + j + 1, (i * roundsPer + j + 1) % 3 ? "FMJ" : "Tracer")),
  }));
}

function dice(d100: number[], dropRolls: number[] = []): Dice {
  let t = 0;
  let d = 0;
  return {
    d100: async (purpose) => (purpose === "drop" ? dropRolls[d++]! : d100[t++ % d100.length]!),
    damage: async (count) => Array.from({ length: count }, (_, i) => [10, 4, 7][i % 3]!),
  };
}

const meta = (patch: Partial<ActionCardMeta> = {}): ActionCardMeta => ({
  source: "MA5C",
  actionName: "Fire Weapon",
  typeLabel: "Ranged Attack",
  testLabel: "WFR",
  modeLabel: "Auto (9)",
  timeLabel: "Full Action",
  rangeLabel: null,
  standard: { formula: "3D10 + 6", pierce: 12 },
  resources: [{ label: "Magazine", text: "24 → 15", tip: null }],
  deliveries: [{ name: "Traced", detail: "On Hit", state: "pending", stateLabel: "Pending · awaits a confirmed hit" }],
  effectNotes: [],
  footnotes: [],
  details: [],
  notes: [],
  ...patch,
});

async function render(page: Page, view: Record<string, unknown>, width: number): Promise<void> {
  await page.setViewportSize({ width: width + 32, height: 1600 });
  await page.setContent(renderPage("chat/action-card.hbs", view));
}

test("Auto A/B/A: grouped by target in first appearance, original numbers, no overflow at 280–420 px", async ({ page }) => {
  const planned = plan([HUMAN, CENTAUR, HUMAN, HUMAN, null]);
  const execution = await executeAttacks(planned, { critical: DEFAULT_CRITICAL, characteristicModifier: 6, rollOnMiss: true, earlyHalves: 0, drop: null }, dice([12, 87, 30, 99, 40]));
  const view = attackCardView(meta(), execution, planned.length, text);
  for (const width of [280, 340, 420]) {
    await render(page, view, width);
    const card = page.locator("details.dos100-action-card");
    await expect(card.locator("[data-card-target] strong")).toHaveText([HUMAN.name, "Centaur", "No Token Targeted"]);
    await expect(card.locator("[data-card-index]")).toHaveText(["1", "3", "4", "2", "5"]);
    await expect(card.locator("[data-card-row='1']")).toHaveAttribute("data-outcome", "success");
    await expect(card.locator("[data-card-row='4']")).toHaveAttribute("data-outcome", "failure");
    await expect(card.locator("[data-card-deliveries] li")).toHaveAttribute("data-delivery-state", "pending");
    await expect(card.locator("[data-card-resources]")).toContainText("24 → 15");
    const overflow = await card.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, `overflow at ${width}`).toBeLessThanOrEqual(1);
  }
  // A miss keeps its damage legible, and the TN explains itself.
  const tip = await page.locator("[data-card-row='1'] [data-card-tn]").getAttribute("data-tooltip-html");
  expect(tip).toContain("Target Switches");
  await page.locator("details.dos100-action-card > summary").press("Enter");
  await expect(page.locator("details.dos100-action-card")).not.toHaveAttribute("open", "");
});

test("every hit names what it was: the Action or its Outcome, its damage types and its own Pierce", async ({ page }) => {
  const handle = { id: "handle", label: "Handle Strike", probability: 25, patch: { pierce: { type: "set" as const, value: 0 }, types: ["bludgeoning" as const] } };
  const knife = { ...round(1, ""), position: null, name: null, standard: true, damage: { count: 2, die: "d10" as const, base: 20, pierce: 21, specialDamage: 0, types: ["piercing" as const, "slashing" as const] }, outcomes: [handle] };
  const thrown = plan([HUMAN, HUMAN, HUMAN]).map((p) => ({ ...p, rounds: [knife] }));
  // Test 12 with the handle (25), Test 13 with the blade (26), a miss.
  const execution = await executeAttacks(thrown, { critical: DEFAULT_CRITICAL, characteristicModifier: 9, rollOnMiss: true, earlyHalves: 0, drop: null }, dice([12, 25, 13, 26, 95]));
  await render(page, attackCardView(meta({ actionName: "Thrown Attack", typeLabel: "Thrown Attack" }), execution, 3, text), 280);
  await expect(page.locator("[data-card-hit-facts]")).toHaveText(["Handle Strike · Bludgeoning · Pierce 0", "Thrown Attack · Piercing / Slashing · Pierce 21"]);
  await expect(page.locator("[data-card-row] [data-card-damage]")).toHaveText([/^34/, /^34/, /^34/]);
  expect(await page.locator("details.dos100-action-card").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("Burst children and a failed Drop that stops the sequence", async ({ page }) => {
  const burst = plan([HUMAN], 3);
  const one = await executeAttacks(burst, { critical: DEFAULT_CRITICAL, characteristicModifier: 6, rollOnMiss: true, earlyHalves: 0, drop: null }, dice([20]));
  await render(page, attackCardView(meta({ modeLabel: "Burst (3)" }), one, 1, text), 340);
  await expect(page.locator("[data-card-child]")).toHaveCount(3);
  await expect(page.locator("[data-card-child='3']")).toContainText("Tracer");

  const heavy = plan([HUMAN, HUMAN, HUMAN, HUMAN, HUMAN, HUMAN, HUMAN, HUMAN, HUMAN]);
  const dropped = await executeAttacks(heavy, { critical: DEFAULT_CRITICAL, characteristicModifier: 6, rollOnMiss: true, earlyHalves: 0, drop: { target: 40, penalty: 40, mitigation: 0 } }, dice([20], [1, 8, 91]));
  expect(dropped.rows).toHaveLength(3);
  expect(dropped.roundsFired).toBe(3);
  await render(page, attackCardView(meta(), dropped, 9, text), 340);
  await expect(page.locator("[data-card-row]")).toHaveCount(3);
  await expect(page.locator("[data-card-stop]")).toContainText("6 of 9 Tests skipped");
});

test("Areas: the Launcher's scattered landing and its final recipients, a thrown displacement, at 280 px", async ({ page }) => {
  // One missed Launcher Test (1 DoF) and its landing 10 m right of the aim.
  const launcher = plan([null]);
  const missed = await executeAttacks(launcher, { critical: DEFAULT_CRITICAL, characteristicModifier: 6, rollOnMiss: true, earlyHalves: 0, drop: null }, dice([75]));
  const shooter = { x: 0, y: 0 };
  const area = projectileArea({ template: { shape: "automatic", size: "", angle: "", width: "", origin: "selectedPoint", count: "1", scatter: "automatic" }, evaluate: Number, spread: false, thrown: false }, { blast: 8, kill: 3 });
  if (area === "invalid" || area === null) throw new Error("no area");
  const tokens = [
    { id: "kestrel", center: { x: 44, y: 5 } },
    { id: "finch", center: { x: 41, y: 11 } },
  ];
  const landed = landing({ test: 1, hit: 1, succeeded: false, degreesOfFailure: 1, damage: 24, area }, { point: { x: 40, y: 0 }, direction: 0 }, shooter, { face: 4, dice: [4, 6] }, { maximum: 100, wfm: false, reach: null });
  const knife = landing({ test: 2, hit: 1, succeeded: false, degreesOfFailure: 0, damage: 7, area: null }, { point: { x: 15, y: 0 }, direction: 0 }, shooter, { face: 1, dice: [9] }, { maximum: 18, wfm: false, reach: 18 });
  const areas = finalAreas([landed, knife], { origin: "selectedPoint" }, shooter, tokens);
  const names = new Map([["kestrel", "Kestrel"], ["finch", "Finch"]]);
  await render(page, attackCardView(meta({ areas: cardAreas(areas, names, false, text, new Map([["finch", "icons/svg/mystery-man.svg"]])) }), missed, 1, text), 280);
  const section = page.locator("[data-card-areas]");
  await expect(section).toHaveAttribute("aria-label", "Areas");
  await expect(section.locator("[data-card-area='0']")).toHaveText("Test 1 · Blast 8 m · Kill 3 m");
  await expect(section).toContainText("Missed · Scatter 4 · Right · 4 + 6 = 10 m");
  await expect(section).toContainText("Damage rolled 24");
  const recipients = section.locator("[data-card-area-recipient]");
  await expect(recipients.locator("strong")).toHaveText(["Finch", "Kestrel"]);
  await expect(recipients.locator("span")).toHaveText(["Kill ×2 · 1.4 m · 48", "Blast · 6.4 m · 24"]);
  await expect(recipients.first()).toHaveAttribute("data-zone", "kill");
  await expect(recipients.locator("img")).toHaveCount(1);
  expect((await recipients.locator("img").boundingBox())!.width).toBe(20);
  await expect(section.locator("[data-card-area='1']")).toHaveText("Test 2 · Displacement");
  await expect(section).toContainText("Limited · within the revised reach");
  const overflow = await page.locator("details.dos100-action-card").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("Healing: the Test only when tested, one shared amount, each recipient", async ({ page }) => {
  const rolled = damageResult({ dice: [7], die: "d10", base: 5, pierce: 0, specialDamage: 0, diceMinimum: null, critical: false, earlyHalves: 0, band: "full", pierceOverride: null });
  const view = otherCardView(
    meta({ actionName: "Biofoam", typeLabel: "Healing", modeLabel: null, standard: null, deliveries: [] }),
    {
      test: { name: "Medication", roll: 32, target: 60, outcome: "success", critical: false, degrees: 2, margin: 28, contributions: [{ label: "INT", value: 60 }] },
      payload: { rolled: true, healing: true, formula: "1D10 + 5", original: "1D10", damage: rolled, shared: true },
      recipients: [{ name: "Ally One", img: null, distance: 2, state: null }, { name: "Ally Two", img: null, distance: null, state: null }],
      self: false,
      targeted: true,
    },
    text,
  );
  await render(page, view, 280);
  await expect(page.locator("[data-test-outcome]")).toContainText("Success");
  await expect(page.locator("[data-card-payload]")).toContainText("12");
  await expect(page.locator("[data-card-payload]")).toContainText("Manual Override");
  await expect(page.locator("[data-card-recipient]")).toHaveCount(2);

  const untested = otherCardView(meta({ actionName: "Shield", typeLabel: "Other", standard: null }), { test: null, payload: null, recipients: [], self: true, targeted: false }, text);
  await render(page, untested, 280);
  await expect(page.locator(".dos100-test-card-score")).toHaveCount(0);
  await expect(page.locator("[data-card-payload]")).toHaveCount(0);
  await expect(page.locator("[data-card-recipient]")).toHaveCount(0);

  // Nobody listed: said only when nobody was targeted, never when everyone
  // targeted is left out of this card.
  for (const targeted of [false, true]) {
    await render(page, otherCardView(meta({ actionName: "Gas", typeLabel: "Other", standard: null }), { test: null, payload: null, recipients: [], self: false, targeted }, text), 280);
    await expect(page.locator("[data-card-recipient]")).toHaveText(targeted ? [] : ["No Token Targeted"]);
  }
});
