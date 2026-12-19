import type { ChangeTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import type { ChangeIndex, CollectedChange } from "./collect.js";
import type { DiagnosticCode, Diagnostics } from "./diagnostics.js";
import { type FormulaError, type FormulaScope, evaluateFormula } from "./formula.js";

// ── Applying Changes ────────────────────────────────────────────────────
//
// Provisional policy, kept here so the owner can revise it in one place:
//   - Changes apply in a stable order: owning Item id, then Change id,
//     never the order Items happen to arrive in.
//   - One valid `set` replaces the stage's baseline. Several sets to the
//     same value are one replacement. Sets to different values have no
//     defined priority: each is diagnosed, and none applies (the baseline
//     stands), rather than an arbitrary last-wins.
//   - Every valid `add` is then summed.
//   - A statistic that must be whole is rounded down once, at the end,
//     never per Change; a floor (minimum) is applied after that.
//   - Replacement, rounding and the floor each appear as their own
//     Contribution, so the breakdown always sums to the value shown.
//     A statistic may leave rounding out (explainRounding: false), when
//     its exact terms explain the rounded-down total better (Carry Weight).
//   - A Change whose formula fails is diagnosed and contributes nothing.

export type Statistic = {
  value: number;
  contributions: Contribution[];
};

export type ChangeLabels = {
  set: (source: string) => string;
  rounding: string;
  minimum: string;
};

export const PLAIN_CHANGE_LABELS: ChangeLabels = {
  set: (source) => `${source} (set)`,
  rounding: "Rounding",
  minimum: "Minimum",
};

export type ApplyOptions = {
  scope: FormulaScope;
  labels: ChangeLabels;
  diagnostics: Diagnostics;
  // Round the result down to a whole number.
  integer?: boolean;
  // Whether rounding gets its own Contribution (default true). A statistic
  // whose breakdown should list only its exact terms (Carry Weight) opts
  // out: the rounded total is still the value.
  explainRounding?: boolean;
  // The lowest value the statistic may take.
  minimum?: number;
  // Whether this target accepts `set`. When it doesn't, a set is
  // diagnosed and ignored.
  allowSet?: boolean;
  // Give each Contribution this adds an identity (Contribution.key, and
  // itemId for one Change's own): a Change by its owner and id, the
  // replacement, rounding and floor by kind.
  keyed?: boolean;
};

const FORMULA_DIAGNOSTICS: Record<FormulaError["kind"], DiagnosticCode> = {
  empty: "formulaEmpty",
  syntax: "formulaSyntax",
  unknownReference: "formulaUnknownReference",
  unavailableReference: "formulaUnavailableReference",
  divisionByZero: "formulaDivisionByZero",
  notFinite: "formulaNotFinite",
};

function formulaDetail(error: FormulaError): string | undefined {
  switch (error.kind) {
    case "syntax":
      return error.detail;
    case "unknownReference":
    case "unavailableReference":
      return error.reference;
    default:
      return undefined;
  }
}

// The diagnostic for a formula that failed outside a Change (a Sense's
// range, say): the same code and detail a Change's failure would carry.
export function formulaFailure(error: FormulaError): { code: DiagnosticCode; detail?: string } {
  const detail = formulaDetail(error);
  return detail === undefined ? { code: FORMULA_DIAGNOSTICS[error.kind] } : { code: FORMULA_DIAGNOSTICS[error.kind], detail };
}

const byOwnerThenChange = (a: CollectedChange, b: CollectedChange) =>
  a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

// The Changes for every key that applies to one statistic, each once, in
// the stable application order. Overlapping selectors (allSkills and
// strSkills, say) can never apply one Change twice.
export function changesFor(index: ChangeIndex, targets: readonly ChangeTarget[]): CollectedChange[] {
  const seen = new Set<string>();
  const result: CollectedChange[] = [];
  for (const target of targets) {
    for (const change of index.get(target) ?? []) {
      const key = `${change.itemId}\u0000${change.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(change);
    }
  }
  return result.sort(byOwnerThenChange);
}

// Evaluates one Change, diagnosing a failure.
export function evaluateChange(change: CollectedChange, scope: FormulaScope, diagnostics: Diagnostics): number | null {
  const result = evaluateFormula(change.formula, scope);
  if (result.ok) return result.value;
  diagnostics.push({ code: FORMULA_DIAGNOSTICS[result.errors.kind], itemId: change.itemId, changeId: change.id, target: change.target, detail: formulaDetail(result.errors) });
  return null;
}

function tidy(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

// Applies Changes to a baseline. The baseline's own Contributions come
// first; everything this adds is explained after them.
// `replaced` says whether a `set` replaced the baseline, for statistics
// whose baseline may be missing (Unscalable reach).
export function applyChanges(baseline: Statistic, changes: readonly CollectedChange[], options: ApplyOptions): Statistic & { replaced: boolean } {
  const contributions = [...baseline.contributions];
  let value = baseline.value;
  const sets: { change: CollectedChange; value: number }[] = [];
  const adds: { change: CollectedChange; value: number }[] = [];
  for (const change of [...changes].sort(byOwnerThenChange)) {
    if (change.mode === "set" && options.allowSet === false) {
      options.diagnostics.push({ code: "unsupportedChangeMode", itemId: change.itemId, changeId: change.id, target: change.target, detail: "set" });
      continue;
    }
    const result = evaluateChange(change, options.scope, options.diagnostics);
    if (result === null) continue;
    (change.mode === "set" ? sets : adds).push({ change, value: result });
  }
  const identity = (key: string, itemId?: string) => (options.keyed ? (itemId === undefined ? { key } : { key, itemId }) : {});
  const distinct = new Set(sets.map((entry) => entry.value));
  if (distinct.size === 1) {
    const replacement = sets[0]!.value;
    const sources = [...new Set(sets.map((entry) => entry.change.sourceLabel))].join(", ");
    const owners = [...new Set(sets.map((entry) => entry.change.itemId))];
    contributions.push({ label: options.labels.set(sources), value: tidy(replacement - value), ...identity("set", owners.length === 1 ? owners[0] : undefined) });
    value = replacement;
  } else if (distinct.size > 1) {
    for (const { change } of sets) options.diagnostics.push({ code: "conflictingSets", itemId: change.itemId, changeId: change.id, target: change.target });
  }
  for (const { change, value: amount } of adds) {
    contributions.push({ label: change.sourceLabel, value: amount, ...identity(`change:${change.itemId}:${change.id}`, change.itemId) });
    value += amount;
  }
  value = tidy(value);
  if (options.integer && !Number.isInteger(value)) {
    const rounded = Math.floor(value);
    if (options.explainRounding !== false) contributions.push({ label: options.labels.rounding, value: tidy(rounded - value), ...identity("rounding") });
    value = rounded;
  }
  if (options.minimum !== undefined && value < options.minimum) {
    contributions.push({ label: options.labels.minimum, value: tidy(options.minimum - value), ...identity("minimum") });
    value = options.minimum;
  }
  return { value, contributions, replaced: distinct.size === 1 };
}
