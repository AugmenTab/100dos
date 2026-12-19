// ── Ledger presentation and row deletion (Phase 18-R.3) ─────────────────
//
// Both ledgers (XP and Finances) store their rows in creation order: a new
// transaction is appended, and nothing reorders the array, so an edited
// row keeps its place. The sheet can show that order as stored (oldest
// first) or reversed (newest first); the order is view state of the open
// sheet, never stored. Every row control names its transaction by its
// stable id, so sorting can never retarget an edit or a delete.

export type LedgerKind = "xp" | "finances";

export const LEDGER_KINDS: readonly LedgerKind[] = ["xp", "finances"];

export type LedgerOrder = "oldest" | "newest";

export function isLedgerKind(value: unknown): value is LedgerKind {
  return value === "xp" || value === "finances";
}

// The rows in the chosen order; the stored array is never changed.
export function orderedLedger<T>(rows: readonly T[], order: LedgerOrder): T[] {
  return order === "newest" ? [...rows].reverse() : [...rows];
}

export function nextLedgerOrder(order: LedgerOrder): LedgerOrder {
  return order === "oldest" ? "newest" : "oldest";
}

// The Game Date header's indicator: oldest first ascends (aria-sort and a
// small upward triangle), newest first descends (a downward one).
export function ledgerOrderIndicator(order: LedgerOrder): { sort: "ascending" | "descending"; icon: "fa-caret-up" | "fa-caret-down" } {
  return order === "oldest" ? { sort: "ascending", icon: "fa-caret-up" } : { sort: "descending", icon: "fa-caret-down" };
}

// The ledger without the row with this id, or null when no row has it
// (already deleted, say), so nothing is written.
export function ledgerWithout<T extends { id: string }>(ledger: readonly T[], id: string): T[] | null {
  const index = ledger.findIndex((row) => row.id === id);
  if (index === -1) return null;
  return [...ledger.slice(0, index), ...ledger.slice(index + 1)];
}
