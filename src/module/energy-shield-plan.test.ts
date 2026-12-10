import { describe, expect, it } from "vitest";
import type { EnergyShieldsSource } from "./energy-shield.js";
import { applyShieldPlan, isShieldPlan, shieldEditPlan, shieldPlanFailures, shieldTransitionPlan } from "./energy-shield-plan.js";

const state = (integrity: number, remainingDelay = 0) => ({ integrity, remainingDelay });

describe("transition plans", () => {
  const before: EnergyShieldsSource = { primarySourceId: "p", sources: { p: state(30, 2), s: state(5) } };

  it("writes what changes and expects what it read: the primary, the participants, and every source written", () => {
    const after: EnergyShieldsSource = { primarySourceId: "x", sources: { s: state(5), x: state(80) } };
    const plan = shieldTransitionPlan("reconcile", before, after)!;
    expect(plan).toEqual({
      kind: "reconcile",
      expect: { primarySourceId: "p", sourceIds: ["p", "s"], sources: { x: null, p: state(30, 2) } },
      primarySourceId: "x",
      set: { x: state(80) },
      remove: ["p"],
    });
    expect(shieldTransitionPlan("refresh", before, structuredClone(before))).toBeNull();
  });

  it("keeps a pool changed meanwhile when the plan doesn't touch it, and refuses one it does", () => {
    const plan = shieldTransitionPlan("reconcile", before, { primarySourceId: "p", sources: { ...before.sources, o: state(9) } })!;
    const damaged: EnergyShieldsSource = { primarySourceId: "p", sources: { p: state(12, 2), s: state(5) } };
    expect(shieldPlanFailures(plan, damaged)).toEqual([]);
    expect(applyShieldPlan(plan, damaged)).toEqual({ primarySourceId: "p", sources: { p: state(12, 2), s: state(5), o: state(9) } });
    const refresh = shieldTransitionPlan("refresh", before, { primarySourceId: "p", sources: { p: state(80), s: state(5) } })!;
    expect(shieldPlanFailures(refresh, damaged)).toEqual(["p.integrity has changed"]);
  });

  it("refuses a plan whose primary or participants changed: two clients can't both switch from the same primary", () => {
    const toX = shieldTransitionPlan("reconcile", before, { primarySourceId: "x", sources: { s: state(5), x: state(80) } })!;
    const toY = shieldTransitionPlan("reconcile", before, { primarySourceId: "y", sources: { s: state(5), y: state(70) } })!;
    const afterX = applyShieldPlan(toX, before);
    expect(shieldPlanFailures(toY, afterX)).toEqual(["the primary has changed", "the participating sources have changed", "p no longer participates"]);
    const added: EnergyShieldsSource = { ...before, sources: { ...before.sources, o: state(1) } };
    expect(shieldPlanFailures(toX, added)).toEqual(["the participating sources have changed"]);
  });
});

describe("manual edit plans", () => {
  const shown: EnergyShieldsSource = { primarySourceId: "p", sources: { p: state(30, 2), o: state(5, 1) } };

  it("writes only the edited fields, each expecting the value shown, and expects the primary shown", () => {
    const plan = shieldEditPlan("p", [
      { itemId: "o", field: "remainingDelay", from: 1, to: 0 },
      { itemId: "p", field: "integrity", from: 30, to: 30 },
    ]);
    expect(plan).toEqual({ kind: "adjust", expect: { primarySourceId: "p", sources: { o: { remainingDelay: 1 } } }, set: { o: { remainingDelay: 0 } }, remove: [] });
    // A refresh meanwhile refilled the untouched pool: kept, no conflict.
    const refreshed: EnergyShieldsSource = { primarySourceId: "p", sources: { p: state(80), o: state(5, 1) } };
    const edit = plan as Exclude<typeof plan, "invalid" | null>;
    expect(shieldPlanFailures(edit, refreshed)).toEqual([]);
    expect(applyShieldPlan(edit, refreshed)).toEqual({ primarySourceId: "p", sources: { p: state(80), o: state(5, 0) } });
  });

  it("conflicts when the edited field, the source's participation or the primary changed", () => {
    const plan = shieldEditPlan("p", [{ itemId: "p", field: "integrity", from: 30, to: 10 }]) as Exclude<ReturnType<typeof shieldEditPlan>, "invalid" | null>;
    expect(shieldPlanFailures(plan, { ...shown, sources: { ...shown.sources, p: state(80, 2) } })).toEqual(["p.integrity has changed"]);
    // The other field changing is no conflict.
    expect(shieldPlanFailures(plan, { ...shown, sources: { ...shown.sources, p: state(30, 0) } })).toEqual([]);
    expect(shieldPlanFailures(plan, { primarySourceId: "o", sources: { o: state(5, 1) } })).toEqual(["the primary has changed", "p no longer participates"]);
  });

  it("is nothing for no change, and invalid for a value that isn't whole and nonnegative", () => {
    expect(shieldEditPlan("p", [])).toBeNull();
    expect(shieldEditPlan("p", [{ itemId: "p", field: "integrity", from: 30, to: -1 }])).toBe("invalid");
    expect(shieldEditPlan("p", [{ itemId: "p", field: "remainingDelay", from: 2, to: 1.5 }])).toBe("invalid");
  });

  it("joins a changed selection, dropping edits to a source the selection removes", () => {
    const selection = shieldTransitionPlan("select", shown, { primarySourceId: "x", sources: { o: state(5, 1), x: state(60) } });
    const plan = shieldEditPlan("p", [
      { itemId: "p", field: "integrity", from: 30, to: 1 },
      { itemId: "o", field: "integrity", from: 5, to: 2 },
    ], selection) as Exclude<ReturnType<typeof shieldEditPlan>, "invalid" | null>;
    expect(plan.primarySourceId).toBe("x");
    expect(plan.set).toEqual({ x: state(60), o: { integrity: 2 } });
    expect(plan.expect.sources).toEqual({ x: null, p: state(30, 2), o: { integrity: 5 } });
    expect(applyShieldPlan(plan, shown)).toEqual({ primarySourceId: "x", sources: { o: state(2, 1), x: state(60) } });
  });
});

describe("request validation", () => {
  it("accepts a plan's shape and refuses anything else", () => {
    const plan = shieldTransitionPlan("reconcile", { primarySourceId: null, sources: {} }, { primarySourceId: "x", sources: { x: state(1) } });
    expect(isShieldPlan(JSON.parse(JSON.stringify(plan)))).toBe(true);
    expect(isShieldPlan({ ...plan, kind: "nuke" })).toBe(false);
    expect(isShieldPlan({ ...plan, set: { x: { integrity: -1 } } })).toBe(false);
    expect(isShieldPlan({ ...plan, set: { x: { hp: 1 } } })).toBe(false);
    expect(isShieldPlan({ ...plan, remove: [""] })).toBe(false);
    expect(isShieldPlan(null)).toBe(false);
  });
});
