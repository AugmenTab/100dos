import { type LedgerRowProblem, ledgerRowProblem } from "./xp.js";

export type FinanceTransactionType = "income" | "purchase";

export const FINANCE_TRANSACTION_TYPES: FinanceTransactionType[] = ["income", "purchase"];

export type FinanceLedgerItem = {
  id: string;
  type: FinanceTransactionType;
  description: string;
  value: number;
  recordedBy: string | null;
  worldTime: number | null;
  realTime: number;
};

// Authored: the ledger is the only record.
export type FinancesSource = {
  ledger: FinanceLedgerItem[];
};

export type FinanceSummary = {
  received: number;
  spent: number;
  available: number;
};

// The prepared shape of `system.finances`. `carried` is the inclusive
// Price of everything the Actor carries (see physicalTotals), distinct
// from Available (wealth) and not from the ledger.
export type Finances = FinancesSource & FinanceSummary & { carried: number };

// One fold over the ledger: income adds to Received, purchases to Spent.
// Available is Received less Spent and is never clamped. Deleting an Item
// or changing a selection never writes a refund.
export function financeSummary(ledger: readonly FinanceLedgerItem[]): FinanceSummary & { problems: LedgerRowProblem[] } {
  let received = 0;
  let spent = 0;
  const problems: LedgerRowProblem[] = [];
  for (const row of ledger) {
    const problem = ledgerRowProblem(row);
    if (problem) problems.push(problem);
    if (!Number.isFinite(row.value)) continue;
    if (row.type === "income") received += row.value;
    else if (row.type === "purchase") spent += row.value;
  }
  return { received, spent, available: received - spent, problems };
}

function financeLedgerItemField(): foundry.data.fields.SchemaField {
  const { SchemaField, StringField, NumberField } = foundry.data.fields;
  return new SchemaField({
    id: new StringField({ required: true, initial: () => foundry.utils.randomID() }),
    type: new StringField({ required: true, initial: "income", choices: FINANCE_TRANSACTION_TYPES }),
    description: new StringField({ required: true, initial: "" }),
    value: new NumberField({ required: true, initial: 0, integer: true }),
    recordedBy: new StringField({ required: true, nullable: true, initial: null }),
    worldTime: new NumberField({ required: true, nullable: true, initial: null }),
    realTime: new NumberField({ required: true, initial: () => Date.now() }),
  });
}

// Only the ledger is stored; the summary and carried value are derived.
export function financesField(): foundry.data.fields.SchemaField {
  const { SchemaField, ArrayField } = foundry.data.fields;
  return new SchemaField({
    ledger: new ArrayField(financeLedgerItemField(), { required: true, initial: [] }),
  });
}
