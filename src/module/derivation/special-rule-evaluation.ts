import { type ActionSpecialRules, SPECIAL_RULES, SPECIAL_RULE_IDS, type SpecialRuleId, type SpecialRuleOverride } from "../items/special-rules.js";
import { type FormulaScope, evaluateFormula } from "./formula.js";
import { type ResolutionProblem, tidy } from "./numeric-override.js";

// ── Effective Special Rules ─────────────────────────────────────────────
//
// An Attack's rules after each layer's overrides, in order: the Action's
// own (applied to no rules at all), then, for an attack that fires
// ammunition, the installed Magazine's and the actual round's. The
// semantics are special-rules.ts's SpecialRuleOverride, with two
// distinctions its reference function can't make:
//   - a numeric rule enabled without a value (Override with no formula)
//     stays valueless, never 0; Add on it counts it as 0, as on an absent
//     rule, and Scale leaves it valueless;
//   - an operand that can't be evaluated makes the rule unresolved, with
//     the problem kept, rather than substituting 0 or 1. Later Add or
//     Scale can't resolve it; a later Override with a value, or Disabled,
//     replaces it. So does an Add or Scale whose result isn't a finite
//     number.
// Every step that changed the rule is kept with its source, for the
// pill's breakdown.

export type SpecialRuleStep = {
  source: string;
  operation: "enable" | "set" | "add" | "scale";
  // The evaluated operand; null for Enable, or when it couldn't be.
  operand: number | null;
};

export type EffectiveSpecialRule = {
  id: SpecialRuleId;
  nameKey: string;
  hasValue: boolean;
  // A numeric rule's value; null when it has none (enabled without one,
  // a boolean rule) or is unresolved.
  value: number | null;
  unresolved: boolean;
  steps: SpecialRuleStep[];
  problems: ResolutionProblem[];
};

export type SpecialRuleLayer = { source: string; rules: ActionSpecialRules | null | undefined };

type State = { value: number | null; unresolved: boolean; steps: SpecialRuleStep[]; problems: ResolutionProblem[] };

// An Add or Scale result: unresolved, with the problem, when it isn't a
// finite number.
function arithmetic(base: State, result: number | null, stepped: SpecialRuleStep, formula: string, problem: ResolutionProblem | null): State {
  const problems = problem ? [...base.problems, problem] : base.problems;
  const steps = [...base.steps, stepped];
  if (result !== null && !Number.isFinite(result)) {
    return { value: null, unresolved: true, steps, problems: [...problems, { source: stepped.source, formula, error: { kind: "notFinite" } }] };
  }
  return { value: result, unresolved: base.unresolved || stepped.operand === null, steps, problems };
}

function step(state: State | null, override: SpecialRuleOverride, id: SpecialRuleId, source: string, scope: FormulaScope): State | null {
  const numeric = SPECIAL_RULES[id].hasValue;
  if (override.mode === "disabled") return null;
  const evaluate = (formula: string): { operand: number | null; problem: ResolutionProblem | null } => {
    const result = evaluateFormula(formula, scope);
    return result.ok ? { operand: result.value, problem: null } : { operand: null, problem: { source, formula, error: result.errors } };
  };
  const base: State = state ?? { value: null, unresolved: false, steps: [], problems: [] };
  switch (override.mode) {
    case "override": {
      const formula = override.formula?.trim() ?? "";
      if (!numeric || formula === "") return { ...base, steps: [...base.steps, { source, operation: "enable", operand: null }] };
      const { operand, problem } = evaluate(formula);
      return {
        value: operand,
        unresolved: operand === null,
        steps: [...base.steps, { source, operation: "set", operand }],
        problems: problem ? [...base.problems, problem] : base.problems,
      };
    }
    case "add": {
      // Arithmetic needs a numeric rule; validation refuses anything else.
      if (!numeric) return state;
      const { operand, problem } = evaluate(override.formula);
      const unresolvedNow = base.unresolved || operand === null;
      return arithmetic(base, unresolvedNow ? null : tidy((base.value ?? 0) + operand!), { source, operation: "add", operand }, override.formula, problem);
    }
    case "scale": {
      // Scaling never establishes a rule.
      if (!numeric || state === null) return state;
      const { operand, problem } = evaluate(override.formula);
      const unresolvedNow = state.unresolved || operand === null;
      return arithmetic(state, unresolvedNow || state.value === null ? null : tidy(state.value * operand!), { source, operation: "scale", operand }, override.formula, problem);
    }
  }
}

export function effectiveSpecialRules(layers: readonly SpecialRuleLayer[], scope: FormulaScope): EffectiveSpecialRule[] {
  const states = new Map<SpecialRuleId, State | null>();
  for (const { source, rules } of layers) {
    for (const [id, override] of Object.entries(rules ?? {}) as [SpecialRuleId, SpecialRuleOverride | undefined][]) {
      if (!override || !Object.hasOwn(SPECIAL_RULES, id)) continue;
      states.set(id, step(states.get(id) ?? null, override, id, source, scope));
    }
  }
  return SPECIAL_RULE_IDS.flatMap((id) => {
    const state = states.get(id);
    if (!state) return [];
    return [{ id, nameKey: SPECIAL_RULES[id].name, hasValue: SPECIAL_RULES[id].hasValue, ...state }];
  });
}
