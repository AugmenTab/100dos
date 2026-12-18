import { FINANCE_TRANSACTION_TYPES, type FinanceLedgerItem } from "./finances.js";
import { type LedgerKind, isLedgerKind, ledgerWithout } from "./ledger-view.js";

// ── Ledger row operations (Phase 18-R review) ───────────────────────────
//
// A row's deletion (either ledger) and a Finance append are plans run by
// the Actor transaction executor (ledger-commit.ts), on the same per-Actor
// queue as XP operations (xp-operation-commit.ts, which appends every XP
// entry). Each is applied to the ledger *as stored at its turn*, never to
// a copy the requester read, so no write can drop an entry another wrote
// meanwhile or bring back one deleted meanwhile. A deletion names its row
// by stable id; an id already gone is a no-op.

export type LedgerPlan = { op: "delete"; kind: LedgerKind; id: string } | { op: "append"; kind: "finances"; entry: FinanceLedgerItem };

const isWholeNumber = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);

// A Finance row as the data model stores it; untrusted over a User query.
export function isFinanceLedgerItem(value: unknown): value is FinanceLedgerItem {
  if (value === null || typeof value !== "object") return false;
  const row = value as Partial<FinanceLedgerItem>;
  return (
    typeof row.id === "string" &&
    row.id !== "" &&
    (FINANCE_TRANSACTION_TYPES as unknown[]).includes(row.type) &&
    typeof row.description === "string" &&
    isWholeNumber(row.value) &&
    (row.recordedBy === null || typeof row.recordedBy === "string") &&
    (row.worldTime === null || (typeof row.worldTime === "number" && Number.isFinite(row.worldTime))) &&
    typeof row.realTime === "number" &&
    Number.isFinite(row.realTime)
  );
}

export function isLedgerPlan(value: unknown): value is LedgerPlan {
  if (value === null || typeof value !== "object") return false;
  const plan = value as Record<string, unknown>;
  if (plan["op"] === "delete") return isLedgerKind(plan["kind"]) && typeof plan["id"] === "string" && plan["id"] !== "";
  if (plan["op"] === "append") return plan["kind"] === "finances" && isFinanceLedgerItem(plan["entry"]);
  return false;
}

// The ledger after the plan, from the ledger as it is now; null when
// nothing is to be written (the row to delete is already gone, or the
// entry to append is already there).
export function ledgerAfter<T extends { id: string }>(current: readonly T[], plan: LedgerPlan): T[] | null {
  if (plan.op === "delete") return ledgerWithout(current, plan.id);
  if (current.some((row) => row.id === plan.entry.id)) return null;
  return [...current, plan.entry as unknown as T];
}

// Whether the stored ledger reads back as planned.
export function ledgerPlanLanded(current: readonly { id: string }[], plan: LedgerPlan): boolean {
  const present = current.some((row) => row.id === (plan.op === "delete" ? plan.id : plan.entry.id));
  return plan.op === "delete" ? !present : present;
}
