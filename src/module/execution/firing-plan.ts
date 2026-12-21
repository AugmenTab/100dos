import type { FiringTypeId } from "../items/action.js";

// ── Ranged firing plans (Phase 19.5) ────────────────────────────────────
//
// How many initiating Tests one use of a firing mode makes, how many
// rounds each spends, and which Half Action each falls in, before
// anything is rolled. Numbers in, numbers out: the dialog previews with
// it, submission plans with it again from live data.
//
//   Auto (X)       X Tests for Full, floor(X / 2) for Half (Auto 1
//                  needs Full); Full splits floor(X / 2) then the rest.
//   Semi-Auto (X)  X Tests per Half, +10 each.
//   Burst (X)      One Test per Half, +10, X complete rounds per Test.
//   Sustained (X)  One Test for the chosen amount, up to X Full or
//                  floor(X / 2) Half, each round a separate hit.
//   Pump (X)       X per Half.
//   Flintlock      One shot per Full Action.
//   Drawback (X)   One shot after max(1, X − floor(STR mod / 2) − Mythic
//                  STR) halves of drawing; each half early halves Base
//                  Damage and Pierce.
//   Special        One Test, adjudicated manually.
//
// Custom N fires N Tests (bursts for Burst; rounds for Sustained): up to
// ceil(full / 2) occupy one group; more split as a Full Action does.
// Nothing tracks earlier Actions. Capacity caps the plan by complete
// affordable units, and says which source limited it.

export type ActionLength = "full" | "half" | "custom";

export type FiringInput = {
  type: FiringTypeId;
  // The resolved rate or Drawback duration; null when the type has none
  // or it doesn't resolve.
  parameter: number | null;
  length: ActionLength;
  // Custom only: the requested Tests (bursts, or Sustained rounds).
  custom: number;
  // Drawback only.
  strengthModifier: number;
  mythicStrength: number;
  // Drawback only: halves actually drawn (null draws fully).
  drawn: number | null;
};

// What can be afforded, per unit. Null is unlimited (or not applicable).
export type FiringCapacity = {
  rounds: number | null;
  // Charges a Test costs from each pool, and what each pool holds.
  pools: { id: "item" | "action" | "charge"; available: number | null; perTest: number; perExecution: number }[];
};

export type PlannedTest = {
  index: number;
  // 0 the first Half Action, 1 the second; null when the plan has no
  // halves (one group).
  group: number;
  rounds: number;
};

export type FiringRefusal = "invalidRate" | "requiresFull" | "noCapacity";

export type FiringPlan = {
  type: FiringTypeId;
  // Tests the selection asked for, before capacity.
  requested: number;
  tests: PlannedTest[];
  // Rounds every Test spends (Burst X; Sustained the amount; else 1).
  roundsPerTest: number;
  // Each Test's firing-mode bonus.
  bonus: number;
  // Separate hits per Test that share its result (Burst, Sustained).
  hitsPerTest: number;
  // Whether the Tests fall into two Half Action groups.
  split: boolean;
  // What shortened the plan (or emptied it), when anything did.
  limitedBy: "rounds" | "item" | "action" | "charge" | null;
  // The Action length the plan spends.
  spends: "full" | "half";
  // Drawback: halves of draw, and how many early.
  draw: { required: number; early: number } | null;
  refusal: FiringRefusal | null;
};

const positive = (n: number | null): n is number => n !== null && Number.isInteger(n) && n > 0;

type Shape = {
  // Tests a Full and a Half Action allow.
  full: number;
  half: number;
  // The first group's size when a Full Action splits.
  firstHalf: number;
  rounds: number;
  bonus: number;
  hits: number;
};

function shape(input: FiringInput): Shape | FiringRefusal {
  const x = input.parameter;
  switch (input.type) {
    case "automatic":
      if (!positive(x)) return "invalidRate";
      return { full: x, half: Math.floor(x / 2), firstHalf: Math.floor(x / 2), rounds: 1, bonus: 0, hits: 1 };
    case "semiAutomatic":
      if (!positive(x)) return "invalidRate";
      return { full: 2 * x, half: x, firstHalf: x, rounds: 1, bonus: 10, hits: 1 };
    case "pumpAction":
      if (!positive(x)) return "invalidRate";
      return { full: 2 * x, half: x, firstHalf: x, rounds: 1, bonus: 0, hits: 1 };
    case "burst":
      if (!positive(x)) return "invalidRate";
      return { full: 2, half: 1, firstHalf: 1, rounds: x, bonus: 10, hits: x };
    case "sustained":
      if (!positive(x)) return "invalidRate";
      // One Test; the amount is chosen in rounds (see firingPlan).
      return { full: x, half: Math.floor(x / 2), firstHalf: Math.floor(x / 2), rounds: 1, bonus: 0, hits: 1 };
    case "flintlock":
      return { full: 1, half: 0, firstHalf: 1, rounds: 1, bonus: 0, hits: 1 };
    case "drawback":
      if (!positive(x)) return "invalidRate";
      return { full: 1, half: 1, firstHalf: 1, rounds: 1, bonus: 0, hits: 1 };
    case "special":
      return { full: 1, half: 1, firstHalf: 1, rounds: 1, bonus: 0, hits: 1 };
  }
}

// Drawback's effective draw in halves.
export function drawbackHalves(duration: number, strengthModifier: number, mythicStrength: number): number {
  return Math.max(1, duration - Math.floor(strengthModifier / 2) - mythicStrength);
}

// How many units (Tests, or Sustained rounds) capacity allows, and which
// source limits it first.
function afford(units: number, roundsPerUnit: number, capacity: FiringCapacity, sustained: boolean): { units: number; limitedBy: FiringPlan["limitedBy"] } {
  let allowed = units;
  let limitedBy: FiringPlan["limitedBy"] = null;
  const limit = (count: number, source: NonNullable<FiringPlan["limitedBy"]>) => {
    if (count < allowed) {
      allowed = Math.max(0, count);
      limitedBy = source;
    }
  };
  if (capacity.rounds !== null) limit(Math.floor(capacity.rounds / roundsPerUnit), "rounds");
  for (const pool of capacity.pools) {
    if (pool.available === null) continue;
    const left = pool.available - pool.perExecution;
    if (left < 0) limit(0, pool.id);
    // Sustained is one Test whatever its amount: per-Test charges are
    // spent once.
    else if (pool.perTest > 0) limit(sustained ? (left >= pool.perTest ? allowed : 0) : Math.floor(left / pool.perTest), pool.id);
  }
  return { units: allowed, limitedBy };
}

// The same rule for anything that fires nothing (melee, a throw, a
// Healing or Other use): how many of `requested` Tests the charge pools
// afford, per execution and per Test, and which pool limited them.
export function affordTests(requested: number, pools: FiringCapacity["pools"]): { units: number; limitedBy: FiringPlan["limitedBy"] } {
  return afford(requested, 1, { rounds: null, pools }, false);
}

export function firingPlan(input: FiringInput, capacity: FiringCapacity): FiringPlan {
  const base = {
    type: input.type,
    requested: 0,
    tests: [] as PlannedTest[],
    roundsPerTest: 1,
    bonus: 0,
    hitsPerTest: 1,
    split: false,
    limitedBy: null as FiringPlan["limitedBy"],
    spends: (input.length === "half" ? "half" : "full") as "full" | "half",
    draw: null as FiringPlan["draw"],
  };
  const s = shape(input);
  if (typeof s === "string") return { ...base, refusal: s };
  const sustained = input.type === "sustained";

  // What the selection asks for, in units (Tests; Sustained rounds).
  let requested: number;
  if (input.length === "full") requested = s.full;
  else if (input.length === "half") requested = s.half;
  else requested = Math.min(s.full, Math.max(1, Math.floor(input.custom)));
  if (requested < 1) return { ...base, requested: 0, bonus: s.bonus, refusal: "requiresFull" };

  const { units, limitedBy } = afford(requested, sustained ? 1 : s.rounds, capacity, sustained);
  // A Custom count above half the Full count spends a Full Action.
  const custom = input.length === "custom";
  const splitAt = custom ? Math.ceil(s.full / 2) : null;
  const spends: "full" | "half" = input.length === "full" || (custom && splitAt !== null && requested > splitAt) ? "full" : "half";
  const draw =
    input.type === "drawback"
      ? (() => {
          const required = drawbackHalves(input.parameter!, input.strengthModifier, input.mythicStrength);
          const drawn = input.drawn === null ? required : Math.max(1, Math.min(required, Math.floor(input.drawn)));
          return { required, early: required - drawn };
        })()
      : null;
  const result = { ...base, requested, bonus: s.bonus, hitsPerTest: s.hits, roundsPerTest: s.rounds, limitedBy, spends, draw };
  if (units < 1) return { ...result, refusal: "noCapacity" };

  if (sustained) {
    // One Test spending the amount; its hits are separate.
    return { ...result, roundsPerTest: units, hitsPerTest: units, tests: [{ index: 0, group: 0, rounds: units }], refusal: null };
  }
  // Two Half Action groups when a Full Action's worth is fired: a Full
  // Action, or a Custom count above ceil(full / 2). The groups follow the
  // requested split, so a capped plan keeps its first group's size.
  const split = s.full > 1 && (input.length === "full" || (custom && requested > Math.ceil(s.full / 2)));
  const tests = Array.from({ length: units }, (_, index): PlannedTest => ({
    index,
    group: split && index >= s.firstHalf ? 1 : 0,
    rounds: s.rounds,
  }));
  return { ...result, split, tests, refusal: null };
}

// Rounds the whole plan fires.
export function plannedRounds(plan: FiringPlan): number {
  return plan.tests.reduce((sum, test) => sum + test.rounds, 0);
}
