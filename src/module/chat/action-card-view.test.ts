import { describe, expect, it } from "vitest";
import type { FinalArea, Landing } from "../execution/area-use.js";
import type { DerivationText } from "../derivation/labels.js";
import { type Dice, type PlannedAttack, executeAttacks } from "../execution/attack-execution.js";
import { DEFAULT_CRITICAL } from "../execution/attack-resolution.js";
import { type ActionCardMeta, type DeliveryLine, attackCardView, audienceSplit, deliverySummary, publicHidden, withheldCardView, withoutTargets } from "./action-card-view.js";

const landing = (test: number) => ({ test, hit: 1, succeeded: true, area: { kind: "radii", blast: 6, kill: 2, sector: null }, damage: 20 }) as unknown as Landing;
const area = (test: number, ids: string[]): FinalArea => ({
  landing: landing(test),
  placement: { origin: { x: 0, y: 0 }, direction: 0 },
  recipients: ids.map((id) => ({ id, zone: "blast", distance: 3, amount: 20 })),
});
const line = (recipient: string | null): DeliveryLine => ({ name: "Burning", detail: `Hit · ${recipient}`, state: "applied", stateLabel: "Applied", recipient });

describe("a card's delivered Effects", () => {
  const traced = (extra: Partial<DeliveryLine> = {}): DeliveryLine => ({ name: "Traced", detail: "On Hit", state: "pending", stateLabel: "Pending", definition: "traced|1 round", ...extra });

  it("names an identical delivery once, in the order first seen", () => {
    const burning = traced({ name: "Burning", definition: "burning" });
    expect(deliverySummary([traced(), burning, traced()])).toEqual([traced(), burning]);
  });

  it("keeps deliveries apart that differ in trigger, state, recipient or definition", () => {
    const lines = [traced(), traced({ detail: "On Critical" }), traced({ state: "applied", stateLabel: "Applied", recipient: "a" }), traced({ state: "applied", stateLabel: "Applied", recipient: "b" }), traced({ definition: "traced|3 rounds" })];
    expect(deliverySummary(lines)).toEqual(lines);
  });
});

describe("audienceSplit", () => {
  it("leaves hidden recipients off a public card and gives the GMs only those", () => {
    const areas = [area(1, ["grunt", "sniper"]), area(2, ["grunt"])];
    const split = audienceSplit(areas, [line("grunt"), line("sniper"), line("user"), line(null)], new Set(["sniper"]));
    expect(split.areas.map((a) => a.recipients.map((r) => r.id))).toEqual([["grunt"], ["grunt"]]);
    expect(split.deliveries.map((d) => d.recipient)).toEqual(["grunt", "user", null]);
    expect(split.withheld).toEqual({ areas: [{ ...areas[0], recipients: [areas[0]!.recipients[1]] }], deliveries: [line("sniper")] });
    // The public card's JSON never mentions the hidden token.
    expect(JSON.stringify({ areas: split.areas, deliveries: split.deliveries })).not.toContain("sniper");
  });

  it("keeps a directly targeted hidden token out of a public card's rows and firing order", async () => {
    // A GM fires twice: at the Grunt, then at the hidden Sniper.
    const math = { contributions: [{ label: "WFR", value: 60 }], ordinary: 60, target: 60, calledPenalty: 0, blocked: null, damage: "full" as const, automatic: false };
    const round = { position: 1, name: "FMJ", standard: true, damage: { count: 1, die: "d10" as const, base: 4, pierce: 2, specialDamage: 0, types: [] }, homing: false, diceMinimum: null, outcomes: [] };
    const shot = (index: number, id: string, name: string): PlannedAttack => ({ index, group: 0, target: { id, name, img: null }, distance: 30, manualDistance: false, calledLocation: null, math, rounds: [round] });
    const dice: Dice = { d100: async () => 20, damage: async (count) => Array.from({ length: count }, () => 5) };
    const execution = await executeAttacks([shot(0, "grunt", "Grunt"), shot(1, "sniper", "Sniper")], { critical: DEFAULT_CRITICAL, characteristicModifier: 4, rollOnMiss: true, earlyHalves: 0, drop: null }, dice);
    const text = { localize: (k: string) => k, format: (k: string, d?: Record<string, string>) => `${k}(${Object.values(d ?? {}).join("|")})`, number: (n: number) => String(n) } as DerivationText;
    const meta: ActionCardMeta = { source: "Rifle", actionName: "Fire", typeLabel: "Ranged", testLabel: null, modeLabel: null, timeLabel: "Half", rangeLabel: null, standard: null, resources: [], deliveries: [], effectNotes: [], footnotes: [], details: [], notes: [] };
    const view = attackCardView(meta, withoutTargets(execution, new Set(["sniper"])), 2, text);
    // Both rolls stand; the Sniper is never named or measured.
    expect(view.groups.flatMap((g) => g.rows)).toHaveLength(2);
    expect(JSON.stringify(view)).not.toContain("Sniper");
    expect(JSON.stringify(attackCardView(meta, execution, 2, text))).toContain("Sniper");
    expect(withoutTargets(execution, new Set())).toBe(execution);
    // The GMs' companion names the withheld Test.
    expect(withheldCardView(meta, [], [], text, ["Test 2 · Sniper"]).notes).toEqual(["Test 2 · Sniper"]);
    // A called location on the hidden target is left off too.
    const called = { ...execution, rows: execution.rows.map((r) => ({ ...r, calledLocation: "Left Wing", calledKey: "wing" })) };
    const shown = withoutTargets(called, new Set(["sniper"])).rows;
    expect(shown.map((r) => [r.calledLocation, r.calledKey ?? null])).toEqual([["Left Wing", "wing"], [null, null]]);
  });

  it("withholds from a retried public card every token hidden at freeze or hidden since, and nothing from a private one", () => {
    const refs = new Map([["grunt", { tokenUuid: "S.T.grunt" }], ["sniper", { tokenUuid: "S.T.sniper" }]]);
    // Visible at freeze, hidden before the retried post: withheld now.
    expect([...publicHidden("public", [], refs, (uuid) => uuid === "S.T.sniper")]).toEqual(["sniper"]);
    // Hidden at freeze, revealed before the retry: still withheld.
    expect([...publicHidden("public", ["sniper"], refs, () => false)]).toEqual(["sniper"]);
    expect([...publicHidden("gm", ["sniper"], refs, () => true)]).toEqual([]);
  });

  it("withholds nothing from an audience that may see everything", () => {
    const areas = [area(1, ["grunt", "sniper"])];
    expect(audienceSplit(areas, [line("sniper")], new Set())).toEqual({ areas, deliveries: [line("sniper")], withheld: null });
    expect(audienceSplit(null, [], new Set(["sniper"]))).toEqual({ areas: [], deliveries: [], withheld: null });
  });
});
