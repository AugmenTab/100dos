import { describe, expect, it } from "vitest";
import type { DerivationText } from "../derivation/labels.js";
import { SABLE, autoSnapshot, method, sable, scriptedDice } from "../execution/response-test-fixtures.js";
import { initialDrafts, rollResponses, rowFacts } from "../execution/responses.js";
import { type ResponseCardFlag, responseCardView, responseSource } from "./response-card-view.js";

const text = { localize: (k: string) => k, format: (k: string, d?: Record<string, string>) => `${k}(${Object.values(d ?? {}).join("|")})`, number: (n: number) => String(n) } as DerivationText;

async function flag(evade = method("evade", 74)): Promise<ResponseCardFlag> {
  const snapshot = autoSnapshot();
  const defender = sable();
  // Sable leaves #3 unopposed and evades the rest; #4 is a critical hit.
  const drafts = initialDrafts(snapshot, defender, "evade").map((d) => (d.test === 3 ? { ...d, selected: false } : d.test === 4 ? { ...d, location: "head" } : d));
  const rows = await rollResponses(snapshot, drafts.map((d) => rowFacts(snapshot, d, defender)), drafts, new Map([["evade", evade]]), 0, scriptedDice([10, 50, 40, 99]));
  return { version: 1, id: "r1", source: responseSource("m1", snapshot), defender: defender.ref, mode: "public", situational: 0, names: { [SABLE]: "Sable-127" }, rows };
}

describe("the response card's view", () => {
  it("lists attempts with arithmetic, keeps the unopposed hit and what remains", async () => {
    const view = responseCardView(await flag(), 5, "Public", text);
    expect(view.title).toBe("DOS100.response.card.titleMany(Evade|4)");
    expect(view.hero).toBe("DOS100.response.card.heroEvade(AGI|AGI)");
    expect(view.rows.map((r) => r.index)).toEqual([1, 4, 6, 9]);
    expect(view.rows.map((r) => r.tn.text)).toEqual(["74", "64", "54", "44"]);
    // #1 evaded (10 vs 74, 6 DoS against 3); #4 a critical hit no ordinary success opposes.
    expect(view.rows[0]!.result).toBe("DOS100.response.card.outcome.evaded · DOS100.response.card.test.success");
    expect(view.rows[1]!.why).toBe("DOS100.response.card.why.criticalHit");
    expect(view.rows[0]!.lines[0]).toBe("DOS100.response.card.arithmetic · 74 +0 +0 +0 = 74");
    expect(view.unopposed).toEqual(["DOS100.response.card.unopposedItem(3|21)"]);
    // Only Sable's own misses: the Marine's (#5, #7) stay on their own path.
    expect(view.missed).toBe("DOS100.response.card.missed(#2, #8)");
    expect(view.remain).toBe("DOS100.response.card.remain(4|#3, #4, #6, #9)");
    expect(view.incoming.map((i) => i.label)).toEqual(["#3 · Left Arm", "#4 · Head", "#6 · Torso", "#9 · Head"]);
  });

  it("reads a won resistance as the success it is, though its damage lands", async () => {
    const f = await flag();
    const [first] = f.rows;
    const view = responseCardView({ ...f, rows: [{ ...first!, outcome: "resisted", lands: true }, { ...first!, outcome: "unresisted", lands: true }] }, 5, "Public", text);
    expect(view.rows.map((r) => r.outcome)).toEqual(["success", "failure"]);
  });

  it("names each applied Conditional's source and value in the arithmetic and the target number's tooltip", async () => {
    const chosen = [{ label: "Quick", value: 10, key: "quick:a", itemId: "quick" }];
    const [first] = responseCardView(JSON.parse(JSON.stringify(await flag({ ...method("evade", 74), conditionals: chosen }))) as ResponseCardFlag, 5, "Public", text).rows;
    expect(first!.lines[0]).toBe("DOS100.response.card.arithmetic · 74 +0 +0 +0 · Quick +10 = 84");
    expect(first!.tn.text).toBe("84");
    expect(first!.tn.tip).toMatch(/Quick.*\+10/);
  });
});
