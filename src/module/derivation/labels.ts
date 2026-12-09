import type { ChangeLabels } from "./changes.js";

// Every Contribution label a preparation run writes, in the reader's
// language. Built once per run from the game's localization (or left as
// keys in tests), so pure stages never call Foundry.

export type DerivationText = {
  localize: (key: string) => string;
  format: (key: string, data: Record<string, string>) => string;
  number: (value: number) => string;
};

// Untranslated text, for tests and anywhere without a game: keys stay keys.
export const PLAIN_TEXT: DerivationText = {
  localize: (key) => key,
  format: (key) => key,
  number: (value) => String(value),
};

export type DerivationLabels = {
  text: DerivationText;
  changes: ChangeLabels;
  // "<source> (Base)": where a foundational value comes from.
  base: (source: string) => string;
  creation: string;
  advances: (source: string) => string;
  // "Race: <source>", "Template: <source>", …: an Advancement source by kind.
  advanceSource: (kind: "race" | "soldierType" | "template", source: string) => string;
  personalAdvances: string;
  advanceCap: string;
  temporary: string;
  naturalModifier: string;
  sizeStep: (source: string) => string;
  sizeBaseline: string;
  // A named rule term: "Toughness modifier", "Mythic Toughness", …
  term: (key: string, data?: Record<string, string>) => string;
};

const P = "DOS100.derivation.contribution.";

export function derivationLabels(text: DerivationText): DerivationLabels {
  const format = (key: string, data: Record<string, string>) => text.format(`${P}${key}`, data);
  return {
    text,
    changes: {
      set: (source) => format("set", { source }),
      rounding: text.localize(`${P}rounding`),
      minimum: text.localize(`${P}minimum`),
    },
    base: (source) => format("base", { source }),
    creation: text.localize(`${P}creation`),
    advances: (source) => format("advances", { source }),
    advanceSource: (kind, source) => format(`advanceSource.${kind}`, { source }),
    personalAdvances: text.localize(`${P}personalAdvances`),
    advanceCap: text.localize(`${P}advanceCap`),
    temporary: text.localize(`${P}temporary`),
    naturalModifier: text.localize(`${P}naturalModifier`),
    sizeStep: (source) => format("sizeStep", { source }),
    sizeBaseline: text.localize(`${P}sizeBaseline`),
    term: (key, data) => (data ? text.format(`${P}terms.${key}`, data) : text.localize(`${P}terms.${key}`)),
  };
}
