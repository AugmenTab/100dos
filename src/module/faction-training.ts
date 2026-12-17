import { factionDisplay, factionKey } from "./items/availability.js";

// ── Faction Training ────────────────────────────────────────────────────
//
// Personally acquired Actor records, like Languages: keyed by a stable
// record id, with an unrestricted authored name (the system defines no
// Faction vocabulary and no standard price) and the XP actually paid. A
// Faction is an open identity (availability.ts), so "UNSC" and " unsc "
// are one Training and can't both be acquired. Matching acquired Trainings
// against a physical Item's `faction` is a later mechanic; acquiring one
// changes no Test yet.

export type FactionTraining = {
  name: string;
  xpCost: number;
};

export type FactionTrainings = Record<string, FactionTraining>;

// The key of an acquired Training naming the same Faction, or null.
export function duplicateFactionTraining(trainings: FactionTrainings, name: string): string | null {
  const wanted = factionKey(name);
  if (wanted === "") return null;
  for (const [key, training] of Object.entries(trainings)) {
    if (factionKey(training.name) === wanted) return key;
  }
  return null;
}

export type FactionTrainingProblem = "blankName" | "duplicate" | "invalidCost";

export function factionTrainingProblems(trainings: FactionTrainings, name: string, xpCost: number): FactionTrainingProblem[] {
  const problems: FactionTrainingProblem[] = [];
  if (factionKey(name) === "") problems.push("blankName");
  else if (duplicateFactionTraining(trainings, name) !== null) problems.push("duplicate");
  if (!Number.isSafeInteger(xpCost) || xpCost < 0) problems.push("invalidCost");
  return problems;
}

// The record as acquired: the authored name tidied for display.
export function factionTrainingRecord(name: string, xpCost: number): FactionTraining {
  return { name: factionDisplay(name), xpCost };
}

// Acquired Trainings for display: by name, then key.
export function sortedFactionTrainings(trainings: FactionTrainings): { key: string; name: string; xpCost: number }[] {
  return Object.entries(trainings)
    .map(([key, training]) => ({ key, name: training.name, xpCost: training.xpCost }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

export function factionTrainingsField(): foundry.data.fields.TypedObjectField {
  const { TypedObjectField, SchemaField, StringField, NumberField } = foundry.data.fields;
  return new TypedObjectField(
    new SchemaField({
      name: new StringField({ required: true, blank: false, initial: "Faction" }),
      xpCost: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0 }),
    }),
    { required: true, initial: {} },
  );
}
