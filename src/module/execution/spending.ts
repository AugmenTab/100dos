// ── What one execution spends (Phase 19.5) ──────────────────────────────
//
// Item and Action charges are fixed per execution or, when authored Per
// Attack, per initiating Test performed. A failed Test spends only when
// the Action consumes on failure; an untested Action spends on use.
// Ammunition is separate: a fired round leaves even on a miss. Homing,
// damage, Drop checks, several targets of one payload and a Test's child
// hits never multiply charges. Work that wasn't performed (after an
// interruption, or never released) costs nothing.

export type ChargeSpec = { amount: number; perAttack: boolean };

export type Performed = {
  // Initiating Tests actually made (1 for an untested use that happened).
  tests: number;
  // Of those, the ones that succeeded (all of them when untested).
  succeeded: number;
};

export function chargesSpent(cost: ChargeSpec, performed: Performed, consumeOnFailure: boolean): number {
  if (cost.amount <= 0 || performed.tests <= 0) return 0;
  const counted = consumeOnFailure ? performed.tests : performed.succeeded;
  return cost.perAttack ? counted * cost.amount : counted > 0 ? cost.amount : 0;
}

// The pool a cost is drawn from, as the Item holds it now.
export type PoolState =
  | { kind: "unlimited" }
  // An ordinary pool's remaining charges.
  | { kind: "charges"; value: number }
  // A Single pool: the stack's quantity is the resource.
  | { kind: "quantity"; value: number };

export type PoolChange = { before: number; after: number } | null;

export function spendFrom(pool: PoolState, amount: number): PoolChange {
  if (pool.kind === "unlimited" || amount <= 0) return null;
  return { before: pool.value, after: Math.max(0, pool.value - amount) };
}

// How many Tests a pool can afford before the plan starts (per-Attack
// costs count against every planned Test; per-use costs against the use).
export function poolAllows(pool: PoolState, cost: ChargeSpec): number | null {
  if (pool.kind === "unlimited" || cost.amount <= 0) return null;
  if (!cost.perAttack) return pool.value >= cost.amount ? null : 0;
  return Math.floor(pool.value / cost.amount);
}
