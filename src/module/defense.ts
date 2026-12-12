import { ACTION_TYPES, type ActionType } from "./items/action.js";
import { type DamageType, isDamageType } from "./items/damage.js";
import { SPECIAL_RULES, type SpecialRuleId, isSpecialRuleId } from "./items/special-rules.js";
import { identityKey } from "./identity.js";

// ── Defensive capabilities ──────────────────────────────────────────────
//
// One model for Resistances, Immunities and Vulnerabilities: a Defense
// answers an incoming event (an attack, a condition, an exposure) rather
// than modifying a static statistic, so it is not locational DR and never
// contributes to it. Items (and so Effects) grant Defenses while they
// contribute; nothing here executes one. Preparation gathers them with
// provenance (derivation/defenses.ts); Combat will apply them.
//
// Classification is presentation and intent only: a Resistance need not
// halve, a Vulnerability need not double. What a Defense does is its
// target and operation, and which events it answers is its match.

export type DefenseClassification = "resistance" | "immunity" | "vulnerability";
export const DEFENSE_CLASSIFICATIONS: readonly DefenseClassification[] = ["resistance", "immunity", "vulnerability"];

// What a Defense acts on. Each target allows only some operations
// (TARGET_RULES), so an invalid combination is never stored as executable.
export type DefenseTarget =
  | "damage"
  | "specialDamage"
  | "pierce"
  | "specialRule"
  | "specialDamageEffects"
  | "conditionApplication"
  | "conditionTest"
  | "conditionDuration"
  | "conditionSeverity"
  | "conditionPenalties"
  | "conditionResources"
  | "environmentalExposure"
  | "descriptive";

export const DEFENSE_TARGETS: readonly DefenseTarget[] = [
  "damage",
  "specialDamage",
  "pierce",
  "specialRule",
  "specialDamageEffects",
  "conditionApplication",
  "conditionTest",
  "conditionDuration",
  "conditionSeverity",
  "conditionPenalties",
  "conditionResources",
  "environmentalExposure",
  "descriptive",
];

// The event a target answers, which decides the criteria that can apply.
export type DefenseDomain = "attack" | "condition" | "environment" | "none";

// When a damage modifier applies, relative to Damage Resistance: halving
// 40 against DR 15 before DR leaves 5, after DR 12.5. Ordering against
// shields, Cover and Special Damage is Combat's to settle.
export type DamageStage = "beforeDr" | "afterDr";
export const DAMAGE_STAGES: readonly DamageStage[] = ["beforeDr", "afterDr"];

export type NumericOperationType = "add" | "scale" | "set";
export const NUMERIC_OPERATION_TYPES: readonly NumericOperationType[] = ["add", "scale", "set"];

// `value` is an authored expression, possibly dice ("1D10"); it is kept
// for execution and never rolled or evaluated during preparation.
export type DefenseOperation =
  | { kind: "numeric"; type: NumericOperationType; value: string; stage?: DamageStage }
  // Immunity: the event (damage, a Special Damage Effect, a condition's
  // application) doesn't happen to this recipient. Existing conditions
  // are not cured.
  | { kind: "prevent" }
  // A Special Rule doesn't apply to this recipient; the attack itself is
  // unchanged for everyone else.
  | { kind: "suppress" };

export type DefenseOperationKind = DefenseOperation["kind"];

type TargetRule = { domain: DefenseDomain; operations: readonly DefenseOperationKind[]; stage: boolean };

export const TARGET_RULES: Record<DefenseTarget, TargetRule> = {
  damage: { domain: "attack", operations: ["numeric", "prevent"], stage: true },
  specialDamage: { domain: "attack", operations: ["numeric", "prevent"], stage: true },
  pierce: { domain: "attack", operations: ["numeric"], stage: false },
  specialRule: { domain: "attack", operations: ["suppress", "numeric"], stage: false },
  specialDamageEffects: { domain: "attack", operations: ["prevent"], stage: false },
  conditionApplication: { domain: "condition", operations: ["prevent"], stage: false },
  conditionTest: { domain: "condition", operations: ["numeric"], stage: false },
  conditionDuration: { domain: "condition", operations: ["numeric"], stage: false },
  conditionSeverity: { domain: "condition", operations: ["numeric"], stage: false },
  conditionPenalties: { domain: "condition", operations: ["numeric"], stage: false },
  conditionResources: { domain: "condition", operations: ["numeric"], stage: false },
  environmentalExposure: { domain: "environment", operations: ["numeric"], stage: false },
  descriptive: { domain: "none", operations: [], stage: false },
};

// ── Matching ────────────────────────────────────────────────────────────

export type DefenseCriterion =
  | { type: "material"; value: string }
  | { type: "property"; value: string }
  | { type: "damageType"; value: DamageType }
  | { type: "specialRule"; value: SpecialRuleId }
  | { type: "actionType"; value: ActionType }
  | { type: "condition"; value: string };

export type DefenseCriterionType = DefenseCriterion["type"];

export const CRITERION_DOMAINS: Record<DefenseCriterionType, DefenseDomain> = {
  material: "attack",
  property: "attack",
  damageType: "attack",
  specialRule: "attack",
  actionType: "attack",
  condition: "condition",
};

export const CRITERION_TYPES = Object.keys(CRITERION_DOMAINS) as DefenseCriterionType[];

export type DefenseMatch = {
  all: DefenseCriterion[];
  any: DefenseCriterion[];
  exclude: DefenseCriterion[];
};

export type DefenseMatchList = keyof DefenseMatch;
export const MATCH_LISTS: readonly DefenseMatchList[] = ["all", "any", "exclude"];

export type Defense = {
  id: string;
  name: string;
  description: string;
  classification: DefenseClassification;
  target: DefenseTarget;
  // The Special Rule a specialRule target acts on.
  rule: SpecialRuleId | null;
  // The exposure an environmentalExposure target modifies ("Radiation"):
  // open, like a Material.
  exposure: string;
  // null only for a descriptive Defense.
  operation: DefenseOperation | null;
  match: DefenseMatch;
  // Defenses with one stacking identity are one rule however many sources
  // grant it. None contributes independently. Never derived from names.
  stacking: string | null;
};

export function blankDefense(id: string, name: string): Defense {
  return {
    id,
    name,
    description: "",
    classification: "resistance",
    target: "damage",
    rule: null,
    exposure: "",
    operation: { kind: "numeric", type: "scale", value: "0.5", stage: "beforeDr" },
    match: { all: [], any: [], exclude: [] },
    stacking: null,
  };
}

// The facts about an incoming event a match is judged against. A
// dimension the event doesn't describe is absent (undefined): a criterion
// on it is undetermined, never a silent match.
export type AttackContext = {
  domain: "attack";
  materials?: readonly string[];
  properties?: readonly string[];
  damageTypes?: readonly DamageType[];
  specialRules?: readonly SpecialRuleId[];
  actionType?: ActionType;
};

export type ConditionContext = { domain: "condition"; conditions?: readonly string[] };

// `exposure`: the exposure the event is ("Radiation"), compared as an
// open identity with an environmentalExposure Defense's own.
export type EnvironmentContext = { domain: "environment"; exposure?: string };

export type DefenseContext = AttackContext | ConditionContext | EnvironmentContext;

export type MatchResult = "match" | "noMatch" | "undetermined";

const holds = (values: readonly string[] | undefined, value: string): boolean | null =>
  values === undefined ? null : values.some((candidate) => identityKey(candidate) === identityKey(value));

// Whether one criterion holds for the event: true, false, or null when the
// event doesn't describe that dimension (or is another domain's).
export function criterionHolds(criterion: DefenseCriterion, context: DefenseContext): boolean | null {
  if (context.domain === "attack") {
    switch (criterion.type) {
      case "material":
        return holds(context.materials, criterion.value);
      case "property":
        return holds(context.properties, criterion.value);
      case "damageType":
        return context.damageTypes === undefined ? null : context.damageTypes.includes(criterion.value);
      case "specialRule":
        return context.specialRules === undefined ? null : context.specialRules.includes(criterion.value);
      case "actionType":
        return context.actionType === undefined ? null : context.actionType === criterion.value;
      default:
        return null;
    }
  }
  if (context.domain === "condition" && criterion.type === "condition") return holds(context.conditions, criterion.value);
  return null;
}

// Every `all` criterion holds; at least one `any` criterion holds, when
// there are any; no `exclude` criterion holds. A rule applies once when the
// whole match succeeds, however many criteria hold. A criterion that can't
// be judged makes the result undetermined rather than a match, unless the
// match already fails on criteria that can be.
export function defenseMatches(match: DefenseMatch, context: DefenseContext): MatchResult {
  let undetermined = false;
  for (const criterion of match.all) {
    const result = criterionHolds(criterion, context);
    if (result === false) return "noMatch";
    if (result === null) undetermined = true;
  }
  for (const criterion of match.exclude) {
    const result = criterionHolds(criterion, context);
    if (result === true) return "noMatch";
    if (result === null) undetermined = true;
  }
  if (match.any.length > 0) {
    const results = match.any.map((criterion) => criterionHolds(criterion, context));
    if (!results.includes(true)) return results.includes(null) ? "undetermined" : "noMatch";
  }
  return undetermined ? "undetermined" : "match";
}

// Whether the event is the subject a named target acts on: the Special
// Rule a specialRule Defense names among the attack's rules, the exposure
// an environmentalExposure Defense names. True for targets that name
// nothing; null when the event doesn't say.
export function namedTargetHolds(defense: Defense, context: DefenseContext): boolean | null {
  if (defense.target === "specialRule") {
    if (context.domain !== "attack" || context.specialRules === undefined) return null;
    return defense.rule !== null && context.specialRules.includes(defense.rule);
  }
  if (defense.target === "environmentalExposure") {
    if (context.domain !== "environment" || context.exposure === undefined) return null;
    return identityKey(context.exposure) === identityKey(defense.exposure);
  }
  return true;
}

// Whether a Defense answers the event: the target's domain is the event's,
// the event is the subject a named target acts on, and its match
// succeeds. Each part is match, noMatch or undetermined; a part that fails
// decides, otherwise one that can't be judged leaves it undetermined.
export function defenseApplies(defense: Defense, context: DefenseContext): MatchResult {
  const domain = TARGET_RULES[defense.target].domain;
  if (domain === "none" || domain !== context.domain) return "noMatch";
  const named = namedTargetHolds(defense, context);
  if (named === false) return "noMatch";
  const matched = defenseMatches(defense.match, context);
  if (matched === "noMatch") return "noMatch";
  return named === null ? "undetermined" : matched;
}

// ── Validation ──────────────────────────────────────────────────────────

export type DefenseErrorCode =
  | "blankName"
  | "classification"
  | "target"
  | "rule"
  | "exposure"
  | "operation"
  | "operand"
  | "stage"
  | "criterion"
  | "criterionDomain"
  | "stacking";

const isClassification = (value: unknown): value is DefenseClassification => DEFENSE_CLASSIFICATIONS.includes(value as DefenseClassification);
const isTarget = (value: unknown): value is DefenseTarget => DEFENSE_TARGETS.includes(value as DefenseTarget);

function criterionValid(criterion: unknown): criterion is DefenseCriterion {
  if (criterion === null || typeof criterion !== "object") return false;
  const { type, value, ...rest } = criterion as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || typeof value !== "string") return false;
  switch (type) {
    case "material":
    case "property":
    case "condition":
      return identityKey(value) !== "";
    case "damageType":
      return isDamageType(value);
    case "specialRule":
      return isSpecialRuleId(value);
    case "actionType":
      return Object.hasOwn(ACTION_TYPES, value);
    default:
      return false;
  }
}

// The operations a Defense may use: its target's, except that a numeric
// operation on a Special Rule needs a rule with a numerical parameter
// (Flame X can be reduced; Headshot can only be suppressed).
export function allowedOperations(target: DefenseTarget, specialRule: unknown): readonly DefenseOperationKind[] {
  const operations = TARGET_RULES[target].operations;
  if (target !== "specialRule" || !isSpecialRuleId(specialRule) || SPECIAL_RULES[specialRule].hasValue) return operations;
  return operations.filter((kind) => kind !== "numeric");
}

function operationErrors(target: DefenseTarget, specialRule: unknown, operation: unknown): DefenseErrorCode[] {
  const rule = TARGET_RULES[target];
  const allowed = allowedOperations(target, specialRule);
  if (rule.operations.length === 0) return operation === null ? [] : ["operation"];
  if (operation === null || typeof operation !== "object") return ["operation"];
  const { kind, type, value, stage, ...rest } = operation as Record<string, unknown>;
  if (!allowed.includes(kind as DefenseOperationKind) || Object.keys(rest).length > 0) return ["operation"];
  if (kind !== "numeric") return type === undefined && value === undefined && stage === undefined ? [] : ["operation"];
  const errors: DefenseErrorCode[] = [];
  if (!NUMERIC_OPERATION_TYPES.includes(type as NumericOperationType)) errors.push("operation");
  if (typeof value !== "string" || value.trim() === "") errors.push("operand");
  if (rule.stage ? !DAMAGE_STAGES.includes(stage as DamageStage) : stage !== undefined) errors.push("stage");
  return errors;
}

// What is wrong with a Defense, as error codes (DOS100.defense.errors.*).
export function defenseErrors(value: unknown): DefenseErrorCode[] {
  if (value === null || typeof value !== "object") return ["target"];
  const defense = value as Record<string, unknown>;
  const errors = new Set<DefenseErrorCode>();
  if (typeof defense["name"] !== "string" || defense["name"].trim() === "") errors.add("blankName");
  if (!isClassification(defense["classification"])) errors.add("classification");
  const target = defense["target"];
  if (!isTarget(target)) return [...errors, "target"];
  if (target === "specialRule" ? !isSpecialRuleId(defense["rule"]) : defense["rule"] !== null) errors.add("rule");
  const exposure = defense["exposure"];
  if (typeof exposure !== "string" || (target === "environmentalExposure") !== (identityKey(exposure) !== "")) errors.add("exposure");
  for (const code of operationErrors(target, defense["rule"], defense["operation"])) errors.add(code);
  const match = defense["match"] as Record<string, unknown> | null | undefined;
  const domain = TARGET_RULES[target].domain;
  for (const list of MATCH_LISTS) {
    const criteria = match?.[list];
    if (!Array.isArray(criteria)) {
      errors.add("criterion");
      continue;
    }
    for (const criterion of criteria) {
      if (!criterionValid(criterion)) errors.add("criterion");
      else if (CRITERION_DOMAINS[criterion.type] !== domain) errors.add("criterionDomain");
    }
  }
  const stacking = defense["stacking"];
  if (stacking !== null && (typeof stacking !== "string" || identityKey(stacking) === "")) errors.add("stacking");
  return [...errors];
}

// ── Editing ─────────────────────────────────────────────────────────────

// The Defense made valid in shape for a target and operation kind (the
// kind allowed for the target and its Special Rule, else the first
// allowed): a stage only where the target has one, a rule only for a
// Special Rule target, an exposure only for an exposure target, and only
// criteria the target's events can describe. What the author wrote is
// kept wherever it still fits.
export function shapeDefense(defense: Defense, target: DefenseTarget, kind: DefenseOperationKind | null = defense.operation?.kind ?? null): Defense {
  const rule = TARGET_RULES[target];
  const specialRule = target === "specialRule" ? (defense.rule ?? "headshot") : null;
  const allowed = allowedOperations(target, specialRule);
  const chosen = kind !== null && allowed.includes(kind) ? kind : (allowed[0] ?? null);
  let operation: DefenseOperation | null = null;
  if (chosen === "numeric") {
    const previous = defense.operation?.kind === "numeric" ? defense.operation : { type: "add" as const, value: "", stage: undefined };
    operation = { kind: "numeric", type: previous.type, value: previous.value, ...(rule.stage ? { stage: previous.stage ?? "beforeDr" } : {}) };
  } else if (chosen !== null) {
    operation = { kind: chosen };
  }
  const inDomain = (criteria: DefenseCriterion[]) => criteria.filter((c) => CRITERION_DOMAINS[c.type] === rule.domain);
  return {
    ...defense,
    target,
    operation,
    rule: specialRule,
    exposure: target === "environmentalExposure" ? defense.exposure : "",
    match: { all: inDomain(defense.match.all), any: inDomain(defense.match.any), exclude: inDomain(defense.match.exclude) },
  };
}

// A blank criterion of a type: the first value of a closed vocabulary, or
// empty for an open identity.
export function blankCriterion(type: DefenseCriterionType): DefenseCriterion {
  switch (type) {
    case "damageType":
      return { type, value: "universal" };
    case "specialRule":
      return { type, value: "headshot" };
    case "actionType":
      return { type, value: "meleeAttack" };
    default:
      return { type, value: "" };
  }
}

// ── Item data ───────────────────────────────────────────────────────────

export function defensesOf(system: unknown): Defense[] {
  const defenses = (system as { defenses?: unknown } | null | undefined)?.defenses;
  return Array.isArray(defenses) ? (defenses as Defense[]) : [];
}

export function upsertDefense(defenses: readonly Defense[], defense: Defense): Defense[] {
  return defenses.some((d) => d.id === defense.id) ? defenses.map((d) => (d.id === defense.id ? defense : d)) : [...defenses, defense];
}

export function removeDefense(defenses: readonly Defense[], id: string): Defense[] {
  return defenses.filter((d) => d.id !== id);
}

// An Item's Defenses, each validated whole; ids are unique.
export function defensesField(): foundry.data.fields.ArrayField {
  const { ArrayField, ObjectField } = foundry.data.fields;
  return new ArrayField(new ObjectField({ required: true }), {
    required: true,
    initial: [],
    validate: (value: unknown) => {
      if (!Array.isArray(value)) throw new Error("defenses must be a list");
      const problems = value.flatMap((defense, i) => defenseErrors(defense).map((code) => `defenses.${i}: ${code}`));
      const ids = value.map((defense) => (defense as { id?: unknown })?.id);
      if (ids.some((id) => typeof id !== "string" || id === "")) problems.push("defenses: every Defense needs an id");
      if (new Set(ids).size !== ids.length) problems.push("defenses: duplicate ids");
      if (problems.length > 0) throw new Error(problems.join("; "));
    },
  });
}
