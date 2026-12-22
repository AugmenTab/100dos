import type { ConditionalNoteTarget } from "../change.js";
import type { CollectedConditionalNote, ConditionalNoteIndex } from "./collect.js";

// Conditional Notes are reminders, never applied: the system can't
// evaluate their condition. One with a Modifier may be chosen by the
// player for one Test (test-resolution/conditionals.ts). Preparation exposes them on the Actor
// (`system.conditionalNotes`), rebuilt from the contributing Items every
// run, keyed by target. A future Test resolves the keys that apply to it
// (notesFor) and keeps the result as an immutable snapshot on its chat
// message, so rendering a past message never re-reads Items.

// A stored Modifier as preparation reads it: a whole number, else none
// (one stored before Phase 19.10 has no such field, and is a reminder).
export const storedModifier = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) ? value + 0 : null);

export type ConditionalNotes = Partial<Record<ConditionalNoteTarget, CollectedConditionalNote[]>>;

export function conditionalNotesRecord(index: ConditionalNoteIndex): ConditionalNotes {
  const record: ConditionalNotes = {};
  for (const [target, notes] of index) record[target] = [...notes];
  return record;
}

// The notes for every key that applies to one Test, in the order the keys
// are given and, within a key, by owning Item id then Change id. The same
// note (one Item's one Change) appears once even when more than one key
// applies; two Items with identical text are two notes.
export function notesFor(index: ConditionalNoteIndex, targets: readonly ConditionalNoteTarget[]): CollectedConditionalNote[] {
  const seen = new Set<string>();
  const result: CollectedConditionalNote[] = [];
  for (const target of targets) {
    for (const note of index.get(target) ?? []) {
      const key = `${note.itemId}\u0000${note.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(note);
    }
  }
  return result;
}
