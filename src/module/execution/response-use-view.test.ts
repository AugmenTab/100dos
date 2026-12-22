import { describe, expect, it } from "vitest";
import type { DerivationText } from "../derivation/labels.js";
import { MARINE, SABLE, autoSnapshot, method, sable } from "./response-test-fixtures.js";
import { type DisplayMethod, type ResponseViewInput, responseView } from "./response-use-view.js";
import { initialDrafts } from "./responses.js";

const text = { localize: (k: string) => k, format: (k: string, d?: Record<string, string>) => `${k}(${Object.values(d ?? {}).join("|")})`, number: (n: number) => String(n) } as DerivationText;

const evade: DisplayMethod = { ...method("evade", 74), short: "AGI" };
const parry: DisplayMethod = { ...method("parry", 65), short: "WFM" };

function input(patch: Partial<ResponseViewInput> = {}): ResponseViewInput {
  const snapshot = autoSnapshot();
  const defender = sable();
  return {
    snapshot,
    defenders: snapshot.recipients.map((ref) => ({ ref, label: ref.name })),
    defender,
    methods: [evade],
    drafts: initialDrafts(snapshot, defender, "evade"),
    notes: [],
    situational: 0,
    open: null,
    mode: "public",
    modeOptions: [{ value: "public", label: "Public" }],
    testUsing: null,
    educations: null,
    ...patch,
  };
}

describe("the response dialog's view", () => {
  it("lists every executed Test in firing order with its result, location and the Evade TN of selected rows", () => {
    const view = responseView(input(), text);
    expect(view.title).toBe("DOS100.response.title.evadeRanged");
    expect(view.rows.map((r) => r.test)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(view.rows.map((r) => r.result.kind)).toEqual(["hit", "miss", "hit", "crit", "miss", "hit", "hit", "miss", "hit"]);
    // Penalties walk the selected rows only: #1 74, #3 64, #4 54, #6 44, #9 34.
    expect(view.rows.map((r) => r.tn?.text ?? null)).toEqual(["74", null, "64", "54", null, "44", null, null, "34"]);
    expect(view.rows[1]!.location.possible).toBe(true);
    expect(view.rows[6]!.target).toBe("Marine");
    expect(view.rows[0]!.round).toMatchObject({ abbr: "STD" });
    expect(view.rows[4]!.round).toMatchObject({ abbr: "SLAP", title: "Saboted Light Armor Penetrator" });
    expect(view.count).toBe("DOS100.response.count(5|9)");
    expect(view.canRoll).toBe(true);
    // The critical hit's location is a choice: it says so, and needs a Critical Success.
    expect(view.notices).toContain("DOS100.response.notice.location(4)");
    expect(view.notices).toContain("DOS100.response.notice.critical(4)");
    expect(view.scenarios.map((s) => s.shield?.value)).toEqual([10, 0, 10]);
  });

  it("disables Roll with nothing selected, and when a selected method doesn't resolve", () => {
    const base = input();
    expect(responseView({ ...base, drafts: base.drafts.map((d) => ({ ...d, selected: false })) }, text)).toMatchObject({ canRoll: false, count: "DOS100.response.count(0|9)" });
    expect(responseView({ ...base, methods: [{ ...evade, value: null }] }, text).canRoll).toBe(false);
  });

  it("shows a Parry TN range and a response picker when both methods are legal", () => {
    const base = input({ methods: [evade, parry] });
    const drafts = base.drafts.map((d) => ({ ...d, method: d.test === 1 ? "parry" : d.test === 3 ? "parry" : "evade" }));
    const view = responseView({ ...base, drafts }, text);
    expect(view.picker).toBe(true);
    expect(view.columns.round).toBe("DOS100.response.columns.response");
    // #3's Parry follows an unresolved Parry: 55–65.
    expect(view.rows[2]!.tn).toMatchObject({ text: "55–65", range: true });
    expect(view.bulk?.options[0]).toMatchObject({ value: "mixed", disabled: true, selected: true });
    expect(view.count).toBe("DOS100.response.countMixed(5|9|3|2)");
    expect(view.ruleKey).toBe("DOS100.response.ruleMixed");
  });

  it("expands a row with its corrections and marks a redirected, adjusted attack", () => {
    const base = input({ open: 7 });
    const drafts = base.drafts.map((d) => (d.test === 7 ? { ...d, selected: true, target: SABLE, attackModifier: -10 } : d));
    const view = responseView({ ...base, drafts }, text);
    const row = view.rows[6]!;
    expect(row).toMatchObject({ redirected: true, target: "Sable-127", result: { kind: "miss", adjusted: true } });
    expect(row.expansion?.targets.find((t) => t.selected)?.value).toBe(SABLE);
    expect(row.expansion?.lines[0]).toBe("DOS100.response.originalTarget(Marine)");
    expect(row.expansion?.lines[1]).toBe("DOS100.response.rollLine(48|55|45)");
    expect(view.notices).toContain("DOS100.response.notice.adjusted");
    // Left on the Marine, a selected #7 is "another target".
    const other = responseView({ ...base, drafts: base.drafts.map((d) => (d.test === 7 ? { ...d, selected: true, target: MARINE } : d)) }, text);
    expect(other.notices).toContain("DOS100.response.notice.otherTarget(1|Sable-127)");
  });
});
