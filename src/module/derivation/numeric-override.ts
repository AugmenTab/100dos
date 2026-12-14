import type { Contribution } from "../contribution.js";
import type { NumericOverride } from "../items/overrides.js";
import { type FormulaError, type FormulaScope, evaluateFormula } from "./formula.js";
import type { DerivationLabels } from "./labels.js";

// ── Resolved values and typed overrides ─────────────────────────────────
//
// A static statistic built from an authored formula and then the typed
// overrides (overrides.ts) of each layer that applies to it, in order.
// Every step is a Contribution, so the breakdown always sums to the value:
//   add    the operand
//   scale  the change scaling made ("<source> (×k)")
//   set    the change replacement made ("<source> (set)")
// A formula that can't be evaluated leaves the value unresolved (null),
// with the problem kept; nothing falls back to zero or one, and later
// layers can't resolve it again, except a `set`, which replaces it. So
// does arithmetic whose result isn't a finite number: finite operands
// don't guarantee a finite sum or product.

// A formula's own error, or a value its use can't take (a negative dice
// count).
export type ResolutionError = FormulaError | { kind: "negative" };

export type ResolutionProblem = {
  // Who authored the formula: an Item or layer label.
  source: string;
  formula: string;
  error: ResolutionError;
};

export type Resolved = {
  value: number | null;
  contributions: Contribution[];
  problems: ResolutionProblem[];
};

// Rounds off floating-point noise. A value too large to scale is kept as
// it is, never turned into Infinity here.
export function tidy(value: number): number {
  const scaled = value * 1e9;
  return Number.isFinite(scaled) ? Math.round(scaled) / 1e9 : value;
}

export function unresolved(problems: ResolutionProblem[] = []): Resolved {
  return { value: null, contributions: [], problems };
}

// The value unresolved with a problem, keeping what it had.
export function withProblem(current: Resolved, problem: ResolutionProblem): Resolved {
  return { ...current, value: null, problems: [...current.problems, problem] };
}

// An authored formula as the starting value, explained by its source.
export function resolveFormula(formula: string, scope: FormulaScope, source: string): Resolved {
  const result = evaluateFormula(formula, scope);
  if (!result.ok) return unresolved([{ source, formula, error: result.errors }]);
  return { value: result.value, contributions: result.value === 0 ? [] : [{ label: source, value: result.value }], problems: [] };
}

// A known starting value.
export function resolvedValue(value: number, source: string): Resolved {
  return { value, contributions: value === 0 ? [] : [{ label: source, value }], problems: [] };
}

export function applyNumericOverride(
  current: Resolved,
  override: NumericOverride | null | undefined,
  source: string,
  scope: FormulaScope,
  labels: DerivationLabels,
): Resolved {
  if (!override) return current;
  const operand = evaluateFormula(override.value, scope);
  if (!operand.ok) return withProblem(current, { source, formula: override.value, error: operand.errors });
  const k = operand.value;
  if (override.type === "set") {
    // A replacement needs no earlier value, so it resolves an unresolved one.
    const delta = current.value === null ? k : tidy(k - current.value);
    return { value: k, contributions: [...(current.value === null ? [] : current.contributions), { label: labels.changes.set(source), value: delta }], problems: current.problems };
  }
  if (current.value === null) return current;
  const overflow = { source, formula: override.value, error: { kind: "notFinite" } } as const;
  if (override.type === "add") {
    const sum = tidy(current.value + k);
    if (!Number.isFinite(sum)) return withProblem(current, overflow);
    return { value: sum, contributions: [...current.contributions, { label: source, value: k }], problems: current.problems };
  }
  const scaled = tidy(current.value * k);
  if (!Number.isFinite(scaled)) return withProblem(current, overflow);
  return {
    value: scaled,
    contributions: [...current.contributions, { label: labels.term("scaled", { source, factor: labels.text.number(k) }), value: tidy(scaled - current.value) }],
    problems: current.problems,
  };
}

// Rounds down once, explained as its own Contribution.
export function floorResolved(current: Resolved, labels: DerivationLabels): Resolved {
  if (current.value === null || Number.isInteger(current.value)) return current;
  const rounded = Math.floor(current.value);
  return { ...current, value: rounded, contributions: [...current.contributions, { label: labels.changes.rounding, value: tidy(rounded - current.value) }] };
}

// Raises to a floor, explained as its own Contribution.
export function minimumResolved(current: Resolved, minimum: number, labels: DerivationLabels): Resolved {
  if (current.value === null || current.value >= minimum) return current;
  return { ...current, value: minimum, contributions: [...current.contributions, { label: labels.changes.minimum, value: tidy(minimum - current.value) }] };
}
