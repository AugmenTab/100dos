import { describe, expect, it, vi } from "vitest";
import { type HealingPorts, type HealingRow, type Wounds, healingAmount, healingView, planHealing, rolledHealing, runHealing } from "./apply-healing.js";
import type { RecipientRef, ResolutionSnapshot, RolledPayload } from "./resolution.js";

const ref = (id: string): RecipientRef => ({ tokenUuid: `Scene.s.Token.${id}`, actorUuid: `Actor.${id}`, name: id });
const wounded = (id: string, value: number, max: number | null) => ({ ref: ref(id), wounds: { value, max } });
const rolled: RolledPayload = { state: "rolled", kind: "healing", formula: "1D10 + 2", original: null, total: 12, dice: [10], die: "d10", base: 2, pierce: 0, types: [], specialDamage: 0 };
const snapshot = { shooter: { ...ref("medic"), name: "Corporal Hayes" }, source: { itemName: "Medkit", actionName: "Treat Wounds" }, payload: rolled } as unknown as ResolutionSnapshot;
const text = { localize: (key: string) => key.split(".").at(-1)!, format: (key: string, data: Record<string, unknown> = {}) => `${key.split(".").at(-1)} ${Object.values(data).join(" ")}`, number: String };
const steps = (rows: HealingRow[]) => rows.map((r) => ("gain" in r ? [r.from, r.to, r.gain] : null));

describe("healing arithmetic", () => {
  it("restores the shared roll up to each recipient's own maximum, from below 0, and never lowers one over it", () => {
    const party = [wounded("a", 43, 58), wounded("b", 17, 22), wounded("c", 24, 24), wounded("d", -5, 40), wounded("e", 30, 24)];
    expect(steps(planHealing(12, party))).toEqual([[43, 55, 12], [17, 22, 5], [24, 24, 0], [-5, 7, 12], [30, 30, 0]]);
    // No maximum, or no longer readable: nothing is assumed.
    expect(steps(planHealing(12, [wounded("f", 3, null), { ref: ref("g"), wounds: null }]))).toEqual([null, null]);
  });

  it("accepts only nonnegative whole amounts", () => {
    expect(["12", " 0 ", "", "-1", "1.5", "1e3", "1d10", "99999999999999999999"].map(healingAmount)).toEqual([12, 0, null, null, null, null, null, null]);
  });

  it("offers application only for a healing roll that happened, a rolled zero included", () => {
    const of = (payload: ResolutionSnapshot["payload"]) => rolledHealing({ ...snapshot, payload } as ResolutionSnapshot);
    expect(of({ ...rolled, total: 0 })?.total).toBe(0);
    expect([of({ ...rolled, kind: "damage" }), of({ state: "withheld", kind: "healing" }), of(null), of(undefined)]).toEqual([null, null, null, null]);
  });
});

describe("the Apply Healing form", () => {
  const view = (draft: string, recipients = [wounded("Vale", 43, 58), wounded("Okoro", 24, 24)], omitted = 0) => healingView({ snapshot, payload: rolled, draft, recipients, omitted }, text);

  it("shows who used what, the original total, and each recipient's projection", () => {
    expect(view("12")).toEqual({
      eyebrow: "Corporal Hayes · Medkit",
      context: "context Treat Wounds 12",
      amount: "12",
      invalid: false,
      canReset: false,
      rows: [{ name: "Vale", change: "43 → 55 / 58", gain: "+12" }, { name: "Okoro", change: "24 → 24 / 24", gain: "+0" }],
      hint: null,
      canApply: true,
    });
  });

  it("refuses an invalid or wholly ineffective amount, and says when someone was left out", () => {
    expect(view("x")).toMatchObject({ invalid: true, canReset: true, canApply: false, hint: "invalid", rows: [{ change: "43 → 43 / 58" }, {}] });
    expect(view("0")).toMatchObject({ canApply: false, hint: "ineffective" });
    expect(view("12", [wounded("Okoro", 24, 24)], 2)).toMatchObject({ canApply: false, hint: "ineffective omitted 2" });
  });
});

describe("applying healing", () => {
  function world(state: Record<string, Wounds | null>, refuse: string[] = []) {
    const write = vi.fn(async (r: RecipientRef, from: number, to: number) => {
      if (refuse.includes(r.name)) return false;
      expect(state[r.name]!.value).toBe(from);
      state[r.name] = { ...state[r.name]!, value: to };
      return true;
    });
    const ports: HealingPorts = { read: (r) => state[r.name] ?? null, lane: (_r, fn) => fn(), write };
    return { state, ports, write };
  }
  const party = () => ({ a: { value: 43, max: 58 }, b: { value: 17, max: 22 }, c: { value: 24, max: 24 } });
  const review = (state: Record<string, Wounds | null>) => planHealing(12, Object.entries(state).map(([id, wounds]) => ({ ref: ref(id), wounds })));

  it("writes each recipient's gain once, and nothing for one already full", async () => {
    const w = world(party());
    expect(await runHealing(12, review(w.state), w.ports)).toEqual({ outcome: "applied", healed: ["a", "b"], failed: [] });
    expect(w.write).toHaveBeenCalledTimes(2);
    expect(w.state).toEqual({ a: { value: 55, max: 58 }, b: { value: 22, max: 22 }, c: { value: 24, max: 24 } });
  });

  it("writes nothing at all when any recipient changed or is gone since the review", async () => {
    const changed = world(party());
    const reviewed = review(changed.state);
    changed.state.b = { value: 16, max: 22 };
    expect((await runHealing(12, reviewed, changed.ports)).outcome).toBe("stale");
    changed.state.b = null;
    expect((await runHealing(12, reviewed, changed.ports)).outcome).toBe("stale");
    expect(changed.write).not.toHaveBeenCalled();
  });

  it("reports a failure beside what was written, without replaying it", async () => {
    const w = world(party(), ["a"]);
    expect(await runHealing(12, review(w.state), w.ports)).toEqual({ outcome: "partial", healed: ["b"], failed: ["a"] });
    expect(w.write).toHaveBeenCalledTimes(2);
    const none = world({ a: { value: 43, max: 58 } }, ["a"]);
    expect((await runHealing(12, review(none.state), none.ports)).outcome).toBe("failed");
  });
});
