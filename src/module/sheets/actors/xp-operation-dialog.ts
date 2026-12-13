import { PromptDialog } from "../prompt-dialog.js";

// Confirms one XP purchase or refund: what is acquired or removed, the
// tier where there is one, the default amount, and an editable amount
// (for GM adjudication, other settings' costs, or correcting a past
// purchase). Acquiring a Language also asks its name. Cancel writes
// nothing; the sheet plans and submits only after this has settled.

export type XpOperationDialogOptions = {
  title: string;
  // What is acquired or removed, and the tier ("" for none).
  subject: string;
  detail: string;
  direction: "purchase" | "refund";
  defaultCost: number;
  // Asks a name first, checked by `nameProblem` (a localized warning).
  name?: { value: string; nameProblem: (name: string) => string | null };
};

export type XpOperationDialogResult = { action: "confirm"; amount: number; name: string } | { action: "cancel" };

// An XP amount: a whole number, zero or more. Zero is a real answer (a
// starting Language, a correction), and blank isn't zero.
export function parseXpAmount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

export class XpOperationDialog extends PromptDialog<XpOperationDialogResult> {
  protected override readonly cancelResult: XpOperationDialogResult = { action: "cancel" };
  readonly #options: XpOperationDialogOptions;

  static async prompt(options: XpOperationDialogOptions): Promise<XpOperationDialogResult> {
    return new XpOperationDialog(options).wait();
  }

  constructor(options: XpOperationDialogOptions, appOptions?: Partial<Record<string, unknown>>) {
    super(appOptions);
    this.#options = options;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "ability-acquisition-dialog"],
    position: { width: 400 },
    actions: {
      confirm: XpOperationDialog.prototype._onConfirm,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/xp-operation.hbs" },
  };

  get title(): string {
    return this.#options.title;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { subject, detail, direction, defaultCost, name } = this.#options;
    return {
      subject,
      detail,
      askName: name !== undefined,
      name: name?.value ?? "",
      defaultCost,
      defaultCostLabel: game.i18n.format(`DOS100.xpOperation.default.${direction}`, { cost: defaultCost.toLocaleString(game.i18n.lang) }),
      amountLabel: game.i18n.localize(`DOS100.xpOperation.amount.${direction}`),
      confirmLabel: game.i18n.localize(`DOS100.xpOperation.confirm.${direction}`),
    };
  }

  protected async _onConfirm(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const read = (field: string) => this.element.querySelector<HTMLInputElement>(`[name='${field}']`)?.value ?? "";
    let name = "";
    if (this.#options.name) {
      name = read("name").trim();
      const problem = this.#options.name.nameProblem(name);
      if (problem !== null) {
        ui.notifications?.warn(problem);
        return;
      }
    }
    const amount = parseXpAmount(read("amount"));
    if (amount === null) {
      ui.notifications?.warn(game.i18n.localize("DOS100.xpOperation.errors.invalidAmount"));
      return;
    }
    await this.settle({ action: "confirm", amount, name });
  }
}
