// One open identity set (Materials, Attack Properties, condition
// identities) as a sheet shows it (templates/items/shell/identity-editor.hbs):
// a read-only summary in pills and one Edit control, which opens
// IdentitySetDialog (identity-set-dialog.ts). An Action's set is
// inheritable: null (inherit) and [] (explicitly none) are distinct, and
// own says which it is.
export type IdentitySummary = {
  field: string;
  label: string;
  values: string[];
  inheritable: boolean;
  own: boolean;
  inheritedText: string;
  suggestions: string[];
};

export function identitySummary(field: string, label: string, values: readonly string[], options: Partial<Omit<IdentitySummary, "field" | "label" | "values">> = {}): IdentitySummary {
  return { field, label, values: [...values], inheritable: false, own: true, inheritedText: "", suggestions: [], ...options };
}

// Whether a stored set is still what the dialog was opened on: a change
// meanwhile (another client, another window) isn't overwritten.
export function sameStoredSet(opened: readonly string[] | null | undefined, now: readonly string[] | null | undefined): boolean {
  return JSON.stringify(opened ?? null) === JSON.stringify(now ?? null);
}
