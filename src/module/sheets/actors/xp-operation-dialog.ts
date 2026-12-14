import { PromptDialog } from "../prompt-dialog.js";
import { type XpOperationDialogOptions, type XpOperationDialogResult, parseXpAmount, xpOperationDialogContext } from "./xp-operation-dialog-context.js";

// Confirms one XP purchase or refund: what is acquired or removed, the
// tier where there is one, the default amount, and an editable amount
// (for GM adjudication, other settings' costs, or correcting a past
// purchase). Acquiring a Language or Faction Training can also ask its
// name; purchasing a Weapon Training asks which, filling that one's
// standard cost. Cancel writes nothing; the sheet plans and submits only
// after this has settled.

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
    return xpOperationDialogContext(this.#options, (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key)), game.i18n.lang);
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    // Choosing fills that choice's standard cost; the amount stays editable.
    const select = this.element.querySelector<HTMLSelectElement>("select[name='choice']");
    const amount = this.element.querySelector<HTMLInputElement>("input[name='amount']");
    const label = this.element.querySelector<HTMLElement>("[data-default-cost]");
    select?.addEventListener("change", () => {
      const option = this.#options.choice?.options.find((o) => o.value === select.value);
      if (!option || !amount) return;
      amount.value = String(option.cost);
      if (label) label.textContent = game.i18n.format(`DOS100.xpOperation.default.${this.#options.direction}`, { cost: option.cost.toLocaleString(game.i18n.lang) });
    });
  }

  protected async _onConfirm(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const read = (field: string) => this.element.querySelector<HTMLInputElement>(`[name='${field}']`)?.value ?? "";
    let choice = "";
    if (this.#options.choice) {
      choice = read("choice");
      if (!this.#options.choice.options.some((o) => o.value === choice)) return;
    }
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
    await this.settle({ action: "confirm", amount, name, choice });
  }
}
