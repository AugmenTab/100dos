import { type Contributions } from "./contribution.js";

export type MovementMode = "land" | "climb" | "swim" | "fly" | "burrow";

// Stored per speed: an optional authored formula that replaces the rule's
// baseline. Prepared: the speed in metres (null when unresolved) and its
// explanation (see derivation/movement.ts). Whether an alternate mode or a
// Sprint exists at all is authored: its object is null when absent.
export type MovementSpeed = {
  formula: string;
  value: number | null;
  contributions: Contributions;
};

export type BaseMovement = {
  half: MovementSpeed;
  full: MovementSpeed;
};

export type AdvancedMovement = {
  charge: MovementSpeed;
  run: MovementSpeed;
  sprint: MovementSpeed | null;
};

export type Movement = BaseMovement & AdvancedMovement;

export type LandMovement = {
  jump: MovementSpeed;
  leap: MovementSpeed;
  climb: MovementSpeed;
  swim: BaseMovement;
};

export type ActorMovement = {
  // The Actor's current mode: always one it has (see
  // movementModeCorrection). `effectiveMode` is the mode preparation
  // reads: the same, except that data which somehow names a missing mode
  // reads as land, with a diagnostic, rather than as a broken mode.
  mode: MovementMode;
  effectiveMode: MovementMode;
  base: Movement & LandMovement;
  climb: Movement | null;
  swim: Movement | null;
  fly: Movement | null;
  burrow: BaseMovement | null;
};

// The modes beyond land, each available only while its authored object
// exists. Land always is.
export const ALTERNATE_MOVEMENT_MODES = ["climb", "swim", "fly", "burrow"] as const;
export type AlternateMovementMode = (typeof ALTERNATE_MOVEMENT_MODES)[number];

type MovementCapabilities = Record<AlternateMovementMode, unknown>;

// The modes the Actor can be in now, land first.
export function availableMovementModes(movement: MovementCapabilities): MovementMode[] {
  return ["land", ...ALTERNATE_MOVEMENT_MODES.filter((mode) => movement[mode] !== null && movement[mode] !== undefined)];
}

// The mode an update must also write so the Actor's current mode stays one
// it has, or null when nothing needs writing. `stored` is the authored
// movement before the update; `change` is the update's expanded
// `system.movement`, if any. Removing the capability of the mode the Actor
// is in returns it to land, and so does choosing a mode it doesn't have:
// the mode is where the Actor is now, not a preference kept for later, so
// restoring the capability doesn't restore the mode.
export function movementModeCorrection(
  stored: MovementCapabilities & { mode: MovementMode },
  change: unknown,
): MovementMode | null {
  if (!change || typeof change !== "object") return null;
  const written = change as Partial<MovementCapabilities & { mode: MovementMode }>;
  const next = { ...stored };
  for (const mode of ALTERNATE_MOVEMENT_MODES) if (mode in written) next[mode] = written[mode];
  const mode = written.mode ?? stored.mode;
  return availableMovementModes(next).includes(mode) ? null : "land";
}

function movementSpeedFields(): Record<string, foundry.data.fields.DataField> {
  const { StringField } = foundry.data.fields;
  return {
    formula: new StringField({ required: true, initial: "" }),
  };
}

function movementSpeedField(): foundry.data.fields.SchemaField {
  const { SchemaField } = foundry.data.fields;
  return new SchemaField(movementSpeedFields());
}

function nullableMovementSpeedField(): foundry.data.fields.SchemaField {
  const { SchemaField } = foundry.data.fields;
  return new SchemaField(movementSpeedFields(), { required: false, nullable: true, initial: null });
}

function baseMovementFields(): Record<string, foundry.data.fields.DataField> {
  return {
    half: movementSpeedField(),
    full: movementSpeedField(),
  };
}

function baseMovementField(): foundry.data.fields.SchemaField {
  const { SchemaField } = foundry.data.fields;
  return new SchemaField(baseMovementFields());
}

function nullableBaseMovementField(): foundry.data.fields.SchemaField {
  const { SchemaField } = foundry.data.fields;
  return new SchemaField(baseMovementFields(), { required: false, nullable: true, initial: null });
}

function movementFields(): Record<string, foundry.data.fields.DataField> {
  return {
    ...baseMovementFields(),
    charge: movementSpeedField(),
    run: movementSpeedField(),
    sprint: nullableMovementSpeedField(),
  };
}

function nullableMovementField(): foundry.data.fields.SchemaField {
  const { SchemaField } = foundry.data.fields;
  return new SchemaField(movementFields(), { required: false, nullable: true, initial: null });
}

function landMovementFields(): Record<string, foundry.data.fields.DataField> {
  return {
    jump: movementSpeedField(),
    leap: movementSpeedField(),
    climb: movementSpeedField(),
    swim: baseMovementField(),
  };
}

export function actorMovementField(): foundry.data.fields.SchemaField {
  const { SchemaField, StringField } = foundry.data.fields;
  return new SchemaField({
    mode: new StringField({
      required: true,
      initial: "land",
      choices: ["land", "climb", "swim", "fly", "burrow"],
    }),
    base: new SchemaField({
      ...movementFields(),
      ...landMovementFields(),
    }),
    climb: nullableMovementField(),
    swim: nullableMovementField(),
    fly: nullableMovementField(),
    burrow: nullableBaseMovementField(),
  });
}
