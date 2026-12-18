import { describe, expect, it } from "vitest";
import type { EnergyShieldGrant, EnergyShieldsSource } from "./energy-shield.js";
import type { EligibleShieldSource } from "./derivation/energy-shields.js";
import {
  type ShieldPlanningInput,
  promotionCandidate,
  reconcileShields,
  refreshShields,
  refreshesAt,
  selectPrimaryShield,
  shieldDecision,
  shieldStateDiff,
  shieldStateError,
} from "./energy-shield-lifecycle.js";

const source = (itemId: string, stacking: EnergyShieldGrant["stacking"], integrity: number): EligibleShieldSource => ({
  itemId,
  name: itemId,
  img: "",
  grant: { stacking, integrity, rechargeDelay: 1, rechargeRate: 5 },
});

// A flat +20 Actor-wide shield Change, as prospectivePrimaryStatistics
// would resolve it.
const plusTwenty = (s: EligibleShieldSource) => s.grant.integrity + 20;

function input(state: EnergyShieldsSource, eligible: EligibleShieldSource[], introduced: string[] = [], primaryMaximum = plusTwenty): ShieldPlanningInput {
  return { state, eligible, introduced: new Set(introduced), primaryMaximum };
}

const none: EnergyShieldsSource = { primarySourceId: null, sources: {} };

describe("initial selection", () => {
  it("selects a single introduced primary-capable source, at its resolved maximum and no delay", () => {
    expect(reconcileShields(input(none, [source("x", "exclusive", 80)], ["x"]))).toEqual({ primarySourceId: "x", sources: { x: { integrity: 100, remainingDelay: 0 } } });
    expect(reconcileShields(input(none, [source("s", "stackable", 25)], ["s"]))).toEqual({ primarySourceId: "s", sources: { s: { integrity: 45, remainingDelay: 0 } } });
  });

  it("never makes an Overshield-only source primary, but it still protects", () => {
    expect(reconcileShields(input(none, [source("o", "overshieldOnly", 50)], ["o"]))).toEqual({ primarySourceId: null, sources: { o: { integrity: 50, remainingDelay: 0 } } });
  });

  it("asks rather than picking by order when several candidates arrive together", () => {
    const both = input(none, [source("b", "exclusive", 60), source("a", "exclusive", 80)], ["a", "b"]);
    expect(shieldDecision(both)).toMatchObject({ kind: "choose", candidates: [{ itemId: "a" }, { itemId: "b" }] });
    expect(reconcileShields(both, { primary: "b" }).primarySourceId).toBe("b");
    // Declining picks nothing among exclusive sources.
    expect(reconcileShields(both, { primary: null })).toEqual(none);
    // An exclusive and a stackable together: also a choice; declining
    // takes the stackable one.
    const mixed = input(none, [source("x", "exclusive", 60), source("s", "stackable", 25)], ["x", "s"]);
    expect(shieldDecision(mixed)?.kind).toBe("choose");
    expect(reconcileShields(mixed, null)).toEqual({ primarySourceId: "s", sources: { s: { integrity: 45, remainingDelay: 0 } } });
  });
});

describe("additional sources while a primary exists", () => {
  const primary: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 30, remainingDelay: 2 } } };

  it("adds stackable and Overshield-only sources as Overshield at their own baseline, without a decision", () => {
    const plan = input(primary, [source("p", "exclusive", 80), source("s", "stackable", 25), source("o", "overshieldOnly", 50)], ["s", "o"]);
    expect(shieldDecision(plan)).toBeNull();
    expect(reconcileShields(plan)).toEqual({
      primarySourceId: "p",
      sources: { o: { integrity: 50, remainingDelay: 0 }, p: { integrity: 30, remainingDelay: 2 }, s: { integrity: 25, remainingDelay: 0 } },
    });
  });

  it("offers replacement for an introduced exclusive source; cancel changes nothing", () => {
    const plan = input(primary, [source("p", "exclusive", 80), source("x", "exclusive", 60)], ["x"]);
    expect(shieldDecision(plan)).toMatchObject({ kind: "replace", current: { itemId: "p" }, candidates: [{ itemId: "x" }] });
    expect(reconcileShields(plan, { primary: null })).toEqual(primary);
    expect(shieldStateDiff(primary, reconcileShields(plan, { primary: null }))).toBeNull();
  });

  it("switching selects the new source at its baseline and drops an exclusive old primary", () => {
    const plan = input(primary, [source("p", "exclusive", 80), source("x", "exclusive", 60)], ["x"]);
    expect(reconcileShields(plan, { primary: "x" })).toEqual({ primarySourceId: "x", sources: { x: { integrity: 80, remainingDelay: 0 } } });
  });

  it("a replaced stackable primary stays as Overshield with its state; other Overshields are kept", () => {
    const state: EnergyShieldsSource = { primarySourceId: "s", sources: { s: { integrity: 7, remainingDelay: 3 }, o: { integrity: 1, remainingDelay: 0 } } };
    const plan = input(state, [source("s", "stackable", 25), source("o", "overshieldOnly", 50), source("x", "exclusive", 60)], ["x"]);
    expect(reconcileShields(plan, { primary: "x" })).toEqual({
      primarySourceId: "x",
      sources: { o: { integrity: 1, remainingDelay: 0 }, s: { integrity: 7, remainingDelay: 3 }, x: { integrity: 80, remainingDelay: 0 } },
    });
  });

  it("an already eligible (declined) exclusive source isn't offered again", () => {
    expect(shieldDecision(input(primary, [source("p", "exclusive", 80), source("x", "exclusive", 60)], []))).toBeNull();
  });
});

describe("leaving and returning", () => {
  it("discards a source that stops contributing, so it returns at its baseline", () => {
    const state: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 10, remainingDelay: 0 }, s: { integrity: 3, remainingDelay: 1 } } };
    const without = reconcileShields(input(state, [source("p", "exclusive", 80)]));
    expect(without).toEqual({ primarySourceId: "p", sources: { p: { integrity: 10, remainingDelay: 0 } } });
    const back = reconcileShields(input(without, [source("p", "exclusive", 80), source("s", "stackable", 25)], ["s"]));
    expect(back.sources["s"]).toEqual({ integrity: 25, remainingDelay: 0 });
  });

  it("a source that left and returned before reconciling (reset) starts at its baseline, not its old state", () => {
    // Depleted to 20/100, deactivated and reactivated by two awaited
    // operations: eligible both before and after, but reset.
    const state: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 20, remainingDelay: 2 } } };
    const plan: ShieldPlanningInput = { ...input(state, [source("p", "exclusive", 80)], ["p"]), reset: new Set(["p"]) };
    expect(shieldDecision(plan)).toBeNull();
    expect(reconcileShields(plan)).toEqual({ primarySourceId: "p", sources: { p: { integrity: 100, remainingDelay: 0 } } });
    // Without the record of the departure, the state would be kept.
    expect(reconcileShields(input(state, [source("p", "exclusive", 80)], []))).toEqual(state);
  });

  it("a reset primary is no longer the primary: a stackable one returning competes with the other candidates", () => {
    const state: EnergyShieldsSource = { primarySourceId: "s", sources: { s: { integrity: 3, remainingDelay: 0 }, o: { integrity: 1, remainingDelay: 0 } } };
    const plan: ShieldPlanningInput = { ...input(state, [source("s", "stackable", 25), source("o", "overshieldOnly", 9), source("x", "exclusive", 60)], ["s", "x"]), reset: new Set(["s"]) };
    expect(shieldDecision(plan)).toMatchObject({ kind: "choose", candidates: [{ itemId: "x" }, { itemId: "s" }] });
    // An Overshield not reset keeps its state.
    expect(reconcileShields(plan, { primary: "s" })).toEqual({ primarySourceId: "s", sources: { o: { integrity: 1, remainingDelay: 0 }, s: { integrity: 45, remainingDelay: 0 } } });
  });

  it("drops a source whose stacking no longer lets it contribute in its role", () => {
    const state: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 10, remainingDelay: 0 }, s: { integrity: 3, remainingDelay: 1 } } };
    // `s` was edited to exclusive: an exclusive non-primary keeps no state.
    expect(reconcileShields(input(state, [source("p", "exclusive", 80), source("s", "exclusive", 25)])).sources).toEqual({ p: { integrity: 10, remainingDelay: 0 } });
  });
});

describe("automatic promotion", () => {
  it("promotes the stackable source with the highest prospective maximum, keeping its state and every other Overshield", () => {
    const state: EnergyShieldsSource = {
      primarySourceId: "gone",
      sources: { gone: { integrity: 9, remainingDelay: 0 }, small: { integrity: 4, remainingDelay: 1 }, big: { integrity: 2, remainingDelay: 2 }, o: { integrity: 5, remainingDelay: 0 } },
    };
    const plan = input(state, [source("small", "stackable", 25), source("big", "stackable", 40), source("o", "overshieldOnly", 90)]);
    expect(reconcileShields(plan)).toEqual({
      primarySourceId: "big",
      sources: { big: { integrity: 2, remainingDelay: 2 }, o: { integrity: 5, remainingDelay: 0 }, small: { integrity: 4, remainingDelay: 1 } },
    });
  });

  it("compares prospective maxima, and breaks ties by Item id", () => {
    const eligible = [source("b", "stackable", 30), source("a", "stackable", 30)];
    expect(promotionCandidate(eligible, plusTwenty)?.itemId).toBe("a");
    // A Change could reorder authored values; the resolved figure decides.
    expect(promotionCandidate(eligible, (s) => (s.itemId === "b" ? 99 : 1))?.itemId).toBe("b");
  });

  it("leaves no primary with only Overshield-only sources, and never silently selects a declined exclusive one", () => {
    const state: EnergyShieldsSource = { primarySourceId: "gone", sources: { gone: { integrity: 1, remainingDelay: 0 }, o: { integrity: 5, remainingDelay: 0 } } };
    const plan = input(state, [source("o", "overshieldOnly", 50), source("declined", "exclusive", 99)]);
    expect(shieldDecision(plan)).toBeNull();
    expect(reconcileShields(plan)).toEqual({ primarySourceId: null, sources: { o: { integrity: 5, remainingDelay: 0 } } });
  });
});

describe("explicit selection", () => {
  const state: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 10, remainingDelay: 0 }, s: { integrity: 3, remainingDelay: 1 } } };
  const eligible = [source("p", "exclusive", 80), source("s", "stackable", 25), source("x", "exclusive", 60), source("o", "overshieldOnly", 5)];
  const base = { state, eligible, primaryMaximum: plusTwenty };

  it("selects a declined exclusive source at its baseline, or promotes an Overshield without replenishing it", () => {
    expect(selectPrimaryShield(base, "x")).toEqual({ primarySourceId: "x", sources: { o: { integrity: 5, remainingDelay: 0 }, s: { integrity: 3, remainingDelay: 1 }, x: { integrity: 80, remainingDelay: 0 } } });
    expect(selectPrimaryShield(base, "s")?.sources["s"]).toEqual({ integrity: 3, remainingDelay: 1 });
  });

  it("refuses an Overshield-only or ineligible source", () => {
    expect(selectPrimaryShield(base, "o")).toBeNull();
    expect(selectPrimaryShield(base, "missing")).toBeNull();
  });
});

describe("refresh", () => {
  it("refills positive and negative Rate sources and clears their delay; zero Rate is left alone", () => {
    const state: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 10, remainingDelay: 2 }, decay: { integrity: 1, remainingDelay: 1 }, temp: { integrity: 0, remainingDelay: 3 } } };
    const refreshed = refreshShields(state, [
      { itemId: "p", maximum: 100, rechargeRate: 15 },
      { itemId: "decay", maximum: 40, rechargeRate: -5 },
      { itemId: "temp", maximum: 50, rechargeRate: 0 },
    ]);
    expect(refreshed).toEqual({ primarySourceId: "p", sources: { p: { integrity: 100, remainingDelay: 0 }, decay: { integrity: 40, remainingDelay: 0 }, temp: { integrity: 0, remainingDelay: 3 } } });
  });

  it("never adds a source or changes the selection", () => {
    expect(refreshShields(none, [{ itemId: "x", maximum: 10, rechargeRate: 5 }])).toEqual(none);
  });

  it("under a Rest's positive policy, refills only positive Rates from the figures it is given", () => {
    const state: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 10, remainingDelay: 2 }, decay: { integrity: 1, remainingDelay: 1 }, temp: { integrity: 0, remainingDelay: 3 }, over: { integrity: 2, remainingDelay: 0 } } };
    const participants = [
      { itemId: "p", maximum: 100, rechargeRate: 15 },
      { itemId: "decay", maximum: 40, rechargeRate: -5 },
      { itemId: "temp", maximum: 50, rechargeRate: 0 },
      { itemId: "over", maximum: 20, rechargeRate: 1 },
    ];
    expect(refreshShields(state, participants, "positive").sources).toEqual({
      p: { integrity: 100, remainingDelay: 0 },
      decay: { integrity: 1, remainingDelay: 1 },
      temp: { integrity: 0, remainingDelay: 3 },
      over: { integrity: 20, remainingDelay: 0 },
    });
    // Eligibility is the Rate in the plan, not an earlier list: the same
    // source turned decaying is left as it is, and one turned positive is
    // refilled.
    const changed = [
      { itemId: "p", maximum: 100, rechargeRate: -1 },
      { itemId: "decay", maximum: 40, rechargeRate: 3 },
    ];
    expect(refreshShields(state, changed, "positive").sources).toMatchObject({ p: { integrity: 10, remainingDelay: 2 }, decay: { integrity: 40, remainingDelay: 0 } });
    expect(refreshShields(state, changed).sources).toMatchObject({ p: { integrity: 100, remainingDelay: 0 }, decay: { integrity: 40, remainingDelay: 0 } });
    expect([refreshesAt(5, "positive"), refreshesAt(-5, "positive"), refreshesAt(0, "positive")]).toEqual([true, false, false]);
    expect([refreshesAt(5, "nonzero"), refreshesAt(-5, "nonzero"), refreshesAt(0, "nonzero")]).toEqual([true, true, false]);
  });
});

describe("diffs and manual adjustments", () => {
  it("writes only what changed", () => {
    const before: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 10, remainingDelay: 0 }, gone: { integrity: 1, remainingDelay: 0 } } };
    const after: EnergyShieldsSource = { primarySourceId: "p", sources: { p: { integrity: 10, remainingDelay: 0 }, s: { integrity: 25, remainingDelay: 0 } } };
    expect(shieldStateDiff(before, after)).toEqual({ set: { s: { integrity: 25, remainingDelay: 0 } }, remove: ["gone"] });
    expect(shieldStateDiff(after, { ...after, primarySourceId: "s" })).toEqual({ primarySourceId: "s", set: {}, remove: [] });
    expect(shieldStateDiff(after, structuredClone(after))).toBeNull();
  });

  it("accepts whole, nonnegative state only", () => {
    expect(shieldStateError({ integrity: 3, remainingDelay: 0 })).toBeNull();
    expect(shieldStateError({ integrity: -1 })).toBe("integrity");
    expect(shieldStateError({ remainingDelay: 1.5 })).toBe("remainingDelay");
  });
});
