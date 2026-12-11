import { describe, expect, it } from "vitest";
import type { EnergyShieldGrant, EnergyShieldsSource } from "./energy-shield.js";
import type { EligibleShieldSource } from "./derivation/energy-shields.js";
import type { ShieldDecision, ShieldResolution } from "./energy-shield-lifecycle.js";
import { type ShieldInputs, applyShieldPlan, shieldInputFailures, shieldPlanFailures } from "./energy-shield-plan.js";
import { reconcileWithDecisions } from "./energy-shield-reconciliation.js";

// The decision loop against a simulated Actor: the "world" (stored state,
// eligible sources, their resolved maxima) can change while a dialog is
// open, as another operation or another client would change it.

const source = (itemId: string, stacking: EnergyShieldGrant["stacking"]): EligibleShieldSource => ({
  itemId,
  name: itemId,
  img: "",
  grant: { stacking, integrity: 50, rechargeDelay: 1, rechargeRate: 5 },
});

const state = (integrity: number, remainingDelay = 0) => ({ integrity, remainingDelay });

type World = {
  state: EnergyShieldsSource;
  eligible: EligibleShieldSource[];
  introduced: Set<string>;
  maxima: Record<string, number>;
  // Prospective [Delay, Rate] as the primary; the grant's when absent.
  recharge?: Record<string, [number, number]>;
};

const recharge = (world: World, s: EligibleShieldSource) => world.recharge?.[s.itemId] ?? [s.grant.rechargeDelay, s.grant.rechargeRate];

type Prompted = { decision: ShieldDecision; changed: boolean };

// The world's derived inputs, as the executor would compute them.
const worldInputs = (world: World): ShieldInputs => ({
  basis: "baseline",
  eligible: Object.fromEntries(world.eligible.map((s) => [s.itemId, s.grant.stacking])),
  figures: Object.fromEntries(world.eligible.map((s) => [s.itemId, [world.maxima[s.itemId] ?? 0, ...recharge(world, s), s.grant.integrity]])),
});

function run(world: World, answer: (prompt: Prompted, index: number) => ShieldResolution | null, options: { onSubmit?: (attempt: number) => void } = {}) {
  const prompts: Prompted[] = [];
  let submits = 0;
  const outcome = reconcileWithDecisions({
    inputs: () => worldInputs(world),
    input: (declined) => ({
      state: structuredClone(world.state),
      eligible: world.eligible,
      introduced: new Set([...world.introduced].filter((id) => !declined.has(id) && world.eligible.some((s) => s.itemId === id))),
      primaryMaximum: (s) => world.maxima[s.itemId] ?? 0,
    }),
    figures: (s) => [world.maxima[s.itemId], ...recharge(world, s)],
    prompt: async (decision, _input, { changed }) => {
      prompts.push({ decision, changed });
      return answer({ decision, changed }, prompts.length - 1);
    },
    submit: async (plan) => {
      options.onSubmit?.(submits++);
      if (shieldPlanFailures(plan, world.state).length > 0) return "stale";
      if (shieldInputFailures(plan.expect.inputs!, worldInputs(world)).length > 0) return "stale";
      world.state = applyShieldPlan(plan, world.state);
      return "applied";
    },
  });
  return { outcome, prompts, submits: () => submits };
}

const ids = (decision: ShieldDecision) => decision.candidates.map((s) => s.itemId);

describe("an answer applies only to the decision it answered", () => {
  it("a replacement accepted unchanged is applied", async () => {
    const world: World = { state: { primarySourceId: "p", sources: { p: state(30) } }, eligible: [source("p", "exclusive"), source("x", "exclusive")], introduced: new Set(["x"]), maxima: { p: 80, x: 60 } };
    const { outcome, prompts } = run(world, () => ({ primary: "x" }));
    expect(await outcome).toBe("applied");
    expect(prompts).toHaveLength(1);
    expect(world.state).toEqual({ primarySourceId: "x", sources: { x: state(60) } });
  });

  it("removed primary: Cancel declines the newcomer, which is then not selected just because it is the only one left", async () => {
    const world: World = { state: { primarySourceId: "p", sources: { p: state(30) } }, eligible: [source("p", "exclusive"), source("x", "exclusive")], introduced: new Set(["x"]), maxima: { p: 80, x: 60 } };
    const { outcome } = run(world, () => {
      world.eligible = [source("x", "exclusive")];
      return null;
    });
    expect(await outcome).toBe("applied");
    expect(world.state).toEqual({ primarySourceId: null, sources: {} });
  });

  it("removed candidate: choosing it, then losing it, never selects the candidate that was turned down", async () => {
    const world: World = { state: { primarySourceId: null, sources: {} }, eligible: [source("x", "exclusive"), source("y", "exclusive")], introduced: new Set(["x", "y"]), maxima: { x: 60, y: 70 } };
    const { outcome, prompts } = run(world, () => {
      world.eligible = [source("y", "exclusive")];
      return { primary: "x" };
    });
    expect(await outcome).toBe("unchanged");
    expect(prompts).toHaveLength(1);
    expect(world.state).toEqual({ primarySourceId: null, sources: {} });
  });

  it("another primary selected meanwhile: the question is asked again, about the new primary", async () => {
    const world: World = {
      state: { primarySourceId: "p", sources: { p: state(30), q: state(10) } },
      eligible: [source("p", "exclusive"), source("q", "stackable"), source("x", "exclusive")],
      introduced: new Set(["x"]),
      maxima: { p: 80, q: 40, x: 60 },
    };
    const { outcome, prompts } = run(world, (_prompt, index) => {
      if (index === 0) {
        // Another client promotes q (p, exclusive, drops out).
        world.state = { primarySourceId: "q", sources: { q: state(10) } };
        return { primary: "x" };
      }
      return null;
    });
    expect(await outcome).toBe("unchanged");
    expect(prompts.map((p) => [p.decision.kind === "replace" ? p.decision.current.itemId : null, ids(p.decision), p.changed])).toEqual([
      ["p", ["x"], false],
      ["q", ["x"], true],
    ]);
    expect(world.state).toEqual({ primarySourceId: "q", sources: { q: state(10) } });
  });

  it("changed comparison figures meanwhile: asked again with the new figures, and that answer applies", async () => {
    const world: World = { state: { primarySourceId: "p", sources: { p: state(30) } }, eligible: [source("p", "exclusive"), source("x", "exclusive")], introduced: new Set(["x"]), maxima: { p: 80, x: 60 } };
    const { outcome, prompts } = run(world, (_prompt, index) => {
      if (index === 0) world.maxima = { p: 80, x: 90 };
      return { primary: "x" };
    });
    expect(await outcome).toBe("applied");
    expect(prompts.map((p) => p.changed)).toEqual([false, true]);
    expect(world.state).toEqual({ primarySourceId: "x", sources: { x: state(90) } });
  });

  it("damage to the kept primary while the dialog is open is not overwritten", async () => {
    const world: World = { state: { primarySourceId: "p", sources: { p: state(30, 2) } }, eligible: [source("p", "exclusive"), source("x", "exclusive")], introduced: new Set(["x"]), maxima: { p: 80, x: 60 } };
    const { outcome } = run(world, () => {
      world.state = { primarySourceId: "p", sources: { p: state(12, 2) } };
      return null;
    });
    expect(await outcome).toBe("unchanged");
    expect(world.state).toEqual({ primarySourceId: "p", sources: { p: state(12, 2) } });
  });

  it("a stale plan is planned again from fresh state, with the same answer and no second question", async () => {
    const world: World = { state: { primarySourceId: "p", sources: { p: state(30) } }, eligible: [source("p", "exclusive"), source("x", "exclusive"), source("o", "overshieldOnly")], introduced: new Set(["x"]), maxima: { p: 80, x: 60, o: 50 } };
    world.state.sources["o"] = state(4);
    const { outcome, prompts, submits } = run(world, () => ({ primary: "x" }), {
      onSubmit: (attempt) => {
        // Between planning and the executor's turn, another client damages
        // the primary this plan removes.
        if (attempt === 0) world.state = { ...world.state, sources: { ...world.state.sources, p: state(5) } };
      },
    });
    expect(await outcome).toBe("applied");
    expect(prompts).toHaveLength(1);
    expect(submits()).toBe(2);
    expect(world.state).toEqual({ primarySourceId: "x", sources: { o: state(4), x: state(60) } });
  });

  it("figures changed after the answer but before the executor's turn, with no pool changed: the plan is stale and the changed decision is asked again", async () => {
    const world: World = { state: { primarySourceId: "p", sources: { p: state(30) } }, eligible: [source("p", "exclusive"), source("x", "exclusive")], introduced: new Set(["x"]), maxima: { p: 80, x: 60 } };
    const { outcome, prompts, submits } = run(world, () => ({ primary: "x" }), {
      onSubmit: (attempt) => {
        // A Change raising x's maximum lands while the plan is queued.
        if (attempt === 0) world.maxima = { p: 80, x: 90 };
      },
    });
    expect(await outcome).toBe("applied");
    expect(prompts.map((p) => p.changed)).toEqual([false, true]);
    expect(submits()).toBe(2);
    expect(world.state).toEqual({ primarySourceId: "x", sources: { x: state(90) } });
  });

  it.each([
    ["Delay", [4, 5] as [number, number]],
    ["Rate", [1, 12] as [number, number]],
  ])("only x's %s changed after the answer but before the executor's turn: the plan is stale and the changed decision is asked again", async (_figure, changed) => {
    const world: World = { state: { primarySourceId: "p", sources: { p: state(30) } }, eligible: [source("p", "exclusive"), source("x", "exclusive")], introduced: new Set(["x"]), maxima: { p: 80, x: 60 } };
    const { outcome, prompts, submits } = run(world, () => ({ primary: "x" }), {
      onSubmit: (attempt) => {
        // A recharge-only Change lands while the plan is queued; no
        // maximum, Integrity or pool changes.
        if (attempt === 0) world.recharge = { x: changed };
      },
    });
    expect(await outcome).toBe("applied");
    expect(prompts.map((p) => p.changed)).toEqual([false, true]);
    expect(submits()).toBe(2);
    expect(world.state).toEqual({ primarySourceId: "x", sources: { x: state(60) } });
  });

  it("a candidate deleted after the answer but before the executor's turn is never selected", async () => {
    const world: World = { state: { primarySourceId: "p", sources: { p: state(30) } }, eligible: [source("p", "exclusive"), source("x", "exclusive")], introduced: new Set(["x"]), maxima: { p: 80, x: 60 } };
    const { outcome, prompts } = run(world, () => ({ primary: "x" }), {
      onSubmit: (attempt) => {
        if (attempt === 0) world.eligible = [source("p", "exclusive")];
      },
    });
    expect(await outcome).toBe("unchanged");
    expect(prompts).toHaveLength(1);
    expect(world.state).toEqual({ primarySourceId: "p", sources: { p: state(30) } });
  });
});
