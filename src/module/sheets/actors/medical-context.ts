import type { FormulaScope } from "../../derivation/formula.js";
import { BONE_INJURIES, type BodyFieldUse, type BodyStateSource, allowedConditions, bodyFieldUse, locationState } from "../../body-state.js";
import type { Contributions } from "../../contribution.js";
import type { LethalCause } from "../../death.js";
import type { Anatomy } from "../../derivation/composition.js";
import type { MedicalStage, MedicalStatisticId } from "../../derivation/medical.js";
import { durationText } from "../../duration-text.js";
import { type AnatomyLocation, type LocationOption, locationOptions, resolveEffectLocation } from "../../effect-location.js";
import { type EffectDuration, type EffectLocation, durationReading } from "../../items/effect-duration.js";
import { BLEEDOUT_STATES, CONSCIOUSNESS_STATES, MEDICAL_TIME_UNITS, type MedicalSource, RESPIRATION_STATES } from "../../medical.js";
import type { ControlStatusId } from "../../status.js";
import { shownValue } from "./medical-writes.js";
import type { EmbeddedState } from "../../embedded-objects.js";
import { type EmbeddedContext, type EmbeddedLink, embeddedContext, locationKey } from "./embedded-context.js";

// The Medical tab's render context (templates/actors/pc/medical.hbs):
// everything is prepared here from the Actor's stored state and its
// preparation, so the template only lays it out. Nothing here writes.

export type MedicalText = {
  format: (key: string, data?: Record<string, string>) => string;
  number: (value: number) => string;
};

export type MedicalEffectInput = {
  id: string;
  name: string;
  img: string;
  // As stored, and whether it contributes now (on, and not held off by an
  // inactive granting Item).
  active: boolean;
  // Temporary: switching it off ends and removes it.
  ends?: boolean;
  effective: boolean;
  // On, but held off by this Item, which grants it.
  heldOffBy?: string | null;
  urgent: boolean;
  treatment: string;
  location: EffectLocation;
  duration: EffectDuration;
  // What its Duration's formula reads: the Actor's Characteristics.
  scope?: FormulaScope | undefined;
};

export type MedicalInput = {
  medical: MedicalSource;
  stage: MedicalStage;
  wounds: { value: number };
  fatigue: { value: number };
  bodyState: BodyStateSource | undefined;
  anatomy: Anatomy | null;
  // Every owned medical Effect, in name order.
  effects: MedicalEffectInput[];
  // The Items granting each control's Status (status-grants.ts).
  grants: Record<ControlStatusId, string[]>;
  // The effective Dead Status, the lethal causes this client is offering to
  // act on (death.ts; none for a user who can't edit), and whether the
  // user may revive.
  death: { dead: boolean; pending: readonly LethalCause[]; editable: boolean };
  // Embedded objects (embedded-objects.ts) and which of their rows are
  // expanded on this sheet.
  embedded?: EmbeddedState;
  embeddedExpanded?: ReadonlySet<string>;
};

type Choice = { value: string; label: string; selected: boolean };

const P = "DOS100.medical";

function statistic(stage: MedicalStage, id: MedicalStatisticId): { value: number | null; contributions: Contributions } {
  return stage.statistics[id] ?? { value: null, contributions: [] };
}

// A figure with its unit, and the label and value its tooltip leads with;
// unavailable reads as a dash, never 0.
type Figure = { id: MedicalStatisticId; label: string; text: string; available: boolean; contributions: Contributions };

function figure(stage: MedicalStage, id: MedicalStatisticId, labelKey: string, valueKey: string, text: MedicalText): Figure {
  const { value, contributions } = statistic(stage, id);
  return {
    id,
    label: text.format(labelKey),
    text: value === null ? "—" : text.format(valueKey, { value: text.number(value) }),
    available: value !== null,
    contributions,
  };
}

function choices(values: readonly string[], selected: string, labelKey: (value: string) => string, text: MedicalText): Choice[] {
  return values.map((value) => ({ value, label: text.format(labelKey(value)), selected: value === selected }));
}

// The threshold figures, each with its comparison: Death at or below,
// Unconscious at or above, Coma strictly above.
function thresholds(stage: MedicalStage, text: MedicalText): Figure[] {
  return [
    figure(stage, "deathThreshold", `${P}.thresholds.death`, `${P}.thresholds.atMost`, text),
    figure(stage, "unconsciousThreshold", `${P}.thresholds.unconscious`, `${P}.thresholds.atLeast`, text),
    figure(stage, "comaThreshold", `${P}.thresholds.coma`, `${P}.thresholds.above`, text),
  ];
}

function thresholdText(stage: MedicalStage, id: MedicalStatisticId, text: MedicalText): string {
  const value = statistic(stage, id).value;
  return value === null ? "—" : text.number(value);
}

const deathWarning = (input: MedicalInput, text: MedicalText) =>
  text.format(`${P}.warnings.death`, { wounds: text.number(input.wounds.value), threshold: thresholdText(input.stage, "deathThreshold", text) });

// The warnings, as text below the figures; nothing is set by them. While
// the death prompt offers the Wounds cause, it carries that warning, so it
// isn't shown twice; dismissed, the warning stays here.
function warnings(input: MedicalInput, text: MedicalText): string[] {
  const out: string[] = [];
  const { wounds, fatigue } = input.stage.warnings;
  const value = (id: MedicalStatisticId) => thresholdText(input.stage, id, text);
  if (wounds === "death") {
    if (!offered(input).includes("wounds")) out.push(deathWarning(input, text));
  } else if (wounds === "unconscious") out.push(text.format(`${P}.warnings.woundsUnconscious`, { wounds: text.number(input.wounds.value) }));
  if (fatigue === "coma") out.push(text.format(`${P}.warnings.coma`, { fatigue: text.number(input.fatigue.value), threshold: value("comaThreshold") }));
  else if (fatigue === "unconscious") out.push(text.format(`${P}.warnings.fatigueUnconscious`, { fatigue: text.number(input.fatigue.value), threshold: value("unconsciousThreshold") }));
  return out;
}

const STATUS_FOR: Record<"bleedout" | "consciousness" | "respiration", ControlStatusId> = {
  bleedout: "bleedingOut",
  consciousness: "unconscious",
  respiration: "choking",
};

type ConcernField = { path: string; label: string; kind: "number" | "text" | "select"; value: string; unit: string | null; choices: Choice[] | null; placeholder: string };

// A concern as written below, before its fields are keyed.
type Concern = Omit<ConcernContext, "fields"> & { fields: ConcernField[] };

export type ConcernContext = {
  control: "bleedout" | "consciousness" | "respiration";
  label: string;
  state: string;
  states: Choice[];
  // The fields this state reveals, each one control writing one value
  // (`key`, unique and dot-free, names its element).
  fields: (ConcernField & { key: string })[];
  // The derived default the fields fall back on, with its tooltip.
  reference: Figure;
  // Items that grant this control's Status regardless of its state.
  grants: string[];
  grantsText: string;
};

function concerns(input: MedicalInput, text: MedicalText): ConcernContext[] {
  const { medical, stage } = input;
  const grants = (control: ConcernContext["control"]) => {
    const names = input.grants[STATUS_FOR[control]] ?? [];
    return { grants: names, grantsText: names.length ? text.format(`${P}.grantedBy`, { status: text.format(`DOS100.status.${STATUS_FOR[control]}`), sources: names.join(", ") }) : "" };
  };
  const unknown = text.format(`${P}.unknown`);
  const bleedout: Concern = {
    control: "bleedout",
    label: text.format(`${P}.bleedout.label`),
    state: medical.bleedout.state,
    states: choices(BLEEDOUT_STATES, medical.bleedout.state, (s) => `${P}.bleedout.state.${s}`, text),
    fields:
      medical.bleedout.state === "inactive"
        ? []
        : [{ path: "system.medical.bleedout.rate", label: text.format(`${P}.bleedout.rate`), kind: "number", value: shownValue(medical.bleedout.rate), unit: text.format(`${P}.units.woundsPerTurn`), choices: null, placeholder: text.format(`${P}.default`) }],
    reference: figure(stage, "bleedoutRate", `${P}.reference.bleedoutRate`, `${P}.values.woundsPerTurn`, text),
    ...grants("bleedout"),
  };
  const conscious = medical.consciousness.state === "conscious";
  const consciousness: Concern = {
    control: "consciousness",
    label: text.format(`${P}.consciousness.label`),
    state: medical.consciousness.state,
    states: choices(CONSCIOUSNESS_STATES, medical.consciousness.state, (s) => `${P}.consciousness.state.${s}`, text),
    fields: conscious
      ? []
      : [
          { path: "system.medical.consciousness.remaining", label: text.format(`${P}.consciousness.remaining`), kind: "number", value: shownValue(medical.consciousness.remaining), unit: null, choices: null, placeholder: unknown },
          {
            path: "system.medical.consciousness.unit",
            label: text.format(`${P}.consciousness.unit`),
            kind: "select",
            value: medical.consciousness.unit,
            unit: null,
            choices: choices(MEDICAL_TIME_UNITS, medical.consciousness.unit, (u) => `DOS100.effect.duration.units.${u}`, text),
            placeholder: "",
          },
          { path: "system.medical.consciousness.cause", label: text.format(`${P}.consciousness.cause`), kind: "text", value: medical.consciousness.cause, unit: null, choices: null, placeholder: "" },
        ],
    reference: figure(stage, "unconsciousDuration", `${P}.reference.unconsciousDuration`, `${P}.values.minutes`, text),
    ...grants("consciousness"),
  };
  const respiration: Concern = {
    control: "respiration",
    label: text.format(`${P}.respiration.label`),
    state: medical.respiration.state,
    states: choices(RESPIRATION_STATES, medical.respiration.state, (s) => `${P}.respiration.state.${s}`, text),
    fields:
      medical.respiration.state === "normal"
        ? []
        : [{ path: "system.medical.respiration.turns", label: text.format(`${P}.respiration.turns`), kind: "number", value: shownValue(medical.respiration.turns), unit: text.format(`${P}.units.turns`), choices: null, placeholder: unknown }],
    reference: figure(stage, "breathCapacity", `${P}.reference.breathCapacity`, `${P}.values.turns`, text),
    ...grants("respiration"),
  };
  return [bleedout, consciousness, respiration].map((concern) => ({ ...concern, fields: concern.fields.map((field) => ({ ...field, key: fieldKey(field.path) })) }));
}

// A field's element key from its path: "system.medical.bleedout.rate" is
// "bleedout-rate".
function fieldKey(path: string): string {
  return path.split(".").slice(-2).join("-");
}

export type MedicalEffectRow = {
  id: string;
  name: string;
  img: string;
  active: boolean;
  ends: boolean;
  effective: boolean;
  heldOffBy: string | null;
  urgent: boolean;
  location: string;
  locationUnavailable: boolean;
  remaining: string;
  treatment: string;
};

export type LocationRow = {
  sourceItemId: string;
  locationId: string;
  label: string;
  condition: string;
  bone: string;
  splinted: boolean;
  conditions: Choice[];
  bones: Choice[];
  boneUse: BodyFieldUse;
  splintUse: BodyFieldUse;
  inoperative: boolean;
  injuries: { id: string; name: string }[];
  // Embedded objects at this location, each opening its group or record.
  embedded: EmbeddedLink[];
};

// Dead, with Revive for a user who may; or, while alive, the causes just
// entered, each as a line, for Mark Dead or Dismiss. Neither otherwise.
export type DeathContext = { dead: boolean; canRevive: boolean; prompt: string[] };

// The causes the prompt offers: none while Dead or to a user who can't act.
const offered = ({ death }: MedicalInput): readonly LethalCause[] => (death.dead || !death.editable ? [] : death.pending);

function death(input: MedicalInput, text: MedicalText): DeathContext {
  const { dead, editable } = input.death;
  const line = (cause: LethalCause) => (cause === "wounds" ? deathWarning(input, text) : text.format(`${P}.death.causes.${cause}`));
  return { dead, canRevive: dead && editable, prompt: offered(input).map(line) };
}

export type MedicalContext = {
  death: DeathContext;
  thresholds: Figure[];
  warnings: string[];
  concerns: ConcernContext[];
  loomingDeathBonus: Figure;
  urgent: MedicalEffectRow[];
  anatomySourceId: string | null;
  locations: LocationRow[];
  effects: MedicalEffectRow[];
  recovery: Figure[];
  embedded: EmbeddedContext;
};

function anatomyLocations(anatomy: Anatomy | null): Record<string, AnatomyLocation> {
  if (!anatomy) return {};
  return Object.fromEntries(Object.entries(anatomy.locations).map(([key, location]) => [key, { ...location, sourceItemId: anatomy.source.itemId }]));
}

export function medicalContext(input: MedicalInput, text: MedicalText): MedicalContext {
  const options: LocationOption[] = locationOptions(anatomyLocations(input.anatomy), {
    category: (type) => text.format(`DOS100.damageResistance.categories.${type}`),
    repeated: (label, n) => text.format("DOS100.bodyState.repeated", { label, n: text.number(n) }),
    sided: (label, side) => text.format(`DOS100.bodyState.sided.${side}`, { label }),
  });
  const reading = (duration: EffectDuration, scope?: FormulaScope) =>
    durationText(durationReading(duration, scope), { localize: (key) => text.format(key), format: (key, data) => text.format(key, data), number: text.number });

  const effects: MedicalEffectRow[] = input.effects.map((effect) => {
    const resolved = resolveEffectLocation(effect.location, options);
    const location =
      resolved.kind === "location"
        ? resolved.option.label
        : resolved.kind === "wholeBody"
          ? text.format("DOS100.effect.medical.location.wholeBody")
          : resolved.kind === "unavailable"
            ? text.format("DOS100.effect.medical.location.unavailable", { name: resolved.locationId ?? "" })
            : "";
    return {
      id: effect.id,
      name: effect.name,
      img: effect.img,
      active: effect.active,
      ends: effect.ends === true,
      effective: effect.effective,
      heldOffBy: effect.heldOffBy ?? null,
      urgent: effect.urgent,
      location,
      locationUnavailable: resolved.kind === "unavailable",
      remaining: reading(effect.duration, effect.scope),
      treatment: effect.treatment,
    };
  });

  const embedded = embeddedContext(input.embedded, { options, expanded: input.embeddedExpanded ?? new Set(), editable: input.death.editable }, text);

  // Each location's effective injuries, linked from its row.
  const injuriesAt = new Map<string, { id: string; name: string }[]>();
  for (const effect of input.effects) {
    if (!effect.effective || effect.location.scope !== "location") continue;
    const key = `${effect.location.sourceItemId}\u0000${effect.location.locationId}`;
    injuriesAt.set(key, [...(injuriesAt.get(key) ?? []), { id: effect.id, name: effect.name }]);
  }

  const locations: LocationRow[] = options.map((option) => {
    const state = locationState(input.bodyState, option.sourceItemId, option.locationId);
    const type = input.anatomy!.locations[option.locationId]!.type;
    return {
      sourceItemId: option.sourceItemId,
      locationId: option.locationId,
      label: option.label,
      condition: state.condition,
      bone: state.bone,
      splinted: state.splinted,
      // What the category takes, and what Lost disables (bodyFieldUse).
      conditions: choices(allowedConditions(type), state.condition, (c) => `DOS100.bodyState.condition.${c}`, text),
      bones: choices(BONE_INJURIES, state.bone, (b) => `DOS100.bodyState.bone.${b}`, text),
      boneUse: bodyFieldUse(type, state.condition, "bone"),
      splintUse: bodyFieldUse(type, state.condition, "splinted"),
      // Lost or Destroyed reads as not operational; it stays editable.
      inoperative: state.condition === "lost" || state.condition === "destroyed",
      injuries: injuriesAt.get(`${option.sourceItemId}\u0000${option.locationId}`) ?? [],
      embedded: embedded.byLocation[locationKey(option)] ?? [],
    };
  });

  const { stage } = input;
  return {
    death: death(input, text),
    thresholds: thresholds(stage, text),
    warnings: warnings(input, text),
    concerns: concerns(input, text),
    loomingDeathBonus: figure(stage, "loomingDeathBonus", `${P}.reference.loomingDeathBonus`, `${P}.values.rounds`, text),
    urgent: effects.filter((effect) => effect.effective && effect.urgent),
    anatomySourceId: input.anatomy?.source.itemId ?? null,
    locations,
    effects,
    recovery: [
      figure(stage, "naturalHealing", `${P}.recovery.natural`, `${P}.values.perDay`, text),
      figure(stage, "assistedHealing", `${P}.recovery.assisted`, `${P}.values.perDay`, text),
      figure(stage, "fatigueRecovery", `${P}.recovery.fatigue`, `${P}.values.perHour`, text),
      figure(stage, "fullFatigueRecovery", `${P}.recovery.fullRest`, `${P}.values.hours`, text),
    ],
    embedded,
  };
}
