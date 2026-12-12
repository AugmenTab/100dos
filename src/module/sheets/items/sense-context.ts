import { type Sense } from "../../sense.js";

// One row of an Item's Senses table: its name, activation, and a short
// summary of what it does (vision, detection, Changes, or descriptive).
export type SenseRow = { id: string; name: string; activationLabel: string; summary: string };

export function senseSummary(sense: Sense, localize: (key: string) => string): string {
  const parts: string[] = [];
  if (sense.vision) parts.push(localize(`DOS100.sense.visionMode.${sense.vision.mode}`));
  for (const detection of sense.detection) parts.push(localize(`DOS100.sense.detectionMode.${detection.mode}`));
  const changes = sense.changes.computed.length + sense.changes.conditional.length;
  if (changes > 0) parts.push(`${localize("DOS100.sense.changes")} (${changes})`);
  return parts.length > 0 ? parts.join(", ") : localize("DOS100.sense.descriptive");
}

export function senseRows(senses: readonly Sense[], localize: (key: string) => string): SenseRow[] {
  return senses.map((sense) => ({
    id: sense.id,
    name: sense.name,
    activationLabel: localize(`DOS100.sense.activation.${sense.activation}`),
    summary: senseSummary(sense, localize),
  }));
}
