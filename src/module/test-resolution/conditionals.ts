import type { ConditionalNoteTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import type { ConditionalNoteIndex } from "../derivation/collect.js";
import { notesFor } from "../derivation/conditional-notes.js";

// ── A Test's Conditionals (Phase 19.10) ─────────────────────────────────
//
// Every Conditional whose target applies to a Test, once, as a note. One
// with a Modifier (zero included) can be chosen for that Test and then
// adds it as its own Contribution, named by its source alone; one without
// is a reminder. The system never decides whether the condition holds:
// nothing is chosen until the player chooses it, for one execution only.
//
// A Conditional is identified by its Item and row (its key), never by its
// text: two Items of one name, or two rows that read alike, are separate
// choices. A choice that stops applying is dropped (standingConditionals),
// so making the same Test again doesn't bring it back. Pure.

export type TestNote = {
  key: string;
  itemId: string;
  source: string;
  text: string;
  modifier: number | null;
};

export const conditionalKey = (itemId: string, id: string): string => `${itemId}:${id}`;

// The notes for a Test's targets. A row with neither text nor Modifier says
// nothing, so it isn't shown.
export function testNotes(index: ConditionalNoteIndex, targets: readonly ConditionalNoteTarget[]): TestNote[] {
  return notesFor(index, targets)
    .map((note) => ({ key: conditionalKey(note.itemId, note.id), itemId: note.itemId, source: note.sourceLabel, text: note.value.trim() === "" ? "" : note.value, modifier: note.modifier }))
    .filter((note) => note.text !== "" || note.modifier !== null);
}

// The chosen keys that still name a selectable note, in the notes' order.
export function standingConditionals(notes: readonly TestNote[], chosen: Iterable<string>): string[] {
  const keys = new Set(chosen);
  return notes.filter((note) => note.modifier !== null && keys.has(note.key)).map((note) => note.key);
}

// Each chosen Modifier as its own Contribution: the source's name and the
// signed value, with its identity; never the note's text.
export function conditionalContributions(notes: readonly TestNote[], chosen: Iterable<string>): Contribution[] {
  const keys = new Set(chosen);
  return notes.flatMap((note) => (note.modifier !== null && keys.has(note.key) ? [{ label: note.source, value: note.modifier, key: note.key, itemId: note.itemId }] : []));
}

export const contributionTotal = (contributions: readonly Contribution[]): number => contributions.reduce((total, entry) => total + entry.value, 0);

// A Modifier as a table or a note shows it: +10, −10, 0.
export const signedModifier = (value: number): string => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : "0");

// ── As a form and a card show them ──────────────────────────────────────

export type NoteRow = {
  key: string;
  source: string;
  text: string;
  // The signed Modifier of a selectable row, or null for a reminder.
  value: string | null;
  selected: boolean;
};

export function noteRows(notes: readonly TestNote[], chosen: Iterable<string>): NoteRow[] {
  const keys = new Set(chosen);
  return notes.map((note) => ({ key: note.key, source: note.source, text: note.text, value: note.modifier === null ? null : signedModifier(note.modifier), selected: note.modifier !== null && keys.has(note.key) }));
}

// A posted note: its text, and the Modifier only where it was applied.
export const postedNoteText = (row: Pick<NoteRow, "text" | "value" | "selected">): string => [row.text, row.selected ? row.value : null].filter(Boolean).join(" ");

export const postedNoteLines = (notes: readonly TestNote[], chosen: Iterable<string>): string[] =>
  noteRows(notes, chosen).map((row) => [row.source, postedNoteText(row)].filter(Boolean).join(": "));

// ── Authoring ───────────────────────────────────────────────────────────

// What the editor's Modifier field holds: blank is a reminder (null), a
// whole signed number is itself (zero included), anything else (a
// fraction, a formula, text) is refused.
export function parseModifierInput(text: string): number | null | "invalid" {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (!/^[+-]?\d+$/.test(trimmed)) return "invalid";
  const value = Number(trimmed);
  // `+ 0` turns "-0" into 0.
  return Number.isSafeInteger(value) ? value + 0 : "invalid";
}
