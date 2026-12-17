const { HandlebarsApplicationMixin } = foundry.applications.api;

// One checkbox: a value, its label key, an optional tag after the label
// and an optional icon before it.
export type Choice = { value: string; label: string; tag?: string; img?: string; selected: boolean };

// A checkbox list of choices saved as one set: Damage Types on an Action,
// the Statuses an Effect grants. Save writes the checked values once;
// closing without saving writes nothing.
export class ChoiceSetDialog extends HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  #choices: Choice[];
  #save: (values: string[]) => Promise<unknown>;

  constructor(choices: Choice[], save: (values: string[]) => Promise<unknown>, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#choices = choices;
    this.#save = save;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "choice-set-dialog"],
    position: { width: 280 },
    actions: {
      saveAndClose: ChoiceSetDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/choice-set-dialog.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { choices: this.#choices };
  }

  protected async _onSaveAndClose(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const checked = Array.from(this.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => checkbox.value);
    await this.#save(checked);
    await this.close();
  }
}
