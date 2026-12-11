import { describe, expect, it } from "vitest";
import type { EnergyShieldsSource } from "./energy-shield.js";
import {
  type ShieldInputs,
  applyShieldPlan,
  isShieldPlan,
  shieldEditPlan,
  shieldInputFailures,
  shieldPlanFailures,
  shieldRoleFailures,
  shieldTransitionPlan,
} from "./energy-shield-plan.js";

const state = (integrity: number, remainingDelay = 0) => ({ integrity, remainingDelay });

// The derived inputs the transition plans below were calculated from.
const inputs: ShieldInputs = {
  basis: "baseline",
  eligible: { p: "exclusive", s: "stackable", x: "exclusive", y: "exclusive", o: "overshieldOnly" },
  figures: { p: [80, 2, 10, 80], s: [25, 2, 10, 25], x: [80, 2, 10, 80], y: [70, 2, 10, 70], o: [9, 0, 0, 9] },
};

describe("transition plans", () => {
  const before: EnergyShieldsSource = { primarySourceId: "p", sources: { p: state(30, 2), s: state(5) } };

  it("writes what changes and expects what it read: the primary, the participants, every source written, and the derived inputs", () => {
    const after: EnergyShieldsSource = { primarySourceId: "x", sources: { s: state(5), x: state(80) } };
    const plan = shieldTransitionPlan("reconcile", before, after, inputs)!;
    expect(plan).toEqual({
      kind: "reconcile",
      expect: { primarySourceId: "p", sourceIds: ["p", "s"], sources: { x: null, p: state(30, 2) }, inputs },
      primarySourceId: "x",
      set: { x: state(80) },
      remove: ["p"],
    });
    expect(shieldTransitionPlan("refresh", before, structuredClone(before), inputs)).toBeNull();
  });

  it("keeps a pool changed meanwhile when the plan doesn't touch it, and refuses one it does", () => {
    const plan = shieldTransitionPlan("reconcile", before, { primarySourceId: "p", sources: { ...before.sources, o: state(9) } }, inputs)!;
    const damaged: EnergyShieldsSource = { primarySourceId: "p", sources: { p: state(12, 2), s: state(5) } };
    expect(shieldPlanFailures(plan, damaged)).toEqual([]);
    expect(applyShieldPlan(plan, damaged)).toEqual({ primarySourceId: "p", sources: { p: state(12, 2), s: state(5), o: state(9) } });
    const refresh = shieldTransitionPlan("refresh", before, { primarySourceId: "p", sources: { p: state(80), s: state(5) } }, inputs)!;
    expect(shieldPlanFailures(refresh, damaged)).toEqual(["p.integrity has changed"]);
  });

  it("refuses a plan whose primary or participants changed: two clients can't both switch from the same primary", () => {
    const toX = shieldTransitionPlan("reconcile", before, { primarySourceId: "x", sources: { s: state(5), x: state(80) } }, inputs)!;
    const toY = shieldTransitionPlan("reconcile", before, { primarySourceId: "y", sources: { s: state(5), y: state(70) } }, inputs)!;
    const afterX = applyShieldPlan(toX, before);
    expect(shieldPlanFailures(toY, afterX)).toEqual(["the primary has changed", "the participating sources have changed", "p no longer participates"]);
    const added: EnergyShieldsSource = { ...before, sources: { ...before.sources, o: state(1) } };
    expect(shieldPlanFailures(toX, added)).toEqual(["the participating sources have changed"]);
  });
});

describe("derived inputs", () => {
  const stage: ShieldInputs = { basis: "stage", eligible: { p: "exclusive", b: "stackable" }, figures: { p: [100, 10], b: [25, 5] } };

  it("hold when the snapshot is the same, whatever the key order", () => {
    expect(shieldInputFailures(stage, { basis: "stage", eligible: { b: "stackable", p: "exclusive" }, figures: { b: [25, 5], p: [100, 10] } })).toEqual([]);
  });

  it("don't hold when only a resolved figure changed (a booster moved into a Container), with every pool the same", () => {
    expect(shieldInputFailures(stage, { ...stage, figures: { ...stage.figures, p: [80, 10] } })).toEqual(["the resolved figures have changed"]);
    expect(shieldInputFailures(stage, { ...stage, figures: { ...stage.figures, p: [100, 0] } })).toEqual(["the resolved figures have changed"]);
  });

  it("don't hold when an eligible source left, arrived or changed policy, or the Actor isn't prepared", () => {
    expect(shieldInputFailures(stage, { ...stage, eligible: { p: "exclusive" } })).toEqual(["the eligible sources have changed"]);
    expect(shieldInputFailures(stage, { ...stage, eligible: { ...stage.eligible, x: "exclusive" } })).toEqual(["the eligible sources have changed"]);
    expect(shieldInputFailures(stage, { ...stage, eligible: { ...stage.eligible, b: "overshieldOnly" } })).toEqual(["the eligible sources have changed"]);
    expect(shieldInputFailures(stage, null)).toEqual(["the Actor isn't prepared"]);
  });
});

describe("roles left by a plan", () => {
  const before: EnergyShieldsSource = { primarySourceId: "p", sources: { p: state(30), s: state(5) } };

  it("a selection of a source no longer eligible (deleted while queued) is refused, though it needed no pool to change", () => {
    const select = shieldTransitionPlan("select", before, { primarySourceId: "x", sources: { s: state(5), x: state(80) } }, inputs)!;
    expect(shieldPlanFailures(select, before)).toEqual([]);
    const after = applyShieldPlan(select, before);
    expect(shieldRoleFailures(select, before, after, inputs.eligible)).toEqual([]);
    const eligible = Object.fromEntries(Object.entries(inputs.eligible).filter(([id]) => id !== "x"));
    expect(shieldRoleFailures(select, before, after, eligible)).toEqual(["x can't be the primary"]);
  });

  it("refuses an Overshield that can't be one, and checks every participant of a plan made from the inputs", () => {
    const plan = shieldTransitionPlan("reconcile", before, { primarySourceId: "p", sources: { p: state(30), s: state(5), o: state(9) } }, inputs)!;
    const after = applyShieldPlan(plan, before);
    expect(shieldRoleFailures(plan, before, after, { ...inputs.eligible, o: "exclusive" })).toEqual(["o can't be an Overshield"]);
    expect(shieldRoleFailures(plan, before, after, { o: "overshieldOnly" })).toEqual(["p can't be the primary", "s can't be an Overshield"]);
  });

  it("leaves an ordinary pool edit narrowly scoped: only what it starts or selects is checked", () => {
    const edit = shieldEditPlan("p", [{ itemId: "s", field: "integrity", from: 5, to: 4 }]) as Exclude<ReturnType<typeof shieldEditPlan>, "invalid" | null>;
    expect(shieldRoleFailures(edit, before, applyShieldPlan(edit, before), {})).toEqual([]);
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

  it("joins a changed selection, dropping edits to a source the selection removes, and keeps its inputs", () => {
    const selection = shieldTransitionPlan("select", shown, { primarySourceId: "x", sources: { o: state(5, 1), x: state(60) } }, inputs);
    const plan = shieldEditPlan("p", [
      { itemId: "p", field: "integrity", from: 30, to: 1 },
      { itemId: "o", field: "integrity", from: 5, to: 2 },
    ], selection) as Exclude<ReturnType<typeof shieldEditPlan>, "invalid" | null>;
    expect(plan.primarySourceId).toBe("x");
    expect(plan.set).toEqual({ x: state(60), o: { integrity: 2 } });
    expect(plan.expect.sources).toEqual({ x: null, p: state(30, 2), o: { integrity: 5 } });
    expect(plan.expect.inputs).toEqual(inputs);
    expect(applyShieldPlan(plan, shown)).toEqual({ primarySourceId: "x", sources: { o: state(2, 1), x: state(60) } });
  });
});

describe("request validation", () => {
  it("accepts a plan's shape and refuses anything else", () => {
    const plan = shieldTransitionPlan("reconcile", { primarySourceId: null, sources: {} }, { primarySourceId: "x", sources: { x: state(1) } }, inputs)!;
    expect(isShieldPlan(JSON.parse(JSON.stringify(plan)))).toBe(true);
    expect(isShieldPlan({ ...plan, kind: "nuke" })).toBe(false);
    expect(isShieldPlan({ ...plan, set: { x: { integrity: -1 } } })).toBe(false);
    expect(isShieldPlan({ ...plan, set: { x: { hp: 1 } } })).toBe(false);
    expect(isShieldPlan({ ...plan, remove: [""] })).toBe(false);
    expect(isShieldPlan({ ...plan, expect: { ...plan.expect, inputs: { ...inputs, basis: "everything" } } })).toBe(false);
    expect(isShieldPlan({ ...plan, expect: { ...plan.expect, inputs: { ...inputs, eligible: { x: "huge" } } } })).toBe(false);
    expect(isShieldPlan({ ...plan, expect: { ...plan.expect, inputs: { ...inputs, figures: { x: ["80"] } } } })).toBe(false);
    expect(isShieldPlan(null)).toBe(false);
  });
});
