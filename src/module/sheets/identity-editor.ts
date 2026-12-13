import { addIdentity, removeIdentity } from "../identity.js";

// The context of one identity editor (templates/items/shell/identity-editor.hbs).
export type IdentityEditor = {
  field: string;
  label: string;
  values: string[];
  inheritable: boolean;
  own: boolean;
  inheritedText: string;
  suggestions: string[];
};

export function identityEditor(field: string, label: string, values: readonly string[], options: Partial<Omit<IdentityEditor, "field" | "label" | "values">> = {}): IdentityEditor {
  return { field, label, values: [...values], inheritable: false, own: true, inheritedText: "", suggestions: [], ...options };
}

// Enter in an editor's input adds, rather than submitting the sheet.
export function bindIdentityEditors(root: HTMLElement): void {
  for (const input of Array.from(root.querySelectorAll<HTMLInputElement>("input[data-identity-input]"))) {
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      root.querySelector<HTMLButtonElement>(`[data-action="addIdentity"][data-identity-field="${input.dataset.identityInput}"]`)?.click();
    });
  }
}

// The set an Add or Remove control asks for, or null when nothing changes
// (a blank or already-present entry).
export function editedIdentities(root: HTMLElement, target: HTMLElement, current: readonly string[]): string[] | null {
  const field = target.dataset.identityField ?? "";
  if (target.dataset.action === "removeIdentity") return removeIdentity(current, target.dataset.identityValue ?? "");
  const input = root.querySelector<HTMLInputElement>(`input[data-identity-input="${field}"]`);
  const next = addIdentity(current, input?.value ?? "");
  if (input) input.value = "";
  return next.length === current.length ? null : next;
}
