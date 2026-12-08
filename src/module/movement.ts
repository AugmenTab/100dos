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
  // The stored preference, and the mode shown: the preference when the
  // Actor has it, otherwise land (the preference is never rewritten).
  mode: MovementMode;
  effectiveMode: MovementMode;
  base: Movement & LandMovement;
  climb: Movement | null;
  swim: Movement | null;
  fly: Movement | null;
  burrow: BaseMovement | null;
};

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
