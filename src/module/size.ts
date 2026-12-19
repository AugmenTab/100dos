// Size categories, smallest to largest (see docs/rules-reference.md, "Size
// Categories"). Each maps to DOS100.size.<id> for display.
export type Size =
  | "mini"
  | "small"
  | "normal"
  | "large"
  | "huge"
  | "hulking"
  | "giant"
  | "immense"
  | "massive"
  | "great"
  | "monumental"
  | "colossal"
  | "vast"
  | "unscalable";

export const SIZES: Size[] = [
  "mini",
  "small",
  "normal",
  "large",
  "huge",
  "hulking",
  "giant",
  "immense",
  "massive",
  "great",
  "monumental",
  "colossal",
  "vast",
  "unscalable",
];

// An Actor's prepared Size and reach (metres). Size is null when no Race
// or Soldier Type supplies one; reach is null when Size is missing, or
// Unscalable with no `set` Change supplying it. `base` is the category the
// composition supplies and the Race or Soldier Type supplying it (by the
// composition's precedence); `contributions` are the signed category
// steps applied after it. Never stored.
export type ActorSize = {
  value: Size | null;
  base: { value: Size; source: string } | null;
  contributions: { label: string; value: number }[];
  reach: { value: number | null; contributions: { label: string; value: number }[] };
};

// A Size breakdown's rows for display: the base category and its source,
// then each step, signed. The header shows the resulting category's name.
export function sizeTooltipRows(
  size: Pick<ActorSize, "base" | "contributions">,
  text: { localize: (key: string) => string; format: (key: string, data: Record<string, string>) => string; signed: (value: number) => string },
): { label: string; value: string }[] {
  if (!size.base) return [];
  return [
    { label: text.format("DOS100.derivation.contribution.base", { source: size.base.source }), value: text.localize(`DOS100.size.${size.base.value}`) },
    ...size.contributions.map((entry) => ({ label: entry.label, value: text.signed(entry.value) })),
  ];
}

export function isSize(value: unknown): value is Size {
  return typeof value === "string" && (SIZES as string[]).includes(value);
}

// A required Size starts at "normal", the human baseline; a nullable one
// starts null, meaning no Size is supplied. An empty form value clears a
// nullable Size back to null.
export function sizeField(options: { nullable: boolean }): foundry.data.fields.StringField {
  const { StringField } = foundry.data.fields;
  return new StringField({
    required: true,
    blank: false,
    nullable: options.nullable,
    initial: options.nullable ? null : "normal",
    choices: SIZES,
  });
}
