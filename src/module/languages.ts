// ── Languages ────────────────────────────────────────────────────────────
//
// Personally acquired Actor records, not embedded Items (Mythic CU1 p.9:
// every character begins with one Language free, others at 150 XP each).
// By owner ruling (Phase 18-R) the limit is the Intellect modifier, and
// the free starting Language is an ordinary acquisition costing 0 XP that
// takes one of those slots like any other (derivation/resources.ts). The
// record key is the stable identity; the name is unrestricted authored
// text, so the system assumes no setting's vocabulary. `xpCost` is what
// was actually paid at acquisition (0 for a starting Language), the
// default refund on removal, never a cost inferred later.

export type Language = {
  name: string;
  xpCost: number;
};

export type Languages = Record<string, Language>;

export const STANDARD_LANGUAGE_COST = 150;

// The comparison form of a Language name: case, surrounding whitespace and
// runs of inner whitespace ignored, Unicode-normalized, so "Trade  cant"
// and "trade cant" are one Language. Display keeps the authored name.
export function normalizeLanguageName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

// The key of an acquired Language with the same normalized name, or null.
export function duplicateLanguage(languages: Languages, name: string): string | null {
  const wanted = normalizeLanguageName(name);
  for (const [key, language] of Object.entries(languages)) {
    if (normalizeLanguageName(language.name) === wanted) return key;
  }
  return null;
}

export type LanguageProblem = "blankName" | "duplicate" | "invalidCost";

// Validates an acquisition before it's offered for confirmation. A name
// must be nonblank and new (normalized), and the cost a whole number of
// zero or more.
export function languageAcquisitionProblems(languages: Languages, name: string, xpCost: number): LanguageProblem[] {
  const problems: LanguageProblem[] = [];
  if (normalizeLanguageName(name) === "") problems.push("blankName");
  else if (duplicateLanguage(languages, name) !== null) problems.push("duplicate");
  if (!Number.isSafeInteger(xpCost) || xpCost < 0) problems.push("invalidCost");
  return problems;
}

// Acquired Languages for display: by name, then key.
export function sortedLanguages(languages: Languages): { key: string; name: string; xpCost: number }[] {
  return Object.entries(languages)
    .map(([key, language]) => ({ key, name: language.name, xpCost: language.xpCost }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

export function languagesField(): foundry.data.fields.TypedObjectField {
  const { TypedObjectField, SchemaField, StringField, NumberField } = foundry.data.fields;
  return new TypedObjectField(
    new SchemaField({
      name: new StringField({ required: true, blank: false, initial: "Language" }),
      xpCost: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0 }),
    }),
    { required: true, initial: {} },
  );
}
