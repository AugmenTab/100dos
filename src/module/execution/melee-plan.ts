// ── Melee and Natural capacity (Phase 19.5) ─────────────────────────────
//
// How many Tests one use makes and which Half Action each completes in.
// Capacity per Half is half the WFM modifier rounded down, at least 1,
// ordinarily at most 4 (the Actor's prepared value already carries
// supported Abilities and modifiers once). A Full Action pools both
// halves. Slow halves the available capacity, rounded down. A Test costs
// its authored Melee Attacks; a fixed Half costs that whole half however
// many Attacks remain. A Test that crosses the boundary on a Full Action
// belongs to the half in which its cost completes. Nothing persists
// between uses.

export function meleeAttacksPerHalf(wfmModifier: number, cap = 4): number {
  return Math.min(cap, Math.max(1, Math.floor(wfmModifier / 2)));
}

export type MeleeCost = { type: "attacks"; attacks: number } | { type: "half" } | { type: "full" };

export type MeleeInput = {
  perHalf: number;
  length: "full" | "half" | "custom";
  custom: number;
  cost: MeleeCost;
  slow: boolean;
};

export type MeleeTest = { index: number; group: number; slots: [number, number] | null };

export type MeleePlan = {
  capacity: number;
  maximum: number;
  tests: MeleeTest[];
  // Melee Attacks (or Half Actions) the plan spends.
  spent: number;
  refusal: "noCapacity" | "requiresFull" | "invalidCost" | null;
};

export function meleePlan(input: MeleeInput): MeleePlan {
  const halves = input.length === "half" ? 1 : 2;
  // A fixed Full Action: one Test, both halves.
  if (input.cost.type === "full") {
    if (halves < 2) return { capacity: 0, maximum: 0, tests: [], spent: 0, refusal: "requiresFull" };
    return { capacity: 1, maximum: 1, tests: [{ index: 0, group: 0, slots: null }], spent: 2, refusal: null };
  }
  if (input.cost.type === "half") {
    const maximum = halves;
    const count = input.length === "custom" ? Math.min(maximum, Math.max(1, Math.floor(input.custom))) : maximum;
    const tests = Array.from({ length: count }, (_, index): MeleeTest => ({ index, group: index, slots: null }));
    return { capacity: maximum, maximum, tests, spent: count, refusal: null };
  }
  const per = input.cost.attacks;
  if (!Number.isInteger(per) || per < 1) return { capacity: 0, maximum: 0, tests: [], spent: 0, refusal: "invalidCost" };
  // Slow halves what the chosen length makes available.
  const capacity = Math.floor((input.perHalf * halves) / (input.slow ? 2 : 1));
  const perHalf = Math.ceil(capacity / halves);
  const maximum = Math.floor(capacity / per);
  if (maximum < 1) return { capacity, maximum, tests: [], spent: 0, refusal: "noCapacity" };
  const count = input.length === "custom" ? Math.min(maximum, Math.max(1, Math.floor(input.custom))) : maximum;
  const tests = Array.from({ length: count }, (_, index): MeleeTest => {
    const first = index * per + 1;
    const last = first + per - 1;
    // The half in which its cost completes.
    return { index, group: halves === 2 && last > perHalf ? 1 : 0, slots: [first, last] };
  });
  return { capacity, maximum, tests, spent: count * per, refusal: null };
}
