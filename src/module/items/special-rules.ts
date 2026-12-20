export type SpecialRuleId =
  | "acid"
  | "airburst"
  // A Medieval Ages rule of its own, independent of Spike: an Arrow that
  // deals at least 4 damage to Wounds lodges (embedded-objects.ts).
  | "arrow"
  | "blast"
  | "cauterize"
  | "cryo"
  | "diceMinimum"
  | "electrified"
  | "emp"
  | "flame"
  | "gravimetric"
  | "gravity"
  | "hardlight"
  | "headshot"
  | "homing"
  | "kill"
  | "kinetic"
  | "longBarrel"
  | "needle"
  | "nonlethal"
  | "overheat"
  | "penetrating"
  | "rechargeRate"
  | "shortRangePenalty"
  | "singleUse"
  | "slow"
  | "spike"
  | "spin"
  | "spread"
  | "sticky"
  | "stun"
  | "tranquilize"
  | "vehicleLock";

// How an Action, an Ammunition, or a Magazine changes one Special Rule of
// the Attack it applies to. An absent entry inherits the rule unchanged.
//   disabled  — removes the rule (for an Action: the rule is off).
//   override  — sets the rule: enables a boolean rule, or sets a numeric
//               rule's value to `formula` (no formula enables it as-is).
//   add       — numeric rules only: adds `formula`. An absent rule counts
//               as 0, so Add on an absent rule establishes it.
//   scale     — numeric rules only: multiplies by `formula`. An absent rule
//               stays absent; scaling never establishes a rule.
export type SpecialRuleOverride =
  | { mode: "disabled" }
  | { mode: "override"; formula?: string }
  | { mode: "add"; formula: string }
  | { mode: "scale"; formula: string };

export type SpecialRuleMode = SpecialRuleOverride["mode"];

export type ActionSpecialRules = Partial<Record<SpecialRuleId, SpecialRuleOverride>>;

export type SpecialRuleEntry = {
  name: string;
  hasValue: boolean;
};

export const SPECIAL_RULES: Record<SpecialRuleId, SpecialRuleEntry> = {
  acid:              { name: "DOS100.action.specialRules.acid",              hasValue: true  },
  airburst:          { name: "DOS100.action.specialRules.airburst",          hasValue: true  },
  arrow:             { name: "DOS100.action.specialRules.arrow",             hasValue: false },
  blast:             { name: "DOS100.action.specialRules.blast",             hasValue: true  },
  cauterize:         { name: "DOS100.action.specialRules.cauterize",         hasValue: false },
  cryo:              { name: "DOS100.action.specialRules.cryo",              hasValue: true  },
  diceMinimum:       { name: "DOS100.action.specialRules.diceMinimum",       hasValue: true  },
  electrified:       { name: "DOS100.action.specialRules.electrified",       hasValue: true  },
  emp:               { name: "DOS100.action.specialRules.emp",               hasValue: true  },
  flame:             { name: "DOS100.action.specialRules.flame",             hasValue: true  },
  gravimetric:       { name: "DOS100.action.specialRules.gravimetric",       hasValue: true  },
  gravity:           { name: "DOS100.action.specialRules.gravity",           hasValue: true  },
  hardlight:         { name: "DOS100.action.specialRules.hardlight",         hasValue: false },
  headshot:          { name: "DOS100.action.specialRules.headshot",          hasValue: false },
  homing:            { name: "DOS100.action.specialRules.homing",            hasValue: false },
  kill:              { name: "DOS100.action.specialRules.kill",              hasValue: true  },
  kinetic:           { name: "DOS100.action.specialRules.kinetic",           hasValue: false },
  longBarrel:        { name: "DOS100.action.specialRules.longBarrel",        hasValue: false },
  needle:            { name: "DOS100.action.specialRules.needle",            hasValue: true  },
  nonlethal:         { name: "DOS100.action.specialRules.nonlethal",         hasValue: false },
  overheat:          { name: "DOS100.action.specialRules.overheat",          hasValue: true  },
  penetrating:       { name: "DOS100.action.specialRules.penetrating",       hasValue: false },
  rechargeRate:      { name: "DOS100.action.specialRules.rechargeRate",      hasValue: true  },
  shortRangePenalty: { name: "DOS100.action.specialRules.shortRangePenalty", hasValue: false },
  singleUse:         { name: "DOS100.action.specialRules.singleUse",         hasValue: false },
  slow:              { name: "DOS100.action.specialRules.slow",              hasValue: false },
  spike:             { name: "DOS100.action.specialRules.spike",             hasValue: false },
  spin:              { name: "DOS100.action.specialRules.spin",              hasValue: true  },
  spread:            { name: "DOS100.action.specialRules.spread",            hasValue: false },
  sticky:            { name: "DOS100.action.specialRules.sticky",            hasValue: false },
  stun:              { name: "DOS100.action.specialRules.stun",              hasValue: true  },
  tranquilize:       { name: "DOS100.action.specialRules.tranquilize",       hasValue: true  },
  vehicleLock:       { name: "DOS100.action.specialRules.vehicleLock",       hasValue: false },
};

export const SPECIAL_RULE_IDS = Object.keys(SPECIAL_RULES) as SpecialRuleId[];

export function isSpecialRuleId(value: unknown): value is SpecialRuleId {
  return typeof value === "string" && Object.hasOwn(SPECIAL_RULES, value);
}

// ── Presentation ─────────────────────────────────────────────────────────
// How a Special Rule reads everywhere (Combat and its comparison, the
// Action editor, Ammunition, Magazine and outcome summaries): its
// localized name, then any value in parentheses, "Acid (2)", "Kill (0)".
// The value is a resolved number (zero included), "?" when it can't be
// resolved, or an authored operation ("=X", "+X", "×X"), so a modifier
// never reads as a resolved value. A rule without a value is its name.
// `format` is game.i18n.format or its stand-in.
export type SpecialRuleFormat = (key: string, data: Record<string, string>) => string;

export function specialRuleText(format: SpecialRuleFormat, name: string, value: string | null): string {
  return value === null ? name : format("DOS100.specialRule.withValue", { name, value });
}

// An authored override: enabled ("+ Name"), removed ("− Name"), or its
// operation on the value. `display` shortens a long formula for a pill.
export function authoredSpecialRuleText(format: SpecialRuleFormat, name: string, override: SpecialRuleOverride, display = (formula: string) => formula): string {
  switch (override.mode) {
    case "disabled":
      return format("DOS100.specialRule.removed", { name });
    case "override":
      return override.formula ? specialRuleText(format, name, `=${display(override.formula)}`) : format("DOS100.specialRule.enabled", { name });
    case "add": {
      // A negative addend keeps its own sign rather than reading "+-1".
      const shown = display(override.formula);
      return specialRuleText(format, name, override.formula.trimStart().startsWith("-") ? shown : `+${shown}`);
    }
    case "scale":
      return specialRuleText(format, name, `×${display(override.formula)}`);
  }
}

// The editor's row modes: "inherit" is the absence of an override.
export type SpecialRuleRowMode = "inherit" | SpecialRuleMode;

// The modes an editor offers for a rule. Numeric rules support every
// operation; a boolean rule can only be enabled (override) or removed.
export function specialRuleModes(id: SpecialRuleId): SpecialRuleRowMode[] {
  return SPECIAL_RULES[id].hasValue
    ? ["inherit", "disabled", "override", "add", "scale"]
    : ["inherit", "disabled", "override"];
}

export function normalizeSpecialRules(
  rows: Array<{ id: SpecialRuleId; mode: SpecialRuleRowMode; formula?: string }>,
): ActionSpecialRules {
  const result: ActionSpecialRules = {};
  for (const { id, mode, formula } of rows) {
    if (mode === "inherit") continue;
    if (mode === "disabled") {
      result[id] = { mode: "disabled" };
      continue;
    }
    const hasValue = SPECIAL_RULES[id]?.hasValue === true;
    const trimmed = formula?.trim() ?? "";
    if (mode === "add" || mode === "scale") {
      // Arithmetic needs a numeric rule and an operand; anything else would
      // persist an operation with nothing to apply, so it is dropped.
      if (hasValue && trimmed !== "") result[id] = { mode, formula: trimmed };
      continue;
    }
    if (hasValue && trimmed !== "") {
      result[id] = { mode: "override", formula: trimmed };
    } else {
      result[id] = { mode: "override" };
    }
  }
  return result;
}

// Problems with a stored Special Rules override map, for validation.
export function specialRulesErrors(rules: unknown, path: string): string[] {
  if (rules === undefined || rules === null) return [];
  if (typeof rules !== "object" || Array.isArray(rules)) return [`${path} must be an object`];
  const errors: string[] = [];
  for (const [id, override] of Object.entries(rules as Record<string, unknown>)) {
    const at = `${path}.${id}`;
    if (!isSpecialRuleId(id)) {
      errors.push(`${at} is not a Special Rule`);
      continue;
    }
    if (override === null || typeof override !== "object") {
      errors.push(`${at} must be an object`);
      continue;
    }
    const { mode, formula } = override as { mode?: unknown; formula?: unknown };
    switch (mode) {
      case "disabled":
        break;
      case "override":
        if (formula !== undefined && typeof formula !== "string") errors.push(`${at}.formula must be a string`);
        if (typeof formula === "string" && formula !== "" && !SPECIAL_RULES[id].hasValue) {
          errors.push(`${at} has no value to set`);
        }
        break;
      case "add":
      case "scale":
        if (!SPECIAL_RULES[id].hasValue) errors.push(`${at} cannot ${mode} a rule without a value`);
        if (typeof formula !== "string" || formula.trim() === "") errors.push(`${at}.formula is required`);
        break;
      default:
        errors.push(`${at}.mode is invalid`);
    }
  }
  return errors;
}

// The reference semantics of one Special Rule override, for the future
// override evaluator: `original` is the rule's resolved value on the Attack
// (a number for a numeric rule, true for an enabled boolean rule, null when
// the rule is absent), `operand` the override's evaluated formula. Returns
// the resulting value, or null when the rule ends up absent.
export function applySpecialRuleOverride(
  original: number | true | null,
  override: SpecialRuleOverride | undefined,
  operand: number | null = null,
): number | true | null {
  if (override === undefined) return original;
  switch (override.mode) {
    case "disabled":
      return null;
    case "override":
      return operand ?? (original ?? true);
    case "add":
      // An absent numeric rule counts as zero, so Add establishes it.
      return (typeof original === "number" ? original : 0) + (operand ?? 0);
    case "scale":
      // Scaling an absent rule leaves it absent; scaling never establishes.
      return typeof original === "number" ? original * (operand ?? 1) : original;
  }
}
