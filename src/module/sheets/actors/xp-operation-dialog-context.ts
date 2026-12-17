// What the XP operation dialog (xp-operation-dialog.ts) is asked and
// renders, without Foundry: the browser tier renders the same context.

export type XpOperationChoice = {
  label: string;
  // Shown instead of the select when there's nothing left to choose.
  emptyLabel: string;
  options: { value: string; label: string; cost: number }[];
};

export type XpOperationDialogOptions = {
  title: string;
  // What is acquired or removed, and the tier ("" for none: the title and
  // fields already say it).
  subject: string;
  detail: string;
  direction: "purchase" | "refund";
  defaultCost: number;
  // Whether the amount's starting value is a standard cost worth stating
  // (default true). Not for a choice that fills the amount itself, nor
  // for an acquisition with no standard price.
  showDefaultCost?: boolean;
  // Asks a name first, checked by `nameProblem` (a localized warning).
  name?: { value: string; label: string; nameProblem: (name: string) => string | null };
  // Asks which of several things to acquire; choosing one sets the amount.
  choice?: XpOperationChoice;
};

export type XpOperationDialogResult = { action: "confirm"; amount: number; name: string; choice: string } | { action: "cancel" };

export function xpOperationDialogContext(options: XpOperationDialogOptions, format: (key: string, data?: Record<string, string>) => string, lang = "en"): Record<string, unknown> {
  const { subject, detail, direction, defaultCost, name, choice, showDefaultCost = true } = options;
  const empty = choice !== undefined && choice.options.length === 0;
  return {
    subject,
    detail,
    askName: name !== undefined,
    name: name?.value ?? "",
    nameLabel: name?.label ?? "",
    choice: choice ? { ...choice, options: choice.options.map((option, i) => ({ ...option, selected: i === 0 })) } : null,
    empty,
    defaultCost,
    defaultCostLabel: empty || !showDefaultCost ? "" : format(`DOS100.xpOperation.default.${direction}`, { cost: defaultCost.toLocaleString(lang) }),
    amountLabel: format(`DOS100.xpOperation.amount.${direction}`),
    confirmLabel: format(`DOS100.xpOperation.confirm.${direction}`),
  };
}

// An XP amount: a whole number, zero or more. Zero is a real answer (a
// starting Language, a correction), and blank isn't zero.
export function parseXpAmount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}
