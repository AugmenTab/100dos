import { PromptDialog } from "../prompt-dialog.js";

export type LedgerKind = "xp" | "finances";

export type LedgerTransaction = { type: string; description: string; value: number };

export type LedgerTransactionResult = { action: "record"; transaction: LedgerTransaction } | { action: "cancel" };

// An ordinary ledger row's amount: a whole number above zero. The
// transaction type carries the direction, so the amount is never signed.
export function parseTransactionAmount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

// Records one manual transaction on the XP or Finances ledger: its type,
// a description and an amount. The sheet adds the recorder and time.
export class LedgerTransactionDialog extends PromptDialog<LedgerTransactionResult> {
  protected override readonly cancelResult: LedgerTransactionResult = { action: "cancel" };
  readonly #kind: LedgerKind;
  readonly #types: readonly string[];

  static async prompt(kind: LedgerKind, types: readonly string[]): Promise<LedgerTransactionResult> {
    return new LedgerTransactionDialog(kind, types).wait();
  }

  constructor(kind: LedgerKind, types: readonly string[], options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#kind = kind;
    this.#types = types;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "ability-acquisition-dialog"],
    position: { width: 400 },
    actions: {
      record: LedgerTransactionDialog.prototype._onRecord,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/ledger-transaction.hbs" },
  };

  get title(): string {
    return game.i18n.localize(`DOS100.${this.#kind}.ledger.add`);
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      kind: this.#kind,
      types: this.#types.map((type) => ({ value: type, label: game.i18n.localize(`DOS100.${this.#kind}.ledger.types.${type}`) })),
      selectedType: this.#types[0],
    };
  }

  protected async _onRecord(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const read = (name: string) => this.element.querySelector<HTMLInputElement | HTMLSelectElement>(`[name='${name}']`)?.value ?? "";
    const value = parseTransactionAmount(read("value"));
    if (value === null) {
      ui.notifications?.warn(game.i18n.localize("DOS100.ledger.invalidAmount"));
      return;
    }
    const type = read("type");
    if (!this.#types.includes(type)) return;
    await this.settle({ action: "record", transaction: { type, description: read("description").trim(), value } });
  }
}
