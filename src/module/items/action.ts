import type { CharacteristicId } from "../characteristic.js";
import { type DamageDie, type DamageType, isDamageDie, isDamageType } from "./damage.js";
import { type DamageOverrides, damageOverridesErrors } from "./overrides.js";
import { type ActionSpecialRules, specialRulesErrors } from "./special-rules.js";
import { type FormulaScope, evaluateFormula } from "../derivation/formula.js";
import { identityErrors } from "../identity.js";
import { type ActionResponse, type EffectDelivery, type EvasionOverride, type FailureHandling, type TemplateDefinition, type TestOption, authoringErrors } from "./action-authoring.js";

export {
  DAMAGE_DICE,
  DAMAGE_TYPES,
  DAMAGE_TYPE_TAGS,
  normalizeDamageTypes,
  type DamageDie,
  type DamageType,
} from "./damage.js";
export {
  SPECIAL_RULES,
  normalizeSpecialRules,
  type ActionSpecialRules,
  type SpecialRuleEntry,
  type SpecialRuleId,
  type SpecialRuleOverride,
} from "./special-rules.js";

// Natural Attack is a distinct form of melee Attack (a punch, a horn, a
// tail strike), designated on the Action rather than its Item, so one
// Weapon can offer both Natural and ordinary Attacks.
export type ActionType =
  | "meleeAttack"
  | "naturalAttack"
  | "rangedAttack"
  | "thrownAttack"
  | "healing"
  | "other";

// The dice count is a formula, like Base Damage and Pierce, so it can
// depend on Actor and Item properties. Its future evaluation must resolve
// to a nonnegative integer.
export type DamageDice = {
  count: string;
  die: DamageDie;
};

// How much of the attacker's Strength Modifier (with Mythic Strength, which
// raises it for melee damage) an Attack adds to one figure.
export type StrengthScaling = "none" | "half" | "full";

export const STRENGTH_SCALINGS: Record<StrengthScaling, string> = {
  none: "DOS100.action.damage.strength.none",
  half: "DOS100.action.damage.strength.half",
  full: "DOS100.action.damage.strength.full",
};

export type ActionDamage = {
  dice: DamageDice;
  base: string;
  pierce: string;
  types: DamageType[];
  specialDamageBonus: string;
  // Strength added on top of the Base Damage and Pierce formulas, each
  // chosen on its own (a knife's Full to damage and Half to Pierce). Absent
  // is none: Strength is never implicit, and a formula that already names
  // @str.mod keeps meaning what it did.
  strength?: { base?: StrengthScaling; pierce?: StrengthScaling };
};

export type DamageRollContext = {
  maxD5: number;
  maxD10: number;
  maxDice: number;
};

export type OpposedTestOption =
  | { type: "characteristic"; characteristic: CharacteristicId }
  | { type: "skill"; name: string; identifier: string; characteristics: CharacteristicId[] };

export type ItemRef = {
  uuid: string;
  name: string;
  img: string;
};

export type OpposedTest = {
  options: OpposedTestOption[];
  targetFailureEffect: ItemRef | null;
};

// "default" is an unconstrained choice: the attacker picks how many hands
// to use when attacking. An Action only prescribes One- or Two-Handed use
// when the Attack itself requires it.
export type AttackHeld = "default" | "oneHanded" | "twoHanded";

// ── Firing ───────────────────────────────────────────────────────────────

// Only the fields meaningful to each firing mechanic exist on it. Rates
// and Drawback's preparation duration are formulas.
export type FiringType =
  | { type: "automatic"; rate: string }
  | { type: "semiAutomatic"; rate: string }
  | { type: "burst"; rate: string }
  | { type: "sustained"; rate: string }
  | { type: "pumpAction"; rate: string }
  | { type: "flintlock" }
  | { type: "drawback"; duration: string }
  | { type: "special" };

export type FiringTypeId = FiringType["type"];

// One way an Attack can be fired. Charging is not a firing type: any mode
// may additionally require a charge (a formula), or none (null).
export type FiringMode = {
  id: string;
  firing: FiringType;
  charge: string | null;
};

export type FiringModes = FiringMode[];

export const FIRING_TYPES: Record<FiringTypeId, string> = {
  automatic: "DOS100.action.firing.types.automatic",
  semiAutomatic: "DOS100.action.firing.types.semiAutomatic",
  burst: "DOS100.action.firing.types.burst",
  sustained: "DOS100.action.firing.types.sustained",
  pumpAction: "DOS100.action.firing.types.pumpAction",
  flintlock: "DOS100.action.firing.types.flintlock",
  drawback: "DOS100.action.firing.types.drawback",
  special: "DOS100.action.firing.types.special",
};

// Which parameter field a firing type exposes, if any.
export const FIRING_TYPE_PARAMETER: Record<FiringTypeId, "rate" | "duration" | null> = {
  automatic: "rate",
  semiAutomatic: "rate",
  burst: "rate",
  sustained: "rate",
  pumpAction: "rate",
  flintlock: null,
  drawback: "duration",
  special: null,
};

export function isFiringTypeId(value: unknown): value is FiringTypeId {
  return typeof value === "string" && Object.hasOwn(FIRING_TYPES, value);
}

// A valid firing of the given type, carrying over the parameter value when
// the old and new types share it (rate → rate), so changing type never
// leaves a stale field behind.
export function normalizeFiring(type: FiringTypeId, parameter = ""): FiringType {
  switch (FIRING_TYPE_PARAMETER[type]) {
    case "rate":
      return { type, rate: parameter } as FiringType;
    case "duration":
      return { type: "drawback", duration: parameter };
    default:
      return { type } as FiringType;
  }
}

export function firingParameter(firing: FiringType): string {
  if ("rate" in firing) return firing.rate;
  if ("duration" in firing) return firing.duration;
  return "";
}

export function changeFiringType(mode: FiringMode, type: FiringTypeId): FiringMode {
  const sameParameter = FIRING_TYPE_PARAMETER[mode.firing.type] === FIRING_TYPE_PARAMETER[type];
  return { ...mode, firing: normalizeFiring(type, sameParameter ? firingParameter(mode.firing) : "") };
}

export function firingModeErrors(value: unknown, path: string): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const { id, firing, charge, ...rest } = value as Record<string, unknown>;
  const errors: string[] = [];
  if (typeof id !== "string" || id === "") errors.push(`${path}.id is required`);
  if (charge !== null && typeof charge !== "string") errors.push(`${path}.charge must be a formula or null`);
  if (Object.keys(rest).length > 0) errors.push(`${path} has unexpected fields: ${Object.keys(rest).join(", ")}`);
  if (firing === null || typeof firing !== "object") return [...errors, `${path}.firing must be an object`];
  const { type, ...params } = firing as Record<string, unknown>;
  if (!isFiringTypeId(type)) return [...errors, `${path}.firing.type is invalid`];
  const parameter = FIRING_TYPE_PARAMETER[type];
  const keys = Object.keys(params);
  const expected = parameter === null ? [] : [parameter];
  if (keys.length !== expected.length || !expected.every((key) => typeof params[key] === "string")) {
    errors.push(`${path}.firing must have ${parameter === null ? "no parameters" : `exactly a ${parameter} formula`} for ${type}`);
  }
  return errors;
}

export function firingModesErrors(value: unknown, path: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return [`${path} must be a list`];
  const errors = value.flatMap((mode, i) => firingModeErrors(mode, `${path}.${i}`));
  const ids = value.map((mode) => (mode as { id?: unknown })?.id);
  if (new Set(ids).size !== ids.length) errors.push(`${path} has duplicate ids`);
  return errors;
}

// An Action defines one attack, named by the Action's own name: a firing
// mode, a cost or a target count changes how it resolves, never what it is
// called. There is no second, attack-level name.
export type ActionAttack = {
  held: AttackHeld;
  // The pre-19.4 single Attack Test. Read as the one initiating Test until
  // the Action's Tests are edited (action-authoring.ts), which then stand
  // alone.
  characteristic?: CharacteristicId;
  bonus?: string;
  critical?: {
    success: number;
    failure: number;
  };
  // Ranged Attacks only; absent or empty means no authored firing modes.
  firingModes?: FiringModes;
  // The attack's own Materials and Attack Properties (attack-identity.ts),
  // replacing whatever it would inherit. Absent or null inherits.
  materials?: string[] | null;
  properties?: string[] | null;
};

// ── Probabilistic outcomes ───────────────────────────────────────────────

// A mutually exclusive alternative to an Action's ordinary outcome, chosen
// by chance after the Attack Test (a thrown axe landing handle-first). The
// ordinary outcome is implicit and takes whatever probability remains.
// `probability` is a percentage.
export type ActionOutcome = {
  id: string;
  label: string;
  probability: number;
  overrides: DamageOverrides;
};

export const OUTCOME_PROBABILITY_TOTAL = 100;

// The probability left for the ordinary outcome. Negative when the
// alternatives over-commit, which validation rejects.
export function ordinaryOutcomeProbability(outcomes: Pick<ActionOutcome, "probability">[]): number {
  const total = outcomes.reduce((sum, outcome) => sum + outcome.probability, 0);
  return Math.round((OUTCOME_PROBABILITY_TOTAL - total) * 1000) / 1000;
}

export function outcomesErrors(value: unknown, path: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return [`${path} must be a list`];
  const errors: string[] = [];
  value.forEach((outcome, i) => {
    const at = `${path}.${i}`;
    if (outcome === null || typeof outcome !== "object") {
      errors.push(`${at} must be an object`);
      return;
    }
    const { id, label, probability, overrides } = outcome as Record<string, unknown>;
    if (typeof id !== "string" || id === "") errors.push(`${at}.id is required`);
    if (typeof label !== "string" || label.trim() === "") errors.push(`${at}.label is required`);
    if (typeof probability !== "number" || !Number.isFinite(probability) || probability <= 0 || probability > OUTCOME_PROBABILITY_TOTAL) {
      errors.push(`${at}.probability must be greater than 0 and at most 100`);
    }
    errors.push(...damageOverridesErrors(overrides ?? {}, `${at}.overrides`));
  });
  const probabilities = value.map((o) => (o as { probability?: unknown })?.probability);
  if (probabilities.every((p): p is number => typeof p === "number") && ordinaryOutcomeProbability(probabilities.map((probability) => ({ probability }))) < 0) {
    errors.push(`${path} probabilities total more than 100%`);
  }
  return errors;
}

// ── Activation, uses, range, duration ────────────────────────────────────

export const ACTION_TYPES: Record<ActionType, string> = {
  meleeAttack: "DOS100.action.type.meleeAttack",
  naturalAttack: "DOS100.action.type.naturalAttack",
  rangedAttack: "DOS100.action.type.rangedAttack",
  thrownAttack: "DOS100.action.type.thrownAttack",
  healing: "DOS100.action.type.healing",
  other: "DOS100.action.type.other",
};

export type ActivationType =
  | "nonaction"
  | "passive"
  | "free"
  | "half"
  | "full"
  | "reaction"
  | "attack"
  | "round"
  | "minute"
  | "hour"
  | "special";

export type UsagePeriod =
  | "unlimited"
  | "encounter"
  | "day"
  | "minute"
  | "hour"
  | "charges";

// An Item-wide uses pool with charge state of its own. Every Action-bearing
// type's shared pool, and every Action's own pool, is one.
export type OrdinaryActionsPoolUses = {
  per: UsagePeriod;
  value: number;
  max: number;
  formula: string;
};

export type ActionsPoolUses = OrdinaryActionsPoolUses;

// A shared pool whose resource is the owning stack's quantity: each use
// consumes the physical objects themselves. It stores no charge state —
// what is available is the quantity, and nothing recharges it.
export type SingleActionsPoolUses = {
  per: "single";
};

export const SINGLE_USAGE_PERIOD = "single";

// The shared pool of an Item that has a quantity to consume (a Gear stack).
export type QuantityActionsPoolUses = OrdinaryActionsPoolUses | SingleActionsPoolUses;

export type SharedUsagePeriod = QuantityActionsPoolUses["per"];

export function isSingleUsePool(uses: QuantityActionsPoolUses): uses is SingleActionsPoolUses {
  return uses.per === SINGLE_USAGE_PERIOD;
}

export type ChargeCost = {
  value: number;
  formula: string;
  perAttack: boolean;
};

export type ActionUses = {
  per: UsagePeriod;
  value: number;
  max: number;
  formula: string;
  itemCost: ChargeCost;
  actionCost: ChargeCost;
};

export type ActionActivation = {
  type: ActivationType;
  cost: number | null;
};

// The lower and upper boundary of a Weapon's optimal ranged engagement
// distance, as formulas. The remaining range bands derive from the rules.
export type OptimalRange = {
  min: string;
  max: string;
};

// A Weapon's inherent range, which its Actions may inherit. Each part is
// independently nullable: Optimal Range for ranged engagement, Reach for
// additional melee reach. Remaining range bands derive from the rules.
// Defined here, with the inheritance it serves, and re-exported by the
// Weapon model.
export type WeaponRange = {
  optimal: OptimalRange | null;
  reach: string | null;
};

// An Action's range. Each variant carries exactly the fields it needs.
// "weapon" inherits from the owning Weapon — its Reach for melee and
// Natural Attacks, its Optimal Range for ranged Attacks — and only an
// Action on a Weapon may choose it. "melee" carries the Action's own
// additional Reach, so a Weapon's Action can explicitly use zero Reach
// instead of inheriting the Weapon's.
export type ActionRange =
  | { type: "weapon" }
  | { type: "melee"; reach: string }
  | { type: "optimal"; range: OptimalRange }
  | { type: "meters"; value: string }
  | { type: "special"; value: string }
  | { type: "none" }
  | { type: "personal" }
  | { type: "touch" }
  | { type: "seeText" }
  | { type: "unlimited" };

export type ActionRangeType = ActionRange["type"];

export type ActionDurationType =
  | "na"
  | "instantaneous"
  | "round"
  | "minute"
  | "hour"
  | "day"
  | "month"
  | "year"
  | "permanent"
  | "seeText"
  | "special";

export type ActionDuration = {
  type: ActionDurationType;
  value: string;
};

export type ActionData = {
  readonly id: string;
  img: string;
  name: string;
  identifier: string;
  type: ActionType;
  description: string;
  activation: ActionActivation;
  target: string;
  range: ActionRange;
  area: string;
  duration: ActionDuration;
  concentration: boolean;
  dismissible: boolean;
  uses: ActionUses;
  notes: ActionNotes;
  attack?: ActionAttack;
  damage?: ActionDamage;
  specialRules?: ActionSpecialRules;
  // Attack Actions only; absent or empty means the ordinary outcome always.
  outcomes?: ActionOutcome[];
  // Pre-19.4: read as one named response and its failure delivery until
  // responses or deliveries are edited (action-authoring.ts).
  opposedTest?: OpposedTest;
  // Phase 19.4 (action-authoring.ts). Absent reads its effective default.
  tests?: TestOption[];
  evasion?: Partial<Record<ActionType, EvasionOverride>>;
  responses?: ActionResponse[];
  deliveries?: EffectDelivery[];
  dealsDamage?: boolean;
  template?: TemplateDefinition;
  onFailure?: FailureHandling;
};

export type ActionNotes = {
  effectNotes: string[];
  footnotes: string[];
};

// The shared pool's shape is a parameter: an ordinary pool for every type,
// widened to QuantityActionsPoolUses only for a type that can consume its
// own quantity.
export type Actions<Uses extends QuantityActionsPoolUses = OrdinaryActionsPoolUses> = {
  uses: Uses;
  items: Record<string, ActionData>;
  pinned: boolean;
  notes: ActionNotes;
};

// Action types that expose the Attack section.
export const ATTACK_ACTION_TYPES = new Set<ActionType>(["meleeAttack", "naturalAttack", "rangedAttack", "thrownAttack"]);

// Melee-family Attacks: Natural Attacks are a form of melee Attack.
export const MELEE_ACTION_TYPES = new Set<ActionType>(["meleeAttack", "naturalAttack"]);

// Attacks whose damage may scale with Strength: those made or thrown by
// hand. The weapon tables give no ranged Weapon a Strength Modifier.
export const STRENGTH_ACTION_TYPES = new Set<ActionType>(["meleeAttack", "naturalAttack", "thrownAttack"]);

// The Strength an Attack adds to its Base Damage and Pierce.
export function strengthScaling(action: Pick<ActionData, "type" | "damage">): { base: StrengthScaling; pierce: StrengthScaling } {
  const stored = STRENGTH_ACTION_TYPES.has(action.type) ? action.damage?.strength : undefined;
  return { base: stored?.base ?? "none", pierce: stored?.pierce ?? "none" };
}

// Whether a formula already names the attacker's Strength, so scaling it
// as well would count it twice.
export function namesStrength(formula: string | undefined): boolean {
  return /@(str\.(mod|value|base)|mythic\.str)\b/.test(formula ?? "");
}

// Action types whose range may be inherited from the owning Weapon, and
// what each inherits. Thrown Attacks define their own range.
export const WEAPON_RANGE_INHERITANCE: Partial<Record<ActionType, "reach" | "optimal">> = {
  meleeAttack: "reach",
  naturalAttack: "reach",
  rangedAttack: "optimal",
};

// Action types that can author firing modes.
export const FIRING_ACTION_TYPES = new Set<ActionType>(["rangedAttack"]);

export const HELD_TYPES: Record<AttackHeld, string> = {
  default: "DOS100.action.attack.held.default",
  oneHanded: "DOS100.action.attack.held.oneHanded",
  twoHanded: "DOS100.action.attack.held.twoHanded",
};

export const ATTACK_CHARACTERISTIC_DEFAULTS: Partial<Record<ActionType, CharacteristicId>> = {
  meleeAttack: "wfm",
  naturalAttack: "wfm",
  rangedAttack: "wfr",
  thrownAttack: "wfm",
};

export const CRITICAL_SUCCESS_MIN = 1;
export const CRITICAL_SUCCESS_MAX = 10;
export const CRITICAL_FAILURE_MIN = 90;
export const CRITICAL_FAILURE_MAX = 100;

// Activation types for which the cost field is meaningless and hidden in the UI.
export const COST_HIDDEN_TYPES = new Set<ActivationType>(["nonaction", "passive", "free", "half", "full", "reaction", "special"]);

// Range types that expose a value/formula field.
export const RANGE_VALUE_TYPES = new Set<ActionRangeType>(["meters", "special"]);

// Duration types that expose a value/formula field.
export const DURATION_VALUE_TYPES = new Set<ActionDurationType>(["round", "minute", "hour", "day", "month", "year", "special"]);

export const RANGE_TYPES: Record<ActionRangeType, string> = {
  weapon: "DOS100.action.range.types.weapon",
  none: "DOS100.action.range.types.none",
  personal: "DOS100.action.range.types.personal",
  touch: "DOS100.action.range.types.touch",
  melee: "DOS100.action.range.types.melee",
  optimal: "DOS100.action.range.types.optimal",
  meters: "DOS100.action.range.types.meters",
  special: "DOS100.action.range.types.special",
  seeText: "DOS100.action.range.types.seeText",
  unlimited: "DOS100.action.range.types.unlimited",
};

export function isActionRangeType(value: unknown): value is ActionRangeType {
  return typeof value === "string" && Object.hasOwn(RANGE_TYPES, value);
}

// The range types an Action may choose: Weapon Default only on a Weapon,
// and only for an Action type that inherits something.
export function availableRangeTypes(onWeapon: boolean, actionType: ActionType): ActionRangeType[] {
  return (Object.keys(RANGE_TYPES) as ActionRangeType[]).filter(
    (type) => type !== "weapon" || (onWeapon && WEAPON_RANGE_INHERITANCE[actionType] !== undefined),
  );
}

// The fields an Action range form submits, flat.
export type ActionRangeInput = {
  type: ActionRangeType;
  reach?: string;
  min?: string;
  max?: string;
  value?: string;
};

// The valid range a form's inputs describe: only the chosen variant's
// fields are kept.
export function normalizeActionRange(input: ActionRangeInput): ActionRange {
  switch (input.type) {
    case "melee":
      return { type: "melee", reach: (input.reach ?? "").trim() || "0" };
    case "optimal":
      return { type: "optimal", range: { min: (input.min ?? "").trim(), max: (input.max ?? "").trim() } };
    case "meters":
    case "special":
      return { type: input.type, value: (input.value ?? "").trim() };
    default:
      return { type: input.type };
  }
}

export function actionRangeErrors(value: unknown, path: string, options: { onWeapon: boolean; actionType?: unknown }): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const { type, ...fields } = value as Record<string, unknown>;
  if (!isActionRangeType(type)) return [`${path}.type is invalid`];
  const errors: string[] = [];
  const keys = Object.keys(fields).sort().join(",");
  const expect = (expected: string): void => {
    if (keys !== expected) errors.push(`${path} for ${type} must have ${expected === "" ? "no other fields" : `exactly: ${expected}`}`);
  };
  switch (type) {
    case "melee":
      expect("reach");
      if (typeof fields["reach"] !== "string") errors.push(`${path}.reach must be a formula`);
      break;
    case "optimal": {
      expect("range");
      const range = fields["range"] as Record<string, unknown> | null | undefined;
      if (!range || typeof range !== "object" || typeof range["min"] !== "string" || typeof range["max"] !== "string" || Object.keys(range).length !== 2) {
        errors.push(`${path}.range must have min and max formulas`);
      }
      break;
    }
    case "meters":
    case "special":
      expect("value");
      if (typeof fields["value"] !== "string") errors.push(`${path}.value must be a formula`);
      break;
    case "weapon":
      expect("");
      if (!options.onWeapon) errors.push(`${path}: only a Weapon's Actions can inherit the Weapon's range`);
      else if (typeof options.actionType === "string" && WEAPON_RANGE_INHERITANCE[options.actionType as ActionType] === undefined) {
        errors.push(`${path}: a ${options.actionType} Action cannot inherit the Weapon's range`);
      }
      break;
    default:
      expect("");
  }
  return errors;
}

export const DURATION_TYPES: Record<ActionDurationType, string> = {
  na: "DOS100.action.duration.types.na",
  instantaneous: "DOS100.action.duration.types.instantaneous",
  round: "DOS100.action.duration.types.round",
  minute: "DOS100.action.duration.types.minute",
  hour: "DOS100.action.duration.types.hour",
  day: "DOS100.action.duration.types.day",
  month: "DOS100.action.duration.types.month",
  year: "DOS100.action.duration.types.year",
  permanent: "DOS100.action.duration.types.permanent",
  seeText: "DOS100.action.duration.types.seeText",
  special: "DOS100.action.duration.types.special",
};

// Numeric rank for time-based usage periods. Higher rank = longer period.
// "encounter" and "charges" are outside this ordering and handled explicitly.
const USAGE_PERIOD_RANK: Partial<Record<UsagePeriod, number>> = {
  minute: 0,
  hour: 1,
  day: 2,
};

export const ACTIVATION_TYPES: Record<ActivationType, string> = {
  nonaction: "DOS100.action.activation.types.nonaction",
  passive: "DOS100.action.activation.types.passive",
  free: "DOS100.action.activation.types.free",
  half: "DOS100.action.activation.types.half",
  full: "DOS100.action.activation.types.full",
  reaction: "DOS100.action.activation.types.reaction",
  attack: "DOS100.action.activation.types.attack",
  round: "DOS100.action.activation.types.round",
  minute: "DOS100.action.activation.types.minute",
  hour: "DOS100.action.activation.types.hour",
  special: "DOS100.action.activation.types.special",
};

export const USAGE_PERIODS: Record<UsagePeriod, string> = {
  unlimited: "DOS100.action.uses.periods.unlimited",
  encounter: "DOS100.action.uses.periods.encounter",
  day: "DOS100.action.uses.periods.day",
  minute: "DOS100.action.uses.periods.minute",
  hour: "DOS100.action.uses.periods.hour",
  charges: "DOS100.action.uses.periods.charges",
};

export function isUsagePeriod(value: unknown): value is UsagePeriod {
  return typeof value === "string" && Object.hasOwn(USAGE_PERIODS, value);
}

// The periods a shared pool may choose: Single only where the Item has a
// quantity to consume. An Action's own pool always uses USAGE_PERIODS.
export function sharedUsagePeriods(quantityBacked: boolean): Partial<Record<SharedUsagePeriod, string>> {
  return quantityBacked ? { ...USAGE_PERIODS, single: "DOS100.action.uses.periods.single" } : USAGE_PERIODS;
}

// A fresh ordinary pool, as a new Item has one.
export function ordinaryPoolUses(per: UsagePeriod): OrdinaryActionsPoolUses {
  return { per, value: 0, max: 0, formula: "" };
}

// The shared pool after choosing a new period. Between ordinary periods
// the authored charges carry over, as they always have; Single keeps no
// charge state; leaving Single starts a fresh ordinary pool, never one
// read from the stack's quantity. Nothing is consumed or created.
export function changeSharedUsagePeriod(current: QuantityActionsPoolUses, per: SharedUsagePeriod): QuantityActionsPoolUses {
  if (per === SINGLE_USAGE_PERIOD) return { per };
  if (isSingleUsePool(current)) return ordinaryPoolUses(per);
  return { ...current, per };
}

function nonnegativeInteger(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

// Problems with a stored shared pool. `quantityBacked` is whether the
// owning Item may consume its quantity (Single); whether it currently can
// (a stack, not an individual object) is joint validation on the Item.
export function actionsPoolUsesErrors(value: unknown, path: string, options: { quantityBacked: boolean }): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const { per, ...fields } = value as Record<string, unknown>;
  if (per === SINGLE_USAGE_PERIOD) {
    if (!options.quantityBacked) return [`${path}.per: only an Item with a quantity can use Single`];
    return Object.keys(fields).length === 0 ? [] : [`${path} for single stores no charges: ${Object.keys(fields).join(", ")}`];
  }
  if (!isUsagePeriod(per)) return [`${path}.per is invalid`];
  const errors: string[] = [];
  if (Object.keys(fields).sort().join(",") !== "formula,max,value") errors.push(`${path} must have exactly: per, value, max, formula`);
  if (!nonnegativeInteger(fields["value"])) errors.push(`${path}.value must be a nonnegative integer`);
  if (!nonnegativeInteger(fields["max"])) errors.push(`${path}.max must be a nonnegative integer`);
  if (typeof fields["formula"] !== "string") errors.push(`${path}.formula must be a formula`);
  return errors;
}

// The scope of an Item no prepared Actor owns: only plain arithmetic
// resolves there.
const NO_ACTOR: FormulaScope = new Map();

// The charges a cost takes: its formula, in the owning Actor's finished
// Characteristics scope, or the stored value when none is authored. Null
// when that isn't a whole number of at least 0: such a cost refuses the use
// rather than spending something else.
export function resolvedChargeCost(cost: ChargeCost | undefined, scope: FormulaScope = NO_ACTOR): number | null {
  if (!cost) return 0;
  const result = cost.formula.trim() === "" ? null : evaluateFormula(cost.formula, scope);
  const amount = result === null ? cost.value : result.ok ? result.value : null;
  return amount !== null && nonnegativeInteger(amount) ? amount : null;
}

// A pool's maximum: its formula, rounded down and never below 0, or the
// stored maximum when none is authored. Null when the formula doesn't
// resolve: the maximum is unknown, so nothing recharges to it.
export function usesMaximum(uses: { max: number; formula?: string }, scope: FormulaScope = NO_ACTOR): number | null {
  if (!uses.formula?.trim()) return uses.max;
  const result = evaluateFormula(uses.formula, scope);
  return result.ok ? Math.max(0, Math.floor(result.value)) : null;
}

/**
 * Returns true if the given recharge trigger should restore an action whose
 * uses replenish on the given period. Time-based periods cascade downward:
 * triggering "day" also restores "hour" and "minute" actions. "encounter"
 * period restores from the encounter trigger and from "day". "charges" never
 * auto-recharges, and nor does "single": its resource is quantity, which
 * only acquiring more objects restores.
 */
export function shouldRecharge(
  trigger: UsagePeriod | "encounter",
  actionPeriod: SharedUsagePeriod,
): boolean {
  if (actionPeriod === "unlimited" || actionPeriod === "charges" || actionPeriod === SINGLE_USAGE_PERIOD) return false;

  // Encounter period: restores on encounter trigger or on daily refill.
  if (actionPeriod === "encounter") return trigger === "encounter" || trigger === "day";

  // Encounter trigger only restores encounter-period actions (handled above).
  if (trigger === "encounter") return false;

  const triggerRank = USAGE_PERIOD_RANK[trigger as UsagePeriod];
  const actionRank = USAGE_PERIOD_RANK[actionPeriod];
  if (triggerRank === undefined || actionRank === undefined) return false;
  return triggerRank >= actionRank;
}

// ── Validation ───────────────────────────────────────────────────────────

// Problems with one stored Action's discriminated structures (range,
// damage dice, firing modes, outcomes, Special Rules). Fields outside those
// structures are left to the sheet, as before.
export function actionDataErrors(action: unknown, path: string, options: { onWeapon: boolean }): string[] {
  if (action === null || typeof action !== "object") return [`${path} must be an object`];
  const data = action as Record<string, unknown>;
  const errors: string[] = [];
  // An Action's own pool has charges of its own: it can never be Single.
  const per = (data["uses"] as { per?: unknown } | undefined)?.per;
  if (per !== undefined && !isUsagePeriod(per)) errors.push(`${path}.uses.per is invalid`);
  if (data["range"] !== undefined) errors.push(...actionRangeErrors(data["range"], `${path}.range`, { onWeapon: options.onWeapon, actionType: data["type"] }));
  const dice = (data["damage"] as { dice?: Record<string, unknown> } | undefined)?.dice;
  if (dice !== undefined) {
    if (typeof dice["count"] !== "string") errors.push(`${path}.damage.dice.count must be a formula`);
    if (dice["die"] !== undefined && !isDamageDie(dice["die"])) errors.push(`${path}.damage.dice.die is invalid`);
  }
  const types = (data["damage"] as { types?: unknown } | undefined)?.types;
  if (types !== undefined && (!Array.isArray(types) || !types.every(isDamageType))) errors.push(`${path}.damage.types is invalid`);
  const strength = (data["damage"] as { strength?: unknown } | undefined)?.strength;
  if (strength !== undefined) {
    const entries = strength !== null && typeof strength === "object" ? Object.entries(strength) : [["", null]];
    if (!entries.every(([key, value]) => (key === "base" || key === "pierce") && typeof value === "string" && Object.hasOwn(STRENGTH_SCALINGS, value))) errors.push(`${path}.damage.strength is invalid`);
  }
  errors.push(...firingModesErrors((data["attack"] as { firingModes?: unknown } | undefined)?.firingModes, `${path}.attack.firingModes`));
  for (const key of ["materials", "properties"] as const) {
    const identities = (data["attack"] as Record<string, unknown> | undefined)?.[key];
    if (identities !== undefined && identities !== null) errors.push(...identityErrors(identities, `${path}.attack.${key}`));
  }
  errors.push(...outcomesErrors(data["outcomes"], `${path}.outcomes`));
  errors.push(...specialRulesErrors(data["specialRules"], `${path}.specialRules`));
  errors.push(...authoringErrors(data, path));
  return errors;
}

export function actionItemsErrors(items: unknown, path: string, options: { onWeapon: boolean }): string[] {
  if (items === null || typeof items !== "object") return [`${path} must be an object`];
  return Object.entries(items as Record<string, unknown>).flatMap(([id, action]) => actionDataErrors(action, `${path}.${id}`, options));
}

// ── Migration ────────────────────────────────────────────────────────────

// Converts one stored Action from its pre-Phase 02 shape, in place:
//   - a numeric damage dice count becomes the equivalent formula string;
//   - the old `{ type, value }` range becomes its discriminated variant
//     (melee's hidden value becomes zero additional Reach);
//   - the retired attack-level name is dropped: the Action's own name is
//     the attack's only name, so a populated legacy one never shows.
export function migrateActionSource(action: unknown): unknown {
  if (action === null || typeof action !== "object") return action;
  const data = action as Record<string, unknown>;
  const attack = data["attack"];
  if (attack !== null && typeof attack === "object" && "name" in attack) delete (attack as Record<string, unknown>)["name"];
  const dice = (data["damage"] as { dice?: Record<string, unknown> } | undefined)?.dice;
  if (dice && typeof dice["count"] === "number") dice["count"] = String(dice["count"]);
  const range = data["range"] as Record<string, unknown> | undefined;
  if (range && typeof range === "object" && isActionRangeType(range["type"])) {
    const type = range["type"];
    const legacyValue = typeof range["value"] === "string" ? range["value"] : "";
    const needsMigration =
      (type === "melee" && range["reach"] === undefined) ||
      (type !== "meters" && type !== "special" && "value" in range);
    if (needsMigration) {
      data["range"] =
        type === "melee"
          ? { type, reach: typeof range["reach"] === "string" ? range["reach"] : "0" }
          : normalizeActionRange({ type, value: legacyValue, reach: range["reach"] as string | undefined });
    }
  }
  return action;
}

export function migrateActionsSource(actions: unknown): unknown {
  const items = (actions as { items?: unknown } | null | undefined)?.items;
  if (items && typeof items === "object") {
    for (const action of Object.values(items as Record<string, unknown>)) migrateActionSource(action);
  }
  return actions;
}

// `quantityUses` gives the shared pool its quantity-backed form (see
// QuantityActionsPoolUses): a discriminated object, since a Single pool
// has none of an ordinary pool's charge fields. Every other type keeps the
// ordinary pool, whose period can't be Single.
export function actionsField(options: { weaponRange?: boolean; quantityUses?: boolean } = {}): foundry.data.fields.SchemaField {
  const { SchemaField, ArrayField, ObjectField, NumberField, StringField, BooleanField } = foundry.data.fields;
  const onWeapon = options.weaponRange === true;
  const uses = options.quantityUses === true
    ? new ObjectField({
        required: true,
        initial: () => ordinaryPoolUses("unlimited"),
        validate: (value: unknown) => {
          const errors = actionsPoolUsesErrors(value, "actions.uses", { quantityBacked: true });
          if (errors.length > 0) throw new Error(errors.join("; "));
        },
      })
    : new SchemaField({
        per: new StringField({ required: true, initial: "unlimited", choices: Object.keys(USAGE_PERIODS) }),
        value: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
        max: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
        formula: new StringField({ required: true, initial: "" }),
      });
  return new SchemaField({
    uses,
    // Actions are a free-form keyed collection; their discriminated
    // structures are checked on the merged result of every write.
    items: new ObjectField({
      required: true,
      initial: {},
      validate: (value: unknown) => {
        const errors = actionItemsErrors(value, "actions.items", { onWeapon });
        if (errors.length > 0) throw new Error(errors.join("; "));
      },
    }),
    pinned: new BooleanField({ required: true, initial: false }),
    notes: new SchemaField({
      effectNotes: new ArrayField(new StringField({ required: true })),
      footnotes: new ArrayField(new StringField({ required: true })),
    }),
  });
}
