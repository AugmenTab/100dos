// A named response's card and form, and Apply Damage for a non-Attack use
// (Phase 19.9), rendered from the production templates, styles and
// language. The rules and view models are unit tier (named-response.test.ts,
// payload-damage.test.ts); opening, rolling and writing are the live tier's.
import { type Page, expect, test } from "@playwright/test";
import { formatLang, renderPage } from "./support/render.js";
import { namedCardView, namedFormView } from "../../src/module/chat/named-response-view.js";
import type { DefenderState } from "../../src/module/execution/damage-engine.js";
import { type NamedAttempt, type TestedSide, initiatorSide } from "../../src/module/execution/named-response.js";
import { type PayloadDraft, initialPayloadDraft } from "../../src/module/execution/payload-damage.js";
import { payloadDamageView } from "../../src/module/execution/payload-damage-view.js";
import type { ResolutionSnapshot, RolledPayload } from "../../src/module/execution/resolution.js";

const text = { localize: (key: string) => formatLang(key), format: formatLang, number: (value: number) => String(value) };
const payload: RolledPayload = { state: "rolled", kind: "damage", formula: "2D10", original: null, total: 17, dice: [9, 8], die: "d10", base: 0, pierce: 3, types: [], specialDamage: 0 };
const ref = (name: string) => ({ tokenUuid: `Token.${name}`, actorUuid: `Actor.${name}`, name });
const snapshot = {
  source: { actionName: "Dread Voice", itemName: "Dread" },
  shooter: ref("Corporal Hayes"),
  testLabel: "Spellcasting (INT)",
  tests: [{ test: 1, outcome: "success", critical: false, hit: true, degrees: 2, roll: 41, tn: 70, target: null, location: null, hits: [] }],
  opposition: { critical: { success: 1, failure: 100 }, characteristicModifier: 4 },
  pending: [{ reason: "response", responseId: "courage", trigger: "responseFailure", effect: { uuid: "x", name: "Poisoned" } }],
  payload,
} as unknown as ResolutionSnapshot;
const side = (name: string, patch: Partial<TestedSide> = {}): TestedSide => ({ name, tn: 60, roll: 39, success: true, critical: false, degrees: 2, margin: 21, modifier: 4, ...patch });
const tied = (name = "Sable-127"): NamedAttempt => ({
  responseId: "courage",
  name: "Courage",
  resolution: "opposed",
  test: "CRG",
  contributions: [{ label: "CRG", value: 60 }],
  responder: side(name),
  initiator: side("Corporal Hayes", { tn: 70, roll: 41, margin: 29 }),
  outcome: "won",
  reason: "rolloff",
  rolloff: [{ initiator: 6, responder: 6 }, { initiator: 4, responder: 8 }],
});
const poisoned = { name: "Poisoned", detail: "Response Failure", state: "notApplied" as const, stateLabel: "Not Applied" };

async function show(page: Page, template: string, context: object, wrapperClass: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.setContent(renderPage(template, context as Record<string, unknown>, { wrapperClass }));
}
const card = (page: Page, attempt: NamedAttempt, width = 340) => show(page, "chat/named-response-card.hbs", namedCardView({ attempt, snapshot }, null, [poisoned], text), "chat-message", width);
const overflow = (page: Page, selector: string) => page.locator(selector).evaluate((el) => el.scrollWidth - el.clientWidth);

test("an Opposed card: both Tests aligned, what decided it marked, and long names inside 340 px", async ({ page }) => {
  await card(page, tied("Petty-Officer-Second-Class-Alexandria-Montgomery"));
  await expect(page.locator("summary").first()).toContainText("Opposed Test");
  const table = page.locator("table[data-compare]").first();
  await expect(table.locator("thead th")).toHaveText(["Actor", "TN", "Roll", "Degrees", "Mod"]);
  await expect(table.locator("tbody tr").nth(0).locator("td")).toHaveText(["70", "41", "2 DoS", "4"]);
  await expect(table.locator("tbody tr").nth(1).locator("td")).toHaveText(["60", "39", "2 DoS", "4"]);
  // The exact margin stays in the tooltip; the final die alone is marked.
  expect(await table.locator("tbody tr").nth(1).locator("[data-test-accent] button").getAttribute("data-tooltip-html")).toContain("+21");
  await expect(page.locator("[data-decisive]")).toHaveText(["8"]);
  await expect(page.locator("[data-response-rolloff]")).toHaveAttribute("open", "");
  await expect(page.locator("[data-response-result]")).toHaveText("Petty-Officer-Second-Class-Alexandria-Montgomery Won");
  await expect(page.locator("[data-delivery-state]")).toHaveText("Poisoned · Response Failure · Not Applied");
  // Figures share their right edge with their heading.
  const edges = await table.evaluate((el) => Array.from(el.querySelectorAll("tr")).map((row) => Array.from(row.children).slice(1).map((c) => Math.round(c.getBoundingClientRect().right))));
  expect(new Set(edges.map((e) => JSON.stringify(e))).size).toBe(1);
  expect(await overflow(page, ".dos100-chat-card")).toBeLessThanOrEqual(1);
  for (const t of await page.locator("table[data-compare]").all()) expect(await t.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("a decided-by-Degrees card needs no Mod; a double failure names no winner; Resistance stands alone", async ({ page }) => {
  await card(page, { ...tied(), responder: side("Sable-127", { roll: 25, degrees: 3, margin: 35 }), reason: "degrees", rolloff: [] });
  await expect(page.locator("thead th")).toHaveText(["Actor", "TN", "Roll", "Degrees"]);
  await expect(page.locator("[data-decisive]")).toHaveText(["3 DoS"]);
  const failed = { success: false, degrees: 1, margin: -15 };
  await card(page, { ...tied(), responder: side("Sable-127", failed), initiator: side("Corporal Hayes", failed), outcome: "neither", reason: "failed", rolloff: [] });
  await expect(page.locator("[data-response-result]")).toHaveText("Both Failed");
  await expect(page.locator("tr[data-outcome='failure']")).toHaveCount(2);
  await expect(page.locator("[data-decisive]")).toHaveCount(0);
  await card(page, { ...tied(), resolution: "resistance", initiator: null, outcome: "unresisted", reason: "failed", responder: side("Sable-127", failed), rolloff: [] });
  await expect(page.locator("summary").first()).toContainText("Resistance Test");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("[data-response-result]")).toHaveText("Sable-127 Failed Resistance");
});

test("the response form: the saved result, a live TN, choices only where there are some, and an explained missing Test", async ({ page }) => {
  const one = [{ value: "a", label: "CRG", selected: true }];
  const notes = [{ key: "nerve:a", source: "Iron Nerve", text: "Against fear", value: "+10", selected: true }, { key: "eagle:a", source: "Eagle Eye", text: "Visual", value: null, selected: false }];
  const candidates = ["Sable-127", "Vale"].map((name) => ({ key: name, ref: ref(name) }));
  const form = (patch: object = {}) =>
    show(page, "actors/dialogs/named-response.hbs", {
      dialogId: "d",
      view: namedFormView({ snapshot, response: { id: "courage", name: "Courage", resolution: "opposed" }, candidates: candidates.slice(0, 1), chosen: "Sable-127", test: { tn: 60, tip: "tip", using: one, characteristics: one, educations: [], notes }, situational: 0, modes: one, initiator: initiatorSide(snapshot), rolled: false, busy: false, ...patch }, text),
    }, "dos100 foundation-dialog", 420);
  await form();
  await expect(page.locator(".dos100-test-target")).toContainText("Dread Voice · Corporal Hayes");
  await expect(page.locator("[data-response-source]")).toHaveText("Spellcasting (INT) · 41 / 70 · 2 DoS · Damage 17 · On Failure · Poisoned");
  await expect(page.locator("[data-response-base]")).toHaveText("60TN");
  await expect(page.locator("[data-response-notes] li")).toHaveText(["Iron Nerve · Against fear+10", "Eagle Eye · Visual"]);
  const nerve = page.getByRole("checkbox", { name: "Iron Nerve" });
  await expect(nerve).toBeChecked();
  await expect(nerve).toBeEnabled();
  await expect(page.locator("select[name='using'], select[name='characteristic'], select[name='education']")).toHaveCount(0);
  const roll = page.getByRole("button", { name: "Roll Test" });
  await expect(roll).toBeEnabled();
  await expect(roll.locator("i")).toHaveCount(0);
  // Rolled: what was chosen stands.
  await form({ rolled: true });
  await expect(nerve).toBeChecked();
  await expect(nerve).toBeDisabled();
  await form({ candidates, chosen: null, test: null });
  await expect(page.getByLabel("Responding As")).toHaveValue("");
  await expect(roll).toBeDisabled();
  await form({ test: { tn: null, tip: "", using: one, characteristics: [], educations: [], notes: [] } });
  await expect(page.locator("[data-response-notice]")).toHaveText("Sable-127 has no eligible Test for Courage.");
  await expect(roll).toBeDisabled();
  expect(await overflow(page, "form")).toBeLessThanOrEqual(1);
});

test("Apply Damage: pools before and after, Direct by default, a location to choose, and why nothing applies", async ({ page }) => {
  const state: DefenderState = { shields: [{ id: "s", name: "Harness", integrity: 6, max: 60 }], wounds: 43, woundsMax: 43, temp: 3, locations: [{ key: "torso", label: "Torso", type: "torso", universal: 6, piercing: 6, slashing: 6, bludgeoning: 6, toughness: 5, mythic: 0 }] };
  const form = (draft: Partial<PayloadDraft> = {}, attempt: NamedAttempt | null = null, width = 480) =>
    show(page, "actors/dialogs/apply-payload-damage.hbs", { dialogId: "d", busy: false, view: payloadDamageView({ snapshot, payload, attempt, candidates: [{ key: "s", ref: ref("Sable-127") }], chosen: "s", state, draft: { ...initialPayloadDraft(payload, !attempt), ...draft } }, text) }, "dos100 foundation-dialog", width);
  const pools = page.locator("[data-damage-pool] span");
  const apply = page.getByRole("button", { name: "Apply Damage" });
  await form();
  await expect(page.locator(".dos100-test-target")).toContainText("No Response Assumed");
  await expect(page.locator("[data-damage-rolled]")).toHaveText("Rolled 17 · Pierce 3");
  await expect(pools).toHaveText(["6 → 6 / 60", "3 → 0", "43 → 29 / 43"]);
  await expect(page.getByLabel("Include Damage · No Response Assumed")).toBeChecked();
  await expect(page.getByRole("button", { name: "Direct" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[name='location'], [name='pierce']")).toHaveCount(0);
  await expect(page.locator("[data-damage-breakdown]")).toHaveAttribute("open", "");
  await expect(apply).toBeEnabled();
  await form({ mode: "location" });
  await expect(page.getByLabel("Body Location")).toHaveValue("");
  await expect(page.locator("[data-response-notice]")).toHaveText("Choose a body location.");
  await expect(apply).toBeDisabled();
  await form({ mode: "location", location: "torso" });
  await expect(pools).toHaveText(["6 → 0 / 60", "3 → 0", "43 → 41 / 43"]);
  // After a won opposition it starts excluded, and says why.
  await form({}, tied(), 340);
  await expect(page.getByLabel("Include Damage · Sable-127 Won")).not.toBeChecked();
  await expect(page.locator("[data-response-notice]")).toHaveText("Damage excluded.");
  await expect(pools).toHaveText(["6 → 6 / 60", "3 → 3", "43 → 43 / 43"]);
  await expect(apply).toBeDisabled();
  expect(await overflow(page, "form")).toBeLessThanOrEqual(1);
});
