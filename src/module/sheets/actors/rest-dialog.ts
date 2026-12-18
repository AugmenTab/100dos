import { DEFAULT_REST_CHOICE, REST_HEALING, type RestChoice, type RestHealingAmounts, parseRestChoice } from "../../rest.js";
import { PromptDialog } from "../prompt-dialog.js";

// The Dashboard's Rest confirmation (rest.ts): resolves the chosen
// recovery, or null on cancel. It writes nothing itself.
export class RestDialog extends PromptDialog<RestChoice | null> {
  protected override readonly cancelResult = null;
  readonly #amounts: RestHealingAmounts;
  readonly #actorName: string;

  static async prompt(amounts: RestHealingAmounts, actorName: string): Promise<RestChoice | null> {
    return new RestDialog(amounts, actorName).wait();
  }

  constructor(amounts: RestHealingAmounts, actorName: string, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#amounts = amounts;
    this.#actorName = actorName;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog"],
    position: { width: 420 },
    actions: {
      confirm: RestDialog.prototype._onConfirm,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/rest.hbs" },
  };

  get title(): string {
    return game.i18n.format("DOS100.pc.dashboard.restDialog.title", { name: this.#actorName });
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const P = "DOS100.pc.dashboard.restDialog";
    // Natural by default; Assisted when Natural is unavailable.
    const initial = this.#amounts[DEFAULT_REST_CHOICE.healing] !== null ? DEFAULT_REST_CHOICE.healing : REST_HEALING.find((option) => this.#amounts[option] !== null);
    return {
      sheetId: this.id,
      actorName: this.#actorName,
      healing: REST_HEALING.map((value) => {
        const amount = this.#amounts[value];
        const amountLabel = amount === null ? game.i18n.localize(`${P}.unavailable`) : game.i18n.format(`${P}.amount`, { amount: amount.toLocaleString(game.i18n.lang) });
        return {
          value,
          label: game.i18n.format(`${P}.option`, { option: game.i18n.localize(`${P}.${value}`), amount: amountLabel }),
          checked: value === initial,
          disabled: amount === null,
        };
      }),
    };
  }

  protected async _onConfirm(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const checked = (name: string) => this.element.querySelector<HTMLInputElement>(`input[name='${name}']`)?.checked ?? false;
    const healing = this.element.querySelector<HTMLInputElement>("input[name='healing']:checked")?.value ?? null;
    const choice = parseRestChoice({ healing, restoreActions: checked("restoreActions"), rechargeShields: checked("rechargeShields") }, this.#amounts);
    if (choice === null) {
      ui.notifications?.warn(game.i18n.localize("DOS100.pc.dashboard.restDialog.noHealing"));
      return;
    }
    await this.settle(choice);
  }
}
