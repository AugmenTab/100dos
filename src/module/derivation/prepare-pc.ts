import { type BreakdownLabels, type ContainmentResolution, PLAIN_LABELS, resolveContainment } from "../items/containment.js";
import { localizedBreakdownLabels } from "../sheets/items/container-context.js";
import { xpSummary, type ExperienceSummary, type LedgerRowProblem } from "../xp.js";
import { financeSummary, type FinanceSummary } from "../finances.js";
import type { PcSource, PcSystem } from "../actors/pc.js";
import { type ActorCollection, type CollectableItem, collectActorItems } from "./collect.js";
import { type ConditionalNotes, conditionalNotesRecord } from "./conditional-notes.js";
import type { Diagnostics } from "./diagnostics.js";
import { type PhysicalTotals, physicalTotals } from "./physical.js";

// ── PC preparation ──────────────────────────────────────────────────────
//
// One run turns a PC's authored data and owned Items into its prepared
// statistics, in dependency order, carrying a typed context from stage to
// stage. Pure: no document writes, rolls, chat or side effects; the same
// input always gives the same output, and nothing derived last time is
// read as input (the authored source is the only input besides Items).
//
// Stages (each reads only what earlier ones produced):
//   1. collection   — one walk of the Items (collect.ts)
//   2. independent  — ledgers, physical accounting, Conditional Notes

export type DerivationText = {
  localize: (key: string) => string;
  format: (key: string, data: Record<string, string>) => string;
  number: (value: number) => string;
};

// Untranslated text, for tests and anywhere without a game: keys stay keys.
export const PLAIN_TEXT: DerivationText = {
  localize: (key) => key,
  format: (key) => key,
  number: (value) => String(value),
};

export type PcDerivationInput = {
  items: Iterable<CollectableItem>;
  source: PcSource;
  text?: DerivationText;
};

// Everything the run computed, for the Actor's own fields, the sheet, and
// later consumers (macros, future Tests), which read it instead of
// re-deriving anything.
export type PcDerivation = {
  collection: ActorCollection;
  containment: ContainmentResolution;
  physical: PhysicalTotals;
  xp: ExperienceSummary;
  finances: FinanceSummary & { carried: number };
  conditionalNotes: ConditionalNotes;
  diagnostics: Diagnostics;
};

function breakdownLabels(text: DerivationText): BreakdownLabels {
  if (text === PLAIN_TEXT) return PLAIN_LABELS;
  return localizedBreakdownLabels((key, data) => (data ? text.format(key, data) : text.localize(key)), text.number);
}

function reportLedger(problems: LedgerRowProblem[], diagnostics: Diagnostics, ledger: string): void {
  for (const { id, problem } of problems) {
    diagnostics.push({ code: problem === "negative" ? "ledgerRowNegative" : "ledgerRowNotInteger", target: ledger, detail: id });
  }
}

// Writes a run's results onto the prepared `actor.system`, replacing every
// derived field whole. Authored fields are never touched, so a run can't
// feed on what the last one wrote.
export function publishPc(system: PcSystem, derivation: PcDerivation): void {
  Object.assign(system.xp, derivation.xp);
  Object.assign(system.finances, derivation.finances);
  system.encumbrance.carried = derivation.physical.carriedActual;
  system.encumbrance.felt = derivation.physical.carriedFelt;
  system.encumbrance.total = derivation.physical.totalActual;
  system.conditionalNotes = derivation.conditionalNotes;
}

export function preparePc(input: PcDerivationInput): PcDerivation {
  const text = input.text ?? PLAIN_TEXT;
  const diagnostics: Diagnostics = [];

  // 1. Collection.
  const collection = collectActorItems(input.items, diagnostics);

  // 2. Independent of every statistic.
  const { problems: xpProblems, ...xp } = xpSummary(input.source.xp.ledger);
  reportLedger(xpProblems, diagnostics, "xp");
  if (xp.tier === null) diagnostics.push({ code: "xpTierUnavailable", detail: String(xp.earned) });
  const { problems: financeProblems, ...finance } = financeSummary(input.source.finances.ledger);
  reportLedger(financeProblems, diagnostics, "finances");
  const containment = resolveContainment(collection.graph, breakdownLabels(text));
  const physical = physicalTotals(containment);

  return {
    collection,
    containment,
    physical,
    xp,
    finances: { ...finance, carried: physical.carriedPrice },
    conditionalNotes: conditionalNotesRecord(collection.conditionalNotes),
    diagnostics,
  };
}
