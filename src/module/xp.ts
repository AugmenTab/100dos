export type ExperienceTransactionType = "reward" | "purchase" | "refund";

export const EXPERIENCE_TRANSACTION_TYPES: ExperienceTransactionType[] = ["reward", "purchase", "refund"];

export type ExperienceLedgerItem = {
  id: string;
  type: ExperienceTransactionType;
  description: string;
  value: number;
  recordedBy: string | null;
  worldTime: number | null;
  realTime: number;
};

// Authored: the ledger is the only record. Earned, Spent, Available and
// Tier are derived from it on every preparation (xpSummary) and are never
// stored.
export type ExperienceLedgerSource = {
  ledger: ExperienceLedgerItem[];
};

export type ExperienceSummary = {
  earned: number;
  spent: number;
  available: number;
  // Null when Spent isn't a safe integer, so no Tier can be determined.
  tier: number | null;
};

// The prepared shape of `system.xp`.
export type ExperienceLedger = ExperienceLedgerSource & ExperienceSummary;

// Rows a ledger fold couldn't use as an ordinary transaction. They are
// still counted as written (never reinterpreted); the diagnostic only says
// the row looks wrong.
export type LedgerRowProblem = { id: string; problem: "notFiniteInteger" | "negative" };

// The upper bound of an XP Tier: Tier 0 is 0–500, and each later Tier
// doubles it (Tier 1 501–1000, Tier 2 1001–2000, … Tier 9 128001–256000).
// Mythic's table ends at Tier 8; the sequence continues without a ceiling.
export function xpTierMaximum(tier: number): number {
  return 500 * 2 ** tier;
}

// The Tier a total of spent XP falls in. Zero or less is Tier 0. Null for
// input that isn't a safe integer, rather than an endless or meaningless
// answer. The logarithm gives a candidate that is checked against the
// exact limits, so floating point never misplaces a boundary.
export function xpTier(spent: number): number | null {
  if (!Number.isSafeInteger(spent)) return null;
  if (spent <= xpTierMaximum(0)) return 0;
  let tier = Math.max(1, Math.ceil(Math.log2(spent / 500)));
  while (tier > 1 && spent <= xpTierMaximum(tier - 1)) tier -= 1;
  while (spent > xpTierMaximum(tier)) tier += 1;
  return tier;
}

// Shared by both ledgers: ordinary rows are nonnegative whole amounts.
export function ledgerRowProblem(row: { id: string; value: number }): LedgerRowProblem | null {
  if (!Number.isSafeInteger(row.value)) return { id: row.id, problem: "notFiniteInteger" };
  if (row.value < 0) return { id: row.id, problem: "negative" };
  return null;
}

// One fold over the ledger. Rewards add to Earned; purchases add to Spent;
// refunds take from Spent. Available is Earned less net Spent, and may go
// negative: an overspent character is shown as one, never clamped.
// Tier follows net Spent: XP makes a character more capable only once it
// buys something, so a reward alone never raises it and a refund may lower it.
export function xpSummary(ledger: readonly ExperienceLedgerItem[]): ExperienceSummary & { problems: LedgerRowProblem[] } {
  let earned = 0;
  let spent = 0;
  const problems: LedgerRowProblem[] = [];
  for (const row of ledger) {
    const problem = ledgerRowProblem(row);
    if (problem) problems.push(problem);
    if (!Number.isFinite(row.value)) continue;
    if (row.type === "reward") earned += row.value;
    else if (row.type === "purchase") spent += row.value;
    else if (row.type === "refund") spent -= row.value;
  }
  return { earned, spent, available: earned - spent, tier: xpTier(spent), problems };
}

function experienceLedgerItemField(): foundry.data.fields.SchemaField {
  const { SchemaField, StringField, NumberField } = foundry.data.fields;
  return new SchemaField({
    id: new StringField({ required: true, initial: () => foundry.utils.randomID() }),
    type: new StringField({ required: true, initial: "reward", choices: EXPERIENCE_TRANSACTION_TYPES }),
    description: new StringField({ required: true, initial: "" }),
    value: new NumberField({ required: true, initial: 0, integer: true }),
    recordedBy: new StringField({ required: true, nullable: true, initial: null }),
    worldTime: new NumberField({ required: true, nullable: true, initial: null }),
    realTime: new NumberField({ required: true, initial: () => Date.now() }),
  });
}

// Only the ledger is stored. Summary fields from older development data
// are pruned on load and never read.
export function experienceLedgerField(): foundry.data.fields.SchemaField {
  const { SchemaField, ArrayField } = foundry.data.fields;
  return new SchemaField({
    ledger: new ArrayField(experienceLedgerItemField(), { required: true, initial: [] }),
  });
}
