// ── A rolled use until it is published (19.6 review) ────────────────────
//
// Once the dice are rolled a use is paid for in steps: the Item's
// charges, the Magazine's rounds, the final areas, the Effects, the
// Regions, the card and the GMs' companion. Each step's result is
// recorded as it completes, and the record is saved before any write,
// under its execution id. A failure stops at that step and keeps every
// earlier result, so a retry performs only what is unfinished and never
// spends, delivers or places twice. A record waiting on a landing review
// is kept the same way: closing the review never commits it. Pure.

export const PENDING_STEPS = ["item", "magazine", "freeze", "deliveries", "regions", "card", "withheld"] as const;
export type PendingStep = (typeof PENDING_STEPS)[number];

export type StepResults = Partial<Record<PendingStep, unknown>>;

export type StepRun<R> = { name: PendingStep; run: (record: R) => Promise<unknown> };

export type StepOutcome = { done: true } | { done: false; failed: PendingStep; error: unknown };

// Runs, in order, every step the record hasn't completed; saves the record
// after each. A step's result is stored as returned (true when it returns
// nothing); a step already stored is never run again.
export async function runSteps<R extends { steps: StepResults }>(record: R, steps: readonly StepRun<R>[], save: (record: R) => Promise<void>): Promise<StepOutcome> {
  for (const step of steps) {
    if (step.name in record.steps) continue;
    let result: unknown;
    try {
      result = await step.run(record);
    } catch (error) {
      return { done: false, failed: step.name, error };
    }
    record.steps[step.name] = result === undefined ? true : result;
    try {
      await save(record);
    } catch (error) {
      // The step happened; only its record didn't. Keep it in memory so a
      // retry in this session still skips it.
      return { done: false, failed: step.name, error };
    }
  }
  return { done: true };
}

// Plain data, equal by value (key order aside).
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

// Where a resource stands against the write a use recorded, by the same
// fields: still as the roll found it ("before": write it), already written
// ("after": a replay; nothing to do), or changed by something else
// ("conflict": never overwritten; left to the table).
export function spendState(live: Readonly<Record<string, unknown>>, before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>): "before" | "after" | "conflict" {
  const keys = Object.keys(after);
  if (keys.every((k) => sameValue(live[k], after[k]))) return "after";
  if (keys.every((k) => sameValue(live[k], before[k]))) return "before";
  return "conflict";
}

// The steps a record still has, in order.
export function unfinishedSteps(steps: StepResults, applicable: readonly PendingStep[]): PendingStep[] {
  return PENDING_STEPS.filter((s) => applicable.includes(s) && !(s in steps));
}
