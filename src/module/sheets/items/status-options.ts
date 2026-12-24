import { STATUS_IDS } from "../../status.js";

// One granted Status row's choices (granted-statuses-dialog.ts): blank until
// chosen, and every Status another row already grants disabled. Pure.
export function statusOptions(row: string, rows: readonly string[], blank: string, label: (id: string) => string): { value: string; label: string; selected: boolean; disabled: boolean }[] {
  return [
    { value: "", label: blank, selected: row === "", disabled: false },
    ...STATUS_IDS.map((id) => ({ value: id, label: label(id), selected: id === row, disabled: id !== row && rows.includes(id) })),
  ];
}
