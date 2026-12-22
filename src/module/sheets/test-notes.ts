import type { NoteRow } from "../test-resolution/conditionals.js";

// A Test's Conditionals in a form that updates in place: the rows of
// templates/shared/test-notes.hbs, rebuilt only when the notes themselves
// change, so choosing one keeps its checkbox and its focus.

const written = (row: NoteRow): string => JSON.stringify([row.key, row.source, row.text, row.value]);

export function syncTestNotes(list: HTMLUListElement, rows: readonly NoteRow[]): void {
  const signature = rows.map(written).join("\n");
  if (list.dataset.notes !== signature) {
    list.dataset.notes = signature;
    list.replaceChildren(...rows.map(noteItem));
  }
  const selected = new Set(rows.filter((row) => row.selected).map((row) => row.key));
  for (const input of Array.from(list.querySelectorAll<HTMLInputElement>("input[name='conditional']"))) input.checked = selected.has(input.value);
  list.hidden = rows.length === 0;
}

function noteItem(row: NoteRow): HTMLLIElement {
  const item = document.createElement("li");
  const source = document.createElement("strong");
  source.textContent = row.source;
  const text = row.text ? [` · ${row.text}`] : [];
  if (row.value === null) {
    item.append(source, ...text);
    return item;
  }
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.name = "conditional";
  input.value = row.key;
  const note = document.createElement("span");
  note.append(source, ...text);
  const value = document.createElement("span");
  value.dataset.noteValue = "";
  value.textContent = row.value;
  label.append(input, note, value);
  item.append(label);
  return item;
}

// The choices after one checkbox changed.
export function toggledConditional(chosen: readonly string[], input: HTMLInputElement): string[] {
  const rest = chosen.filter((key) => key !== input.value);
  return input.checked ? [...rest, input.value] : rest;
}
