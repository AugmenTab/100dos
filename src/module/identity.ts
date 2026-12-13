// ── Open-ended identities ───────────────────────────────────────────────
//
// Materials ("Silver"), Attack Properties ("Magical"), condition
// identities ("Poison") and stacking identities are open: authors name
// them, and nothing in the system enumerates them. They share one
// normalization and equality, so "Silver", " silver " and "SILVER" are one
// identity, and a camelCase Status id ("mindControl") is the same identity
// as "Mind Control" or "mind-control". The authored display text is kept;
// only comparison uses the key.
//
// A collection of identities is a set: order and repeats carry no meaning.

// The comparison key: Unicode-normalized, camelCase split, separators
// (whitespace, "-", "_") collapsed to one space, lowercased, trimmed.
export function identityKey(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
    .replace(/[\s_-]+/g, " ")
    .trim()
    .toLowerCase();
}

// The authored display text, tidied: trimmed, inner whitespace collapsed.
export function identityDisplay(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

// A collection as authored: tidied, blanks dropped, and repeats of one
// identity removed (the first spelling is kept).
export function normalizeIdentities(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const display = identityDisplay(value);
    const key = identityKey(display);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    result.push(display);
  }
  return result;
}

// The collection's canonical form: its sorted, unique keys.
export function identitySet(values: readonly string[]): string[] {
  return [...new Set(values.map(identityKey).filter((key) => key !== ""))].sort();
}

export function sameIdentities(a: readonly string[], b: readonly string[]): boolean {
  const left = identitySet(a);
  const right = identitySet(b);
  return left.length === right.length && left.every((key, i) => key === right[i]);
}

export function hasIdentity(values: readonly string[], value: string): boolean {
  const key = identityKey(value);
  return key !== "" && values.some((candidate) => identityKey(candidate) === key);
}

// Adds one identity, unless the collection already holds it.
export function addIdentity(values: readonly string[], value: string): string[] {
  return normalizeIdentities([...values, value]);
}

export function removeIdentity(values: readonly string[], value: string): string[] {
  const key = identityKey(value);
  return values.filter((candidate) => identityKey(candidate) !== key);
}

export function identityErrors(value: unknown, path: string): string[] {
  if (!Array.isArray(value)) return [`${path} must be a list`];
  if (!value.every((entry) => typeof entry === "string" && identityKey(entry) !== "")) return [`${path} must hold only named identities`];
  if (identitySet(value as string[]).length !== value.length) return [`${path} has repeated identities`];
  return [];
}

// A stored set of identities. Writes are expected normalized
// (normalizeIdentities); validation refuses blanks and repeats.
export function identitiesField(): foundry.data.fields.ArrayField {
  const { ArrayField, StringField } = foundry.data.fields;
  return new ArrayField(new StringField({ required: true, blank: false }), {
    required: true,
    initial: [],
    validate: (value: unknown) => {
      const errors = identityErrors(value, "identities");
      if (errors.length > 0) throw new Error(errors.join("; "));
    },
  });
}
