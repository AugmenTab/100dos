import { PromptDialog } from "../prompt-dialog.js";
import type { ActionChoice } from "./quick-use-context.js";

// Which of an Item's several usable Actions to use (Quick Use): one click
// on an Action answers with its id; closing uses nothing.
export class ActionChoiceDialog extends PromptDialog<string | null> {
  protected override readonly cancelResult = null;
  readonly #itemName: string;
  readonly #choices: ActionChoice[];

  static async prompt(itemName: string, choices: ActionChoice[]): Promise<string | null> {
    return new ActionChoiceDialog(itemName, choices).wait();
  }

  constructor(itemName: string, choices: ActionChoice[], options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#itemName = itemName;
    this.#choices = choices;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "action-choice-dialog"],
    position: { width: 420 },
    actions: {
      chooseAction: ActionChoiceDialog.prototype._onChoose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/action-choice.hbs" },
  };

  get title(): string {
    return game.i18n.format("DOS100.item.table.useActions", { name: this.#itemName });
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { choices: this.#choices };
  }

  protected async _onChoose(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const { actionId } = target.dataset;
    if (actionId) await this.settle(actionId);
  }
}
