import {
  COST_HIDDEN_TYPES,
  DURATION_VALUE_TYPES,
  FIRING_TYPES,
  FIRING_TYPE_PARAMETER,
  WEAPON_RANGE_INHERITANCE,
  firingParameter,
  isActionRangeType,
  normalizeActionRange,
  ordinaryOutcomeProbability,
  type ActionDurationType,
  type ActionOutcome,
  type ActionRange,
  type ActionType,
  type ActivationType,
  type FiringModes,
  type FiringTypeId,
  type WeaponRange,
} from "../../items/action.js";
import {
  SCATTER_MODES,
  TEMPLATE_SHAPES,
  templateUses,
  type FailureHandling,
  type ScatterMode,
  type TemplateDefinition,
  type TemplateShape,
} from "../../items/action-authoring.js";
import { summarizeOverrides } from "../../items/overrides.js";

export type ActionUpdateOptions = {
  // Whether the owning Item is a Weapon, so its range may be inherited.
  onWeapon?: boolean;
  // Wraps a value that must replace, not merge into, what is stored (a
  // discriminated union whose variants have different fields). Identity
  // by default; the sheet passes ForcedReplacement.create.
  replace?: (value: unknown) => unknown;
};

const RANGE_FORM_KEYS = ["range.type", "range.value", "range.reach", "range.min", "range.max"];

export function buildActionUpdates(
  actionId: string,
  formData: Record<string, unknown>,
  options: ActionUpdateOptions = {},
): Record<string, unknown> {
  const replace = options.replace ?? ((value: unknown) => value);
  const base = `system.actions.items.${actionId}`;
  const updates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(formData)) {
    // The range, template and failure handling are written whole (below,
    // and by the editor through templateFromForm and onFailureFromForm).
    if (RANGE_FORM_KEYS.includes(key) || key.startsWith("template.") || key.startsWith("onFailure.")) continue;
    updates[`${base}.${key}`] = value;
  }
  if (COST_HIDDEN_TYPES.has(formData["activation.type"] as ActivationType)) {
    updates[`${base}.activation.cost`] = null;
  }
  // The range is written whole, as the chosen variant with only its own
  // fields. Weapon Default falls back to No Range when the Action can't
  // inherit (it isn't on a Weapon, or its type inherits nothing).
  const rangeType = formData["range.type"];
  if (isActionRangeType(rangeType)) {
    const actionType = formData["type"] as ActionType | undefined;
    const inheritable = options.onWeapon === true && (actionType === undefined || WEAPON_RANGE_INHERITANCE[actionType] !== undefined);
    const range: ActionRange = rangeType === "weapon" && !inheritable
      ? { type: "none" }
      : normalizeActionRange({
          type: rangeType,
          value: formData["range.value"] as string | undefined,
          reach: formData["range.reach"] as string | undefined,
          min: formData["range.min"] as string | undefined,
          max: formData["range.max"] as string | undefined,
        });
    updates[`${base}.range`] = replace(range);
  }
  const durationType = formData["duration.type"] as ActionDurationType | undefined;
  if (durationType !== undefined && !DURATION_VALUE_TYPES.has(durationType)) {
    updates[`${base}.duration.value`] = "";
  }
  return updates;
}

// The flat form values of a stored range, for the editor's inputs.
export function rangeFormData(range: ActionRange | undefined): { value: string; reach: string; min: string; max: string } {
  return {
    value: range && "value" in range ? range.value : "",
    reach: range?.type === "melee" ? range.reach : "",
    min: range?.type === "optimal" ? range.range.min : "",
    max: range?.type === "optimal" ? range.range.max : "",
  };
}

// The read-only text for an Action inheriting its Weapon's range: Reach
// for melee-family Attacks, Optimal Range for ranged ones. Null when the
// Weapon defines nothing to inherit.
export function inheritedRangeLabel(
  actionType: ActionType,
  weaponRange: WeaponRange,
  localize: (key: string) => string,
): string | null {
  const inherits = WEAPON_RANGE_INHERITANCE[actionType];
  if (inherits === "reach") return weaponRange.reach !== null ? `${localize("DOS100.weapon.range.reach")} ${weaponRange.reach}` : localize("DOS100.action.range.nothingToInherit");
  if (inherits === "optimal") {
    return weaponRange.optimal !== null
      ? `${localize("DOS100.weapon.range.optimal")} ${weaponRange.optimal.min}–${weaponRange.optimal.max}`
      : localize("DOS100.action.range.nothingToInherit");
  }
  return null;
}

// ── Firing modes ─────────────────────────────────────────────────────────

export type FiringModeRow = {
  id: string;
  typeOptions: { value: FiringTypeId; labelKey: string; selected: boolean }[];
  parameter: string;
  parameterLabelKey: string | null;
  charged: boolean;
  charge: string;
};

export function firingModeRows(modes: FiringModes | undefined): FiringModeRow[] {
  return (modes ?? []).map((mode) => {
    const parameter = FIRING_TYPE_PARAMETER[mode.firing.type];
    return {
      id: mode.id,
      typeOptions: (Object.keys(FIRING_TYPES) as FiringTypeId[]).map((value) => ({ value, labelKey: FIRING_TYPES[value], selected: value === mode.firing.type })),
      parameter: firingParameter(mode.firing),
      parameterLabelKey: parameter === null ? null : `DOS100.action.firing.${parameter}`,
      charged: mode.charge !== null,
      charge: mode.charge ?? "",
    };
  });
}

// ── Outcomes ─────────────────────────────────────────────────────────────

export type OutcomeRows = {
  ordinary: number;
  rows: { id: string; label: string; probability: number; summary: string[] }[];
};

export function outcomeRows(outcomes: ActionOutcome[] | undefined, localize: (key: string) => string): OutcomeRows {
  const list = outcomes ?? [];
  return {
    ordinary: ordinaryOutcomeProbability(list),
    rows: list.map((outcome) => ({
      id: outcome.id,
      label: outcome.label,
      probability: outcome.probability,
      summary: summarizeOverrides(outcome.overrides, localize),
    })),
  };
}

// ── Measured template and failure handling ──────────────────────────────

// What a newly chosen explicit shape starts with, so choosing it doesn't
// leave a field it needs empty.
const TEMPLATE_SEEDS = { size: "5", angle: "90", width: "1" } as const;

// The template as the form leaves it, written whole: the stored (or
// effective) definition with the form's fields over it. A shape change
// seeds the fields the new shape needs.
export function templateFromForm(prior: TemplateDefinition, formData: Record<string, unknown>): TemplateDefinition | null {
  if (!Object.keys(formData).some((key) => key.startsWith("template."))) return null;
  const text = (key: keyof TemplateDefinition): string => {
    const value = formData[`template.${key}`];
    return typeof value === "string" ? value.trim() : String(prior[key]);
  };
  const shape = (TEMPLATE_SHAPES as string[]).includes(text("shape")) ? (text("shape") as TemplateShape) : prior.shape;
  const next: TemplateDefinition = {
    shape,
    size: text("size"),
    angle: text("angle"),
    width: text("width"),
    origin: text("origin") === "user" ? "user" : "selectedPoint",
    count: text("count") || "1",
    scatter: (SCATTER_MODES as string[]).includes(text("scatter")) ? (text("scatter") as ScatterMode) : prior.scatter,
  };
  if (shape !== prior.shape) {
    const uses = templateUses(shape);
    // Automatic's sector angle is optional: it starts as full rings.
    for (const key of ["size", "angle", "width"] as const) if (uses[key] && next[key] === "" && !(shape === "automatic" && key === "angle")) next[key] = TEMPLATE_SEEDS[key];
  }
  return next;
}

export function onFailureFromForm(prior: FailureHandling, formData: Record<string, unknown>): FailureHandling | null {
  const consume = formData["onFailure.consume"];
  const roll = formData["onFailure.roll"];
  if (consume === undefined && roll === undefined) return null;
  return { consume: typeof consume === "boolean" ? consume : prior.consume, roll: typeof roll === "boolean" ? roll : prior.roll };
}
