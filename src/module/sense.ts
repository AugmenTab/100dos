import { type Changes, changesField } from "./change.js";
import { type Result, err } from "./result.js";

// ── Senses ───────────────────────────────────────────────────────────────
//
// Open-ended, Item-granted sensory capabilities. A Sense's name and
// description are unrestricted authored text (Keen Smell, Echolocation,
// Motion Tracker…): the system keeps no closed list of named Senses.
// What it can automate is a small, constrained vocabulary of mechanical
// behaviours, which an author attaches to a Sense:
//   - optional environmental vision: how the surroundings are presented;
//   - zero or more detection behaviours: which tokens can be perceived;
//   - the complete Changes structure (computed Changes and Conditional
//     Notes), which follow the Sense's effective activation.
// A Sense with none of these is a valid, purely descriptive capability.
// Each Sense has a stable id within its granting Item; on an Actor it is
// identified by the owned Item id and that id together.

export type SenseActivation = "passive" | "selectable";

export const SENSE_ACTIVATIONS: readonly SenseActivation[] = ["passive", "selectable"];

// Supported environmental vision behaviours. Each maps to a verified
// Foundry 14 vision mode (CONFIG.Canvas.visionModes) at the canvas
// boundary (sense-canvas.ts).
export type SenseVisionMode = "darkvision" | "lightAmplification";

export const SENSE_VISION_MODES: readonly SenseVisionMode[] = ["darkvision", "lightAmplification"];

// Supported detection behaviours:
//   general       perceive any token in range;
//   tremor        perceive ground-bound movement (not flying tokens);
//   invisibility  perceive invisible tokens.
// Which Foundry detection mode carries one depends on its obstruction
// (sense-canvas.ts); a combination Foundry has no mode for stays
// descriptive.
export type SenseDetectionMode = "general" | "tremor" | "invisibility";

export const SENSE_DETECTION_MODES: readonly SenseDetectionMode[] = ["general", "tremor", "invisibility"];

export type DetectionObstruction = "respectWalls" | "ignoreWalls";

export const DETECTION_OBSTRUCTIONS: readonly DetectionObstruction[] = ["respectWalls", "ignoreWalls"];

// How much a detection reveals about what it perceives. Preserved for
// execution and presentation; Foundry has no equivalent, so the canvas
// shows a detected token as its detection mode does.
export type DetectionResolution = "presence" | "position" | "silhouette" | "full";

export const DETECTION_RESOLUTIONS: readonly DetectionResolution[] = ["presence", "position", "silhouette", "full"];

// A range is a formula over the prepared statistics (metres), resolved
// during preparation, or null: no additional distance restriction (never
// "ignores walls" or other visibility rules).
export type SenseVision = { mode: SenseVisionMode; range: string | null };

export type SenseDetection = {
  id: string;
  mode: SenseDetectionMode;
  range: string | null;
  obstruction: DetectionObstruction;
  resolution: DetectionResolution;
};

export type Sense = {
  id: string;
  name: string;
  description: string;
  activation: SenseActivation;
  vision: SenseVision | null;
  detection: SenseDetection[];
  changes: Changes;
};

export function blankSense(id: string, name: string): Sense {
  return { id, name, description: "", activation: "passive", vision: null, detection: [], changes: { computed: [], conditional: [] } };
}

export function blankDetection(id: string): SenseDetection {
  // Full detail: what a token on the canvas shows (sense-canvas.ts).
  return { id, mode: "general", range: null, obstruction: "respectWalls", resolution: "full" };
}

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T => typeof value === "string" && (values as readonly string[]).includes(value);

const rangeValid = (range: unknown) => range === null || (typeof range === "string" && range.trim() !== "");

// Structural problems of one Sense, as localization-key suffixes
// (DOS100.sense.errors.<code>). An empty list is a valid Sense.
export function senseErrors(sense: Sense): string[] {
  const errors: string[] = [];
  if (typeof sense.name !== "string" || sense.name.trim() === "") errors.push("blankName");
  if (!isOneOf(SENSE_ACTIVATIONS, sense.activation)) errors.push("activation");
  if (sense.vision !== null) {
    if (!isOneOf(SENSE_VISION_MODES, sense.vision.mode)) errors.push("visionMode");
    if (!rangeValid(sense.vision.range)) errors.push("visionRange");
  }
  for (const detection of sense.detection) {
    if (!isOneOf(SENSE_DETECTION_MODES, detection.mode)) errors.push("detectionMode");
    if (!isOneOf(DETECTION_OBSTRUCTIONS, detection.obstruction)) errors.push("obstruction");
    if (!isOneOf(DETECTION_RESOLUTIONS, detection.resolution)) errors.push("resolution");
    if (!rangeValid(detection.range)) errors.push("detectionRange");
  }
  return [...new Set(errors)];
}

export function validateSense(sense: Sense): Result<Sense, string[]> {
  const errors = senseErrors(sense);
  return errors.length > 0 ? err(errors) : { ok: true, value: sense, warnings: [] };
}

// Normalizes an authored range input: blank is no restriction (null).
export function rangeInput(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

// The Senses of an Item's system data, or none (types without them).
export function sensesOf(system: unknown): readonly Sense[] {
  const senses = (system as { senses?: unknown } | null)?.senses;
  return Array.isArray(senses) ? (senses as Sense[]) : [];
}

// Replaces one Sense (matched by id) or appends it; never mutates.
export function upsertSense(senses: readonly Sense[], sense: Sense): Sense[] {
  const index = senses.findIndex((entry) => entry.id === sense.id);
  if (index < 0) return [...senses, sense];
  return senses.map((entry, i) => (i === index ? sense : entry));
}

export function removeSense(senses: readonly Sense[], id: string): Sense[] {
  return senses.filter((entry) => entry.id !== id);
}

export function sensesField(): foundry.data.fields.ArrayField {
  const { ArrayField, SchemaField, StringField } = foundry.data.fields;
  const range = () => new StringField({ required: true, nullable: true, blank: false, initial: null });
  return new ArrayField(
    new SchemaField({
      id: new StringField({ required: true, blank: false, initial: () => foundry.utils.randomID() }),
      name: new StringField({ required: true, blank: false, initial: "Sense" }),
      description: new StringField({ required: true, initial: "" }),
      activation: new StringField({ required: true, initial: "passive", choices: [...SENSE_ACTIVATIONS] }),
      vision: new SchemaField(
        {
          mode: new StringField({ required: true, initial: "darkvision", choices: [...SENSE_VISION_MODES] }),
          range: range(),
        },
        { required: true, nullable: true, initial: null },
      ),
      detection: new ArrayField(
        new SchemaField({
          id: new StringField({ required: true, blank: false, initial: () => foundry.utils.randomID() }),
          mode: new StringField({ required: true, initial: "general", choices: [...SENSE_DETECTION_MODES] }),
          range: range(),
          obstruction: new StringField({ required: true, initial: "respectWalls", choices: [...DETECTION_OBSTRUCTIONS] }),
          resolution: new StringField({ required: true, initial: "full", choices: [...DETECTION_RESOLUTIONS] }),
        }),
        { required: true, initial: [] },
      ),
      changes: changesField(),
    }),
    { required: true, initial: [] },
  );
}

// ── The Actor's selection ────────────────────────────────────────────────
//
// At most one selectable Sense is the Actor's sensory mode, stored by its
// granting owned Item id and Sense id. None is the ordinary vision.
// Selecting a Sense never equips or activates its Item.
export type SenseRef = { itemId: string; senseId: string };

// As stored: `choice` identifies this act of selecting (a fresh id each
// time), so the lifecycle can clear exactly the selection it found lost
// and never a newer choice, even of the same Sense. Empty on data stored
// before it existed.
export type StoredSenseSelection = SenseRef & { choice: string };

export type ActorSensesSource = { selected: StoredSenseSelection | null };

export function senseKey(ref: SenseRef): string {
  return `${ref.itemId}.${ref.senseId}`;
}

export function sameSense(a: SenseRef | null, b: SenseRef | null): boolean {
  return a !== null && b !== null && a.itemId === b.itemId && a.senseId === b.senseId;
}

export function actorSensesField(): foundry.data.fields.SchemaField {
  const { SchemaField, StringField } = foundry.data.fields;
  return new SchemaField({
    selected: new SchemaField(
      {
        itemId: new StringField({ required: true, blank: false }),
        senseId: new StringField({ required: true, blank: false }),
        choice: new StringField({ required: true, blank: true, initial: "" }),
      },
      { required: true, nullable: true, initial: null },
    ),
  });
}
