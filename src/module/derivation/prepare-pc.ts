import { type BreakdownLabels, type ContainmentResolution, PLAIN_LABELS, resolveContainment } from "../items/containment.js";
import { localizedBreakdownLabels } from "../sheets/items/container-context.js";
import { xpSummary, type ExperienceSummary, type LedgerRowProblem } from "../xp.js";
import { financeSummary, type FinanceSummary } from "../finances.js";
import type { PcSource, PcSystem } from "../actors/pc.js";
import { type ActorCollection, type CollectableItem, collectActorItems } from "./collect.js";
import { type ConditionalNotes, conditionalNotesRecord } from "./conditional-notes.js";
import type { Diagnostics } from "./diagnostics.js";
import { type PhysicalTotals, physicalTotals } from "./physical.js";
import { type Composition, resolveComposition } from "./composition.js";
import { CHARACTERISTIC_STAGE_TARGETS, type CharacteristicStage, prepareCharacteristics } from "./characteristics.js";
import { type DerivationText, PLAIN_TEXT, derivationLabels } from "./labels.js";
import { CHARACTERISTIC_IDS } from "../characteristic.js";
import { RESOURCE_STAGE_TARGETS, type ResourceStage, prepareResources } from "./resources.js";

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
//   3. composition  — Race/Soldier Type/Template profile (composition.ts)
//   4. characteristics — values, modifiers, Mythic, Size and reach
//   5. resources    — Wounds/Fatigue/Luck maxima, Initiative, Perceptive
//                     Range, Education limit, Test modifiers
//
// Change targets no stage consumes yet are listed in `pendingTargets`:
// collected and kept, never silently dropped, until their stage exists.

export { type DerivationText, PLAIN_TEXT };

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
  composition: Composition;
  characteristics: CharacteristicStage;
  resources: ResourceStage;
  pendingTargets: string[];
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
  for (const id of CHARACTERISTIC_IDS) Object.assign(system.characteristics[id], derivation.characteristics.characteristics[id]);
  system.mythicCharacteristics = derivation.characteristics.mythic;
  system.size = derivation.characteristics.size;
  const resources = derivation.resources;
  system.wounds.max = resources.woundsMax.value;
  system.wounds.contributions = resources.woundsMax.contributions;
  system.fatigue.max = resources.fatigueMax.value;
  system.fatigue.contributions = resources.fatigueMax.contributions;
  system.fatigue.penalty = resources.tests.fatigue.value;
  // A run without a valid Luck maximum can't happen: Luck needs no
  // Characteristic.
  system.luck.max = resources.luckMax.value ?? 0;
  system.luck.contributions = resources.luckMax.contributions;
  system.initiative = { value: resources.initiative.value, contributions: resources.initiative.contributions };
  system.perceptiveRange = { value: resources.perceptiveRange.value, contributions: resources.perceptiveRange.contributions };
  system.education.max = resources.educationLimit.value;
  system.education.contributions = resources.educationLimit.contributions;
}

const CONSUMED_TARGETS: ReadonlySet<string> = new Set([...CHARACTERISTIC_STAGE_TARGETS, ...RESOURCE_STAGE_TARGETS]);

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

  // 3–4. Composition, then Characteristics.
  const labels = derivationLabels(text);
  const composition = resolveComposition(collection, diagnostics);
  const characteristics = prepareCharacteristics(composition, input.source.characteristics, collection.changes, labels, diagnostics);

  // 5. Resources and secondary statistics.
  const resources = prepareResources(
    characteristics,
    { wounds: input.source.wounds, fatigue: input.source.fatigue, luck: input.source.luck },
    collection.changes,
    labels,
    diagnostics,
  );
  const pendingTargets = [...collection.changes.keys()].filter((target) => !CONSUMED_TARGETS.has(target)).sort();

  return {
    composition,
    characteristics,
    resources,
    pendingTargets,
    collection,
    containment,
    physical,
    xp,
    finances: { ...finance, carried: physical.carriedPrice },
    conditionalNotes: conditionalNotesRecord(collection.conditionalNotes),
    diagnostics,
  };
}
