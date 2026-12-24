// Phase 19.4: what an Action defines beyond its one payload. Pure: the
// data model validates with it, the editor builds its rows and refusals
// from it, and execution (19.5) reads the effective values it prepares.
//
//   tests       ordered initiating Test alternatives; the first is the
//               default and execution uses exactly one
//   evasion     an Attack's inherited Evasion row, stored only as type-
//               scoped deviations from the default
//   responses   named Resistance or Opposed responses a target may make
//   deliveries  Effect Items delivered at a trigger, to the user or target
//   payload     whether the Action deals damage (or heals)
//   template    a measured template definition for 19.6 placement
//   onFailure   whether a failed initiating Test consumes resources and
//               still rolls the payload
//
// Every field is optional on a stored Action: an Action that predates
// 19.4 reads its effective values from what it has (its attack's
// Characteristic, its Opposed Test), and nothing is migrated. The editor
// writes a field whole once it is edited. Every record carries a stable
// id, so links survive renames and reordering, and a duplicated Action's
// links stay inside the copy.

import type { CharacteristicId } from "../characteristic.js";
import type { DurationUnit, EffectExpiration } from "./effect-duration.js";
import type { ActionType, ItemRef, OpposedTestOption } from "./action.js";

const ATTACK_TYPES: ReadonlySet<string> = new Set(["meleeAttack", "naturalAttack", "rangedAttack", "thrownAttack"]);
const isAttack = (type: ActionType): boolean => ATTACK_TYPES.has(type);

const CHARACTERISTICS: readonly CharacteristicId[] = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];
const isCharacteristic = (value: unknown): value is CharacteristicId => typeof value === "string" && (CHARACTERISTICS as readonly string[]).includes(value);

// ── Test options ────────────────────────────────────────────────────────

// What a Test is made with: a Characteristic, or a Skill restricted to a
// subset of the Characteristics it may use.
export type TestBasis =
  | { type: "characteristic"; characteristic: CharacteristicId }
  | { type: "skill"; name: string; identifier: string; characteristics: CharacteristicId[] };

// One Test option, for an initiating Test or a response. `bonus` is a
// signed formula; the critical success ceiling and failure floor are
// inclusive d100 results, 01 and 100 by default.
export type TestOption = {
  id: string;
  basis: TestBasis;
  bonus: string;
  critical: { success: number; failure: number };
};

export const CRITICAL_DEFAULTS = { success: 1, failure: 100 } as const;

// The default initiating Test of each Attack type.
export const DEFAULT_ATTACK_CHARACTERISTIC: Partial<Record<ActionType, CharacteristicId>> = {
  rangedAttack: "wfr",
  meleeAttack: "wfm",
  naturalAttack: "wfm",
  thrownAttack: "wfm",
};

export const DEFAULT_TEST_ID = "default";

export function characteristicTest(characteristic: CharacteristicId, id = DEFAULT_TEST_ID): TestOption {
  return { id, basis: { type: "characteristic", characteristic }, bonus: "", critical: { ...CRITICAL_DEFAULTS } };
}

export type TestProblem = "characteristic" | "skill" | "allowed" | "bonus" | "critical";

// Problems with one Test option. A bonus must be blank or a formula a Roll
// would accept (checked by `formulaValid`, Foundry's in the sheet).
export function testOptionProblems(test: TestOption, formulaValid: (formula: string) => boolean = () => true): TestProblem[] {
  const problems: TestProblem[] = [];
  const basis = test.basis;
  if (basis.type === "characteristic") {
    if (!isCharacteristic(basis.characteristic)) problems.push("characteristic");
  } else {
    if (basis.identifier.trim() === "" || basis.name.trim() === "") problems.push("skill");
    if (basis.characteristics.length === 0 || !basis.characteristics.every(isCharacteristic)) problems.push("allowed");
  }
  if (test.bonus.trim() !== "" && !formulaValid(test.bonus)) problems.push("bonus");
  const { success, failure } = test.critical;
  const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= 100;
  if (!inRange(success) || !inRange(failure) || success >= failure) problems.push("critical");
  return problems;
}

export function testOptionErrors(value: unknown, path: string): string[] {
  if (value === null || typeof value !== "object") return [`${path} must be an object`];
  const test = value as Partial<TestOption>;
  const errors: string[] = [];
  if (typeof test.id !== "string" || test.id === "") errors.push(`${path}.id is required`);
  const basis = test.basis as Partial<TestBasis> | undefined;
  if (!basis || (basis.type !== "characteristic" && basis.type !== "skill")) errors.push(`${path}.basis is invalid`);
  else if (basis.type === "skill" && (!Array.isArray(basis.characteristics) || typeof basis.identifier !== "string" || typeof basis.name !== "string")) errors.push(`${path}.basis is invalid`);
  if (typeof test.bonus !== "string") errors.push(`${path}.bonus must be a formula`);
  const critical = test.critical as { success?: unknown; failure?: unknown } | undefined;
  if (!critical || typeof critical.success !== "number" || typeof critical.failure !== "number") errors.push(`${path}.critical is invalid`);
  if (errors.length === 0) errors.push(...testOptionProblems(test as TestOption).map((p) => `${path}: invalid ${p}`));
  return errors;
}

function listErrors(value: unknown, path: string, each: (item: unknown, at: string) => string[]): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return [`${path} must be a list`];
  const errors = value.flatMap((item, i) => each(item, `${path}.${i}`));
  const ids = value.map((item) => (item as { id?: unknown } | null)?.id);
  if (new Set(ids).size !== ids.length) errors.push(`${path} has duplicate ids`);
  return errors;
}

// ── Initiating Tests ────────────────────────────────────────────────────

type LegacyAttack = { characteristic?: CharacteristicId; bonus?: string; critical?: { success?: number; failure?: number } };

export type AuthoredAction = {
  type: ActionType;
  attack?: object;
  damage?: { dice?: { count?: string }; base?: string };
  tests?: TestOption[];
  evasion?: Partial<Record<ActionType, EvasionOverride>>;
  responses?: ActionResponse[];
  deliveries?: EffectDelivery[];
  dealsDamage?: boolean;
  template?: TemplateDefinition;
  onFailure?: FailureHandling;
  opposedTest?: { options?: OpposedTestOption[]; targetFailureEffect?: ItemRef | null };
};

// The initiating Test alternatives, in order. An Action that has never
// had them edited reads its Attack's Characteristic, bonus and thresholds
// (or its type's default) as its one Test; a Healing or Other Action reads
// none.
export function effectiveTests(action: AuthoredAction): TestOption[] {
  if (action.tests !== undefined) return action.tests;
  if (!isAttack(action.type)) return [];
  const legacy = (action.attack ?? {}) as LegacyAttack;
  const characteristic = legacy.characteristic ?? DEFAULT_ATTACK_CHARACTERISTIC[action.type] ?? "wfm";
  return [{
    id: DEFAULT_TEST_ID,
    basis: { type: "characteristic", characteristic },
    bonus: legacy.bonus ?? "",
    critical: { success: legacy.critical?.success ?? CRITICAL_DEFAULTS.success, failure: legacy.critical?.failure ?? CRITICAL_DEFAULTS.failure },
  }];
}

// Whether a Test list is still exactly its type's untouched default.
function isUntouchedDefault(tests: readonly TestOption[], type: ActionType): boolean {
  if (tests.length !== 1) return false;
  const [test] = tests;
  return test!.basis.type === "characteristic"
    && test!.basis.characteristic === DEFAULT_ATTACK_CHARACTERISTIC[type]
    && test!.bonus.trim() === ""
    && test!.critical.success === CRITICAL_DEFAULTS.success
    && test!.critical.failure === CRITICAL_DEFAULTS.failure;
}

// The Tests after changing the Action's type: an untouched Attack default
// follows the new type (a Ranged WFR default becomes Melee's WFM) or, for
// a type with no default Test, goes; an Attack without a Test gains its
// default; anything authored stays.
export function retypedTests(tests: readonly TestOption[], from: ActionType, to: ActionType): TestOption[] {
  const target = DEFAULT_ATTACK_CHARACTERISTIC[to];
  if (!target) return isAttack(from) && isUntouchedDefault(tests, from) ? [] : [...tests];
  if (tests.length === 0 || (isAttack(from) && isUntouchedDefault(tests, from))) return [characteristicTest(target, tests[0]?.id ?? DEFAULT_TEST_ID)];
  return [...tests];
}

export function moveTest(tests: readonly TestOption[], id: string, offset: -1 | 1): TestOption[] {
  const from = tests.findIndex((t) => t.id === id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= tests.length) return [...tests];
  const next = [...tests];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

// ── Inherited Evasion ───────────────────────────────────────────────────

// Ranged and Thrown Attacks are evaded with AGI only; Melee and Natural
// Attacks with AGI or WFM.
export const EVASION_ALLOWED: Partial<Record<ActionType, CharacteristicId[]>> = {
  rangedAttack: ["agi"],
  thrownAttack: ["agi"],
  meleeAttack: ["agi", "wfm"],
  naturalAttack: ["agi", "wfm"],
};

export const EVASION_RESPONSE_ID = "evasion";
export const EVASION_SKILL = "evasion";

// A deviation from the default Evasion row for one Attack type: disabled,
// or narrowed (a subset of the allowed Characteristics) with a bonus.
export type EvasionOverride = { disabled: true } | { disabled: false; characteristics: CharacteristicId[]; bonus: string };

export type EffectiveEvasion =
  | { state: "none" }
  | { state: "disabled" }
  | { state: "default" | "override"; characteristics: CharacteristicId[]; bonus: string };

// The Evasion row of an Attack of its current type. A stored override for
// another type never applies, and an override is intersected with what
// this type allows, so WFM can't leak into a Ranged Attack. An override
// that intersects to nothing reads as the default.
export function effectiveEvasion(action: AuthoredAction): EffectiveEvasion {
  const allowed = EVASION_ALLOWED[action.type];
  if (!allowed) return { state: "none" };
  const override = action.evasion?.[action.type];
  if (!override) return { state: "default", characteristics: [...allowed], bonus: "" };
  if (override.disabled) return { state: "disabled" };
  const characteristics = allowed.filter((c) => override.characteristics.includes(c));
  return characteristics.length === 0
    ? { state: "default", characteristics: [...allowed], bonus: "" }
    : { state: "override", characteristics, bonus: override.bonus };
}

// The stored overrides after setting this type's: only a deviation is
// kept, so an override equal to the default is removed.
export function setEvasionOverride(action: AuthoredAction, override: EvasionOverride | null): Partial<Record<ActionType, EvasionOverride>> {
  const next = { ...(action.evasion ?? {}) };
  const allowed = EVASION_ALLOWED[action.type] ?? [];
  const isDefault = override !== null && !override.disabled
    && override.bonus.trim() === ""
    && allowed.every((c) => override.characteristics.includes(c));
  if (override === null || isDefault) delete next[action.type];
  else next[action.type] = override.disabled ? { disabled: true } : { disabled: false, characteristics: allowed.filter((c) => override.characteristics.includes(c)), bonus: override.bonus.trim() };
  return next;
}

function evasionErrors(value: unknown, path: string): string[] {
  if (value === undefined) return [];
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const errors: string[] = [];
  for (const [type, override] of Object.entries(value as Record<string, unknown>)) {
    if (!EVASION_ALLOWED[type as ActionType]) errors.push(`${path}.${type} is not an Attack type`);
    const o = override as Partial<{ disabled: boolean; characteristics: unknown; bonus: unknown }> | null;
    if (!o || typeof o.disabled !== "boolean") errors.push(`${path}.${type} is invalid`);
    else if (!o.disabled && (!Array.isArray(o.characteristics) || !o.characteristics.every(isCharacteristic) || typeof o.bonus !== "string")) errors.push(`${path}.${type} is invalid`);
  }
  return errors;
}

// ── Named responses ─────────────────────────────────────────────────────

export type ResponseResolution = "resistance" | "opposed";

export type ActionResponse = {
  id: string;
  name: string;
  resolution: ResponseResolution;
  options: TestOption[];
};

export const LEGACY_RESPONSE_ID = "opposedTest";

function legacyOption(option: OpposedTestOption, index: number): TestOption {
  const id = `legacy${index}`;
  return option.type === "characteristic"
    ? characteristicTest(option.characteristic, id)
    : { id, basis: { type: "skill", name: option.name, identifier: option.identifier, characteristics: [...option.characteristics] }, bonus: "", critical: { ...CRITICAL_DEFAULTS } };
}

// The named responses. An Action whose responses were never edited reads
// its pre-19.4 Opposed Test as one response (`legacyName` names it).
export function effectiveResponses(action: AuthoredAction, legacyName = "Opposed Test"): ActionResponse[] {
  if (action.responses !== undefined) return action.responses;
  const options = action.opposedTest?.options ?? [];
  if (options.length === 0) return [];
  return [{ id: LEGACY_RESPONSE_ID, name: legacyName, resolution: effectiveTests(action).length > 0 ? "opposed" : "resistance", options: options.map(legacyOption) }];
}

export type ResponseProblem = "name" | "duplicate" | "evasionAlias" | "options" | "option" | "opposedWithoutTest";

// Problems with a response among the others. Evasion is inherited, never
// a named response, and neither its name nor its Skill may be reused on an
// Attack.
export function responseProblems(response: ActionResponse, others: readonly ActionResponse[], action: AuthoredAction, formulaValid?: (formula: string) => boolean): ResponseProblem[] {
  const problems: ResponseProblem[] = [];
  const name = response.name.trim();
  if (name === "") problems.push("name");
  if (others.some((o) => o.id !== response.id && o.name.trim().toLowerCase() === name.toLowerCase())) problems.push("duplicate");
  const aliasesEvasion = name.toLowerCase() === EVASION_SKILL || (isAttack(action.type) && response.options.some((o) => o.basis.type === "skill" && o.basis.identifier.toLowerCase() === EVASION_SKILL));
  if (aliasesEvasion) problems.push("evasionAlias");
  if (response.options.length === 0) problems.push("options");
  if (response.options.some((o) => testOptionProblems(o, formulaValid).length > 0)) problems.push("option");
  if (response.resolution === "opposed" && effectiveTests(action).length === 0) problems.push("opposedWithoutTest");
  return problems;
}

function responseErrors(value: unknown, path: string): string[] {
  if (value === null || typeof value !== "object") return [`${path} must be an object`];
  const r = value as Partial<ActionResponse>;
  const errors: string[] = [];
  if (typeof r.id !== "string" || r.id === "" || r.id === EVASION_RESPONSE_ID) errors.push(`${path}.id is invalid`);
  if (typeof r.name !== "string" || r.name.trim() === "") errors.push(`${path}.name is required`);
  if (r.resolution !== "resistance" && r.resolution !== "opposed") errors.push(`${path}.resolution is invalid`);
  if (!Array.isArray(r.options) || r.options.length === 0) errors.push(`${path}.options must have at least one Test`);
  else errors.push(...listErrors(r.options, `${path}.options`, testOptionErrors));
  return errors;
}

// The responses a delivery may link to: Evasion (an Attack's, unless
// disabled) and each named response, by id.
export function linkableResponses(action: AuthoredAction, legacyName?: string): { id: string; name: string }[] {
  const evasion = effectiveEvasion(action);
  return [
    ...(evasion.state === "default" || evasion.state === "override" ? [{ id: EVASION_RESPONSE_ID, name: "Evasion" }] : []),
    ...effectiveResponses(action, legacyName).map((r) => ({ id: r.id, name: r.name })),
  ];
}

// ── Payload ─────────────────────────────────────────────────────────────

// Whether the Action delivers damage (or, for Healing, healing). Attacks
// and Healing do by default; Other only when it says so, or, never having
// said, when it authored dice or a base.
export function dealsPayload(action: AuthoredAction): boolean {
  if (action.type === "healing") return true;
  if (action.dealsDamage !== undefined) return action.dealsDamage;
  if (isAttack(action.type)) return true;
  const count = (action.damage?.dice?.count ?? "0").trim();
  return (count !== "" && count !== "0") || (action.damage?.base ?? "").trim() !== "";
}

// Whether using the Action has anything to resolve: an Attack, a Test, a
// payload with dice or a base, a delivered Effect, or a response its card
// can offer (19.9). Such a use goes through the Action Use dialog; anything
// else just spends (19.5).
export function needsResolution(action: AuthoredAction): boolean {
  if (isAttack(action.type) || effectiveTests(action).length > 0 || (action.deliveries ?? []).length > 0) return true;
  // No Test here, so an Opposed response has nothing to oppose.
  if (effectiveResponses(action).some((r) => r.resolution === "resistance" && r.options.length > 0)) return true;
  if (!dealsPayload(action)) return false;
  const count = (action.damage?.dice?.count ?? "0").trim();
  const base = (action.damage?.base ?? "").trim();
  return (count !== "" && count !== "0") || (base !== "" && base !== "0");
}

// ── Effect delivery ─────────────────────────────────────────────────────

export type DeliveryTrigger =
  | "use"
  | "success"
  | "failure"
  | "criticalSuccess"
  | "criticalFailure"
  | "hit"
  | "damage"
  | "responseSuccess"
  | "responseFailure";

export const DELIVERY_TRIGGERS: Record<DeliveryTrigger, string> = {
  use: "DOS100.delivery.trigger.use",
  success: "DOS100.delivery.trigger.success",
  failure: "DOS100.delivery.trigger.failure",
  criticalSuccess: "DOS100.delivery.trigger.criticalSuccess",
  criticalFailure: "DOS100.delivery.trigger.criticalFailure",
  hit: "DOS100.delivery.trigger.hit",
  damage: "DOS100.delivery.trigger.damage",
  responseSuccess: "DOS100.delivery.trigger.responseSuccess",
  responseFailure: "DOS100.delivery.trigger.responseFailure",
};

export const isResponseTrigger = (trigger: DeliveryTrigger): boolean => trigger === "responseSuccess" || trigger === "responseFailure";

// "default" keeps the Effect's own duration; a unit is a counted override
// (`amount` units, a formula); "indefinite" and "endOfCombat" have none.
export type DeliveryDurationChoice = "default" | DurationUnit | "indefinite" | "endOfCombat";

export const DELIVERY_DURATIONS: DeliveryDurationChoice[] = ["default", "halfAction", "turn", "round", "minute", "hour", "day", "indefinite", "endOfCombat"];

export type DeliveryDuration = {
  choice: DeliveryDurationChoice;
  amount: string;
  // Turn and Round only: when it expires, and on whose turn.
  expiration: EffectExpiration | null;
  anchor: "user" | "recipient" | null;
};

export type EffectDelivery = {
  id: string;
  // The Effect Item, by reference.
  effect: ItemRef;
  recipient: "user" | "target";
  trigger: DeliveryTrigger;
  // On Response Success/Failure only: the response's id.
  responseId: string | null;
  duration: DeliveryDuration;
};

export const DEFAULT_DELIVERY_DURATION: DeliveryDuration = { choice: "default", amount: "", expiration: null, anchor: null };

const COUNTED: ReadonlySet<DeliveryDurationChoice> = new Set(["halfAction", "turn", "round", "minute", "hour", "day"]);
const TURN_BOUND: ReadonlySet<DeliveryDurationChoice> = new Set(["turn", "round"]);

export const durationHasAmount = (choice: DeliveryDurationChoice): boolean => COUNTED.has(choice);
export const durationHasExpiry = (choice: DeliveryDurationChoice): boolean => TURN_BOUND.has(choice);

// The duration as stored: only the fields its choice uses.
export function normalizeDeliveryDuration(duration: DeliveryDuration): DeliveryDuration {
  const { choice } = duration;
  return {
    choice,
    amount: durationHasAmount(choice) ? duration.amount.trim() : "",
    expiration: durationHasExpiry(choice) ? duration.expiration ?? "endOfTurn" : null,
    anchor: durationHasExpiry(choice) ? duration.anchor ?? "recipient" : null,
  };
}

// The triggers valid for this Action as it is defined now.
export function availableTriggers(action: AuthoredAction, legacyName?: string): DeliveryTrigger[] {
  const tested = effectiveTests(action).length > 0;
  return [
    "use",
    ...(tested ? (["success", "failure", "criticalSuccess", "criticalFailure"] as const) : []),
    ...(isAttack(action.type) ? (["hit"] as const) : []),
    ...(action.type !== "healing" && dealsPayload(action) ? (["damage"] as const) : []),
    ...(linkableResponses(action, legacyName).length > 0 ? (["responseSuccess", "responseFailure"] as const) : []),
  ];
}

// What dropping an Effect adds, valid at once: to the target, on a hit
// where the Action has one, else on its Test's success, else on use, for
// the Effect's own duration.
export function newDelivery(id: string, effect: ItemRef, action: AuthoredAction, legacyName?: string): EffectDelivery {
  const triggers = availableTriggers(action, legacyName);
  const trigger = (["hit", "success"] as const).find((t) => triggers.includes(t)) ?? "use";
  return { id, effect, recipient: "target", trigger, responseId: null, duration: { ...DEFAULT_DELIVERY_DURATION } };
}

export type DeliveryProblem = "effect" | "trigger" | "response" | "amount";

export function deliveryProblems(delivery: EffectDelivery, action: AuthoredAction, legacyName?: string): DeliveryProblem[] {
  const problems: DeliveryProblem[] = [];
  if (!delivery.effect?.uuid) problems.push("effect");
  if (!availableTriggers(action, legacyName).includes(delivery.trigger)) problems.push("trigger");
  else if (isResponseTrigger(delivery.trigger) && !linkableResponses(action, legacyName).some((r) => r.id === delivery.responseId)) problems.push("response");
  if (durationHasAmount(delivery.duration.choice) && delivery.duration.amount.trim() === "") problems.push("amount");
  return problems;
}

// The pre-19.4 Opposed Test's target failure Effect reads as a delivery on
// its response's failure.
export function effectiveDeliveries(action: AuthoredAction): EffectDelivery[] {
  if (action.deliveries !== undefined) return action.deliveries;
  const legacy = action.opposedTest?.targetFailureEffect;
  if (!legacy || (action.opposedTest?.options ?? []).length === 0) return [];
  return [{ id: "targetFailure", effect: legacy, recipient: "target", trigger: "responseFailure", responseId: LEGACY_RESPONSE_ID, duration: { ...DEFAULT_DELIVERY_DURATION } }];
}

// The deliveries a changed Action would leave dangling: their trigger or
// linked response no longer exists. The editor refuses the change and
// names them, or repairs them only when asked (`repairDeliveries`).
export function danglingDeliveries(next: AuthoredAction, legacyName?: string): EffectDelivery[] {
  return effectiveDeliveries(next).filter((d) => deliveryProblems(d, next, legacyName).some((p) => p === "trigger" || p === "response"));
}

// An explicit repair: each dangling delivery moves to On Use, unlinked.
export function repairDeliveries(next: AuthoredAction, legacyName?: string): EffectDelivery[] {
  const dangling = new Set(danglingDeliveries(next, legacyName).map((d) => d.id));
  return effectiveDeliveries(next).map((d) => (dangling.has(d.id) ? { ...d, trigger: "use", responseId: null } : d));
}

function deliveryErrors(value: unknown, path: string): string[] {
  if (value === null || typeof value !== "object") return [`${path} must be an object`];
  const d = value as Partial<EffectDelivery>;
  const errors: string[] = [];
  if (typeof d.id !== "string" || d.id === "") errors.push(`${path}.id is required`);
  if (!d.effect || typeof d.effect.uuid !== "string" || d.effect.uuid === "") errors.push(`${path}.effect is required`);
  if (d.recipient !== "user" && d.recipient !== "target") errors.push(`${path}.recipient is invalid`);
  if (typeof d.trigger !== "string" || !Object.hasOwn(DELIVERY_TRIGGERS, d.trigger)) errors.push(`${path}.trigger is invalid`);
  if (d.responseId !== null && typeof d.responseId !== "string") errors.push(`${path}.responseId is invalid`);
  const duration = d.duration as Partial<DeliveryDuration> | undefined;
  if (!duration || !DELIVERY_DURATIONS.includes(duration.choice as DeliveryDurationChoice) || typeof duration.amount !== "string") errors.push(`${path}.duration is invalid`);
  return errors;
}

export function deliveriesErrors(value: unknown, path: string): string[] {
  return listErrors(value, path, deliveryErrors);
}

// ── Measured templates ──────────────────────────────────────────────────

// Automatic resolves the effective Blast and Kill radii after Magazine and
// round overrides, both under one placement; the others are explicit.
export type TemplateShape = "automatic" | "none" | "circle" | "cone" | "ray" | "rectangle";
export type TemplateOrigin = "user" | "selectedPoint";
export type ScatterMode = "automatic" | "onMiss" | "never";

export type TemplateDefinition = {
  shape: TemplateShape;
  // Radius (circle) or length (cone, ray, rectangle), in metres.
  size: string;
  // A cone's angle in degrees; a ray's or rectangle's width in metres.
  angle: string;
  width: string;
  origin: TemplateOrigin;
  count: string;
  scatter: ScatterMode;
};

export const TEMPLATE_SHAPES: TemplateShape[] = ["automatic", "none", "circle", "cone", "ray", "rectangle"];
export const SCATTER_MODES: ScatterMode[] = ["automatic", "onMiss", "never"];

export function effectiveTemplate(action: AuthoredAction): TemplateDefinition {
  return action.template ?? { shape: isAttack(action.type) ? "automatic" : "none", size: "", angle: "", width: "", origin: "selectedPoint", count: "1", scatter: "automatic" };
}

// What a template definition needs and shows. Automatic shows an optional
// sector angle: set, it constrains both radii to a cone of that angle.
export const templateUses = (shape: TemplateShape) => ({
  size: shape === "circle" || shape === "cone" || shape === "ray" || shape === "rectangle",
  angle: shape === "cone" || shape === "automatic",
  width: shape === "ray" || shape === "rectangle",
  placement: shape !== "none",
});

export type TemplateProblem = "size" | "angle" | "width" | "count";

// Problems with a template definition. Formulas are checked by
// `formulaValid`; a literal number must be positive (a cone's angle at
// most 360°) and a count a positive whole number.
export function templateProblems(template: TemplateDefinition, formulaValid: (formula: string) => boolean = () => true): TemplateProblem[] {
  const uses = templateUses(template.shape);
  const problems: TemplateProblem[] = [];
  const check = (formula: string, max = Infinity): boolean => {
    const text = formula.trim();
    if (text === "") return false;
    if (/^[+-]?\d+(\.\d+)?$/.test(text)) return Number(text) > 0 && Number(text) <= max;
    return formulaValid(text);
  };
  if (uses.size && !check(template.size)) problems.push("size");
  const sectorOptional = template.shape === "automatic" && template.angle.trim() === "";
  if (uses.angle && !sectorOptional && !check(template.angle, 360)) problems.push("angle");
  if (uses.width && !check(template.width)) problems.push("width");
  if (uses.placement && template.shape !== "automatic") {
    const count = template.count.trim();
    if (/^\d+$/.test(count) ? Number(count) < 1 : !check(count)) problems.push("count");
  }
  return problems;
}

function templateErrors(value: unknown, path: string): string[] {
  if (value === undefined) return [];
  if (value === null || typeof value !== "object") return [`${path} must be an object`];
  const t = value as Partial<TemplateDefinition>;
  const errors: string[] = [];
  if (!TEMPLATE_SHAPES.includes(t.shape as TemplateShape)) errors.push(`${path}.shape is invalid`);
  if (t.origin !== "user" && t.origin !== "selectedPoint") errors.push(`${path}.origin is invalid`);
  if (!SCATTER_MODES.includes(t.scatter as ScatterMode)) errors.push(`${path}.scatter is invalid`);
  for (const key of ["size", "angle", "width", "count"] as const) if (typeof t[key] !== "string") errors.push(`${path}.${key} must be a formula`);
  return errors;
}

// The geometry 19.6 places, from a definition and the effective Blast and
// Kill radii (numbers, or null when the rule is absent or unresolved).
// Automatic pairs both radii under one placement, as full rings or, with a
// sector angle, both within one directional sector; an Automatic
// definition with neither radius places nothing until a round supplies one.
export type TemplateGeometry =
  | { kind: "none" }
  | { kind: "radii"; blast: number | null; kill: number | null; sector: string | null }
  | { kind: "shape"; shape: Exclude<TemplateShape, "automatic" | "none">; size: string; angle: string; width: string };

export function templateGeometry(template: TemplateDefinition, radii: { blast: number | null; kill: number | null }): TemplateGeometry {
  if (template.shape === "none") return { kind: "none" };
  if (template.shape === "automatic") {
    const valid = (n: number | null) => (n !== null && Number.isFinite(n) && n >= 0 ? n : null);
    const blast = valid(radii.blast);
    const kill = valid(radii.kill);
    const sector = template.angle.trim();
    return blast === null && kill === null ? { kind: "none" } : { kind: "radii", blast, kill, sector: sector === "" ? null : sector };
  }
  return { kind: "shape", shape: template.shape, size: template.size, angle: template.angle, width: template.width };
}

// ── Failure handling ────────────────────────────────────────────────────

export type FailureHandling = { consume: boolean; roll: boolean };

// A failed initiating Test consumes resources by default. An Attack rolls
// its damage on failure by default (shown, never applied to a target it
// missed); a Healing or Other Action doesn't unless it says so.
export function effectiveOnFailure(action: AuthoredAction): FailureHandling {
  return action.onFailure ?? { consume: true, roll: isAttack(action.type) };
}

// ── Validation of the 19.4 fields ───────────────────────────────────────

export function authoringErrors(action: Record<string, unknown>, path: string): string[] {
  const errors = [
    ...listErrors(action["tests"], `${path}.tests`, testOptionErrors),
    ...evasionErrors(action["evasion"], `${path}.evasion`),
    ...listErrors(action["responses"], `${path}.responses`, responseErrors),
    ...deliveriesErrors(action["deliveries"], `${path}.deliveries`),
    ...templateErrors(action["template"], `${path}.template`),
  ];
  if (action["dealsDamage"] !== undefined && typeof action["dealsDamage"] !== "boolean") errors.push(`${path}.dealsDamage must be true or false`);
  const failure = action["onFailure"] as Partial<FailureHandling> | undefined;
  if (failure !== undefined && (typeof failure?.consume !== "boolean" || typeof failure?.roll !== "boolean")) errors.push(`${path}.onFailure is invalid`);
  return errors;
}
