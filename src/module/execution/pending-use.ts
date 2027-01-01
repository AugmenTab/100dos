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

// `reconcile` finds a step's write already made by an earlier attempt
// whose record wasn't saved (its result, or undefined when there is none):
// the write is then taken as done, never made twice.
export type StepRun<R> = { name: PendingStep; run: (record: R) => Promise<unknown>; reconcile?: (record: R) => Promise<unknown> };

// `keep`: the record itself couldn't be saved before any write. `spend`:
// a spend conflicts and hasn't been adjusted by hand.
export type StepOutcome = { done: true } | { done: false; failed: PendingStep | "keep" | "spend"; error: unknown };

// Runs, in order, every step the record hasn't completed; saves the record
// after each. A step's result is stored as returned (true when it returns
// nothing); a step already stored is never run again, and one whose write
// is found already made (a record saved before it, after a reload) is
// reconciled instead of run.
export async function runSteps<R extends { steps: StepResults }>(record: R, steps: readonly StepRun<R>[], save: (record: R) => Promise<void>): Promise<StepOutcome> {
  for (const step of steps) {
    if (step.name in record.steps) continue;
    let result: unknown;
    try {
      const found = step.reconcile ? await step.reconcile(record) : undefined;
      result = found !== undefined ? found : await step.run(record);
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

// ── Delivered Effects, once per application ─────────────────────────────

// One application's identity within its execution: the delivery (by its
// origin and round), its recipient and its event.
export const applicationKey = (a: { delivery: { id: string; origin: string; round: number | null }; recipient: string | null; event: string }): string =>
  `${a.delivery.origin}:${a.delivery.round ?? ""}:${a.delivery.id}|${a.recipient ?? ""}|${a.event}`;

// What a delivered Effect records of the applications that wrote it, per
// execution: another use applying the same Effect in between never erases
// the keys of one still unfinished. Only the latest executions are kept
// (a list, replaced whole on update), far more than can be unfinished at
// once on one Effect.
export type AppliedEntry = { execution: string; keys: string[] };
export type AppliedMark = AppliedEntry[];
export const APPLIED_KEPT = 16;

// An earlier single entry reads as a list of one.
const appliedEntries = (mark: unknown): AppliedEntry[] => {
  const list = Array.isArray(mark) ? mark : mark && typeof mark === "object" ? [mark] : [];
  return list.filter((e): e is AppliedEntry => !!e && typeof (e as AppliedEntry).execution === "string" && Array.isArray((e as AppliedEntry).keys));
};

export const alreadyApplied = (mark: unknown, execution: string, key: string): boolean => appliedEntries(mark).some((e) => e.execution === execution && e.keys.includes(key));

export function markApplied(mark: unknown, execution: string, key: string): AppliedMark {
  const entries = appliedEntries(mark);
  const own = entries.find((e) => e.execution === execution);
  const rest = entries.filter((e) => e !== own);
  return [...rest, { execution, keys: [...new Set([...(own?.keys ?? []), key])] }].slice(-APPLIED_KEPT);
}

// ── Spent resources, once per execution ────────────────────────────────

// A resource's spend ledger, written with every spend in the same update:
// a revision counter, and which execution made each recent revision. Two
// uses that read the same state and both write it take the same revision,
// and only the last write (whose values persisted) keeps its name there:
// the other wasn't paid. A replay finds its own name and writes nothing; a
// matching value alone never counts as paid. A list, replaced whole.
// `quantity`: a stack's count before and after, when the use took its
// objects from another count than the one it was rolled with.
export type SpendLedger = { rev: number; recent: { rev: number; execution: string; quantity?: [number, number] }[] };
export const LEDGER_KEPT = 64;

export function ledgerOf(raw: unknown): SpendLedger {
  const l = raw as Partial<SpendLedger> | null | undefined;
  const rev = typeof l?.rev === "number" && Number.isFinite(l.rev) ? l.rev : 0;
  const recent = Array.isArray(l?.recent) ? l.recent.filter((e) => e && typeof e.rev === "number" && typeof e.execution === "string") : [];
  return { rev, recent };
}

// The revision this execution's spend was written at, if it holds.
export const paidAt = (ledger: SpendLedger, execution: string): number | null => ledger.recent.find((e) => e.execution === execution)?.rev ?? null;

// The ledger a new spend by `execution` writes.
export function nextLedger(ledger: SpendLedger, execution: string, quantity?: [number, number]): SpendLedger {
  const rev = ledger.rev + 1;
  return { rev, recent: [...ledger.recent, { rev, execution, ...(quantity ? { quantity } : {}) }].slice(-LEDGER_KEPT) };
}

// Whether the ledger can still say if an execution rolled at revision
// `since` was paid: every revision after it is kept. Otherwise its name may
// have been there and dropped out, and its absence proves nothing.
export function ledgerCovers(ledger: SpendLedger, since: number): boolean {
  const oldest = ledger.recent[0]?.rev ?? ledger.rev + 1;
  return since <= ledger.rev && oldest <= since + 1;
}

// A write's dotted paths as kept in a record. Foundry expands dotted keys
// into nested objects when it stores a flag, and a use resumed from those
// would check and write a whole `system` instead of the fields it spent.
// A list of entries is stored as it is.
export type KeptWrite = [path: string, value: unknown][];

export const keepWrite = (write: Readonly<Record<string, unknown>>): KeptWrite => Object.entries(write).filter(([, value]) => value !== undefined);

export const readWrite = (kept: KeptWrite): Record<string, unknown> => Object.fromEntries(kept);

// Whether a spend written at `rev` still holds: its execution is named, or
// its revision is older than any kept (long since settled).
export function spendHolds(ledger: SpendLedger, execution: string, rev: number): boolean {
  if (paidAt(ledger, execution) !== null) return true;
  const oldest = ledger.recent[0]?.rev;
  return oldest !== undefined && rev < oldest;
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

// Where a resource stands against the write a use recorded: already paid
// by this execution (its ledger says so: nothing to do), still as the roll
// found it ("write"), or changed by something else ("conflict": never
// overwritten).
export function spendCheck(live: Readonly<Record<string, unknown>>, before: Readonly<Record<string, unknown>>, ledger: SpendLedger, execution: string): "paid" | "write" | "conflict" {
  if (paidAt(ledger, execution) !== null) return "paid";
  if (Object.keys(before).every((k) => sameValue(live[k], before[k]))) return "write";
  return "conflict";
}

export const QUANTITY_PATH = "system.stacking.quantity";

// A use that only takes objects from a stack takes that many from however
// many there are now: someone else's + or − since the roll is kept. The
// count before and after, or null when that isn't all it does, anything
// else it was rolled with has changed, or too few are left (a conflict).
export function takeObjects(live: Readonly<Record<string, unknown>>, before: Readonly<Record<string, unknown>>, update: Readonly<Record<string, unknown>>): [number, number] | null {
  if (Object.keys(update).join() !== QUANTITY_PATH) return null;
  if (Object.keys(before).some((k) => k !== QUANTITY_PATH && !sameValue(live[k], before[k]))) return null;
  const [had, left, now] = [before[QUANTITY_PATH], update[QUANTITY_PATH], live[QUANTITY_PATH]];
  if (typeof had !== "number" || typeof left !== "number" || typeof now !== "number") return null;
  const after = now - (had - left);
  return after < 0 ? null : [now, after];
}

// The steps a record still has, in order.
export function unfinishedSteps(steps: StepResults, applicable: readonly PendingStep[]): PendingStep[] {
  return PENDING_STEPS.filter((s) => applicable.includes(s) && !(s in steps));
}
