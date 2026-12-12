import { CHARACTERISTIC_IDS, type CharacteristicId } from "../../characteristic.js";
import { type BaseCharacteristics, type PresenceInput, parseBaseCharacteristics } from "../../base-characteristics.js";
import { PromptDialog } from "../prompt-dialog.js";

// Edits a complete Base Characteristics lineup: all ten Characteristics,
// each with its own Present checkbox beside its value (as the Mythic
// editor does), so an intentional absence (null) and a present zero stay
// distinct. Adding starts every row present and blank — never prefilled
// with zeros — so a lineup can't be saved without each present value being
// entered on purpose. Resolves the saved lineup, or null on cancel.
export class BaseCharacteristicsDialog extends PromptDialog<BaseCharacteristics | null> {
  protected override readonly cancelResult: BaseCharacteristics | null = null;
  readonly #initial: BaseCharacteristics | null;

  static async prompt(initial: BaseCharacteristics | null): Promise<BaseCharacteristics | null> {
    return new BaseCharacteristicsDialog(initial).wait();
  }

  constructor(initial: BaseCharacteristics | null, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#initial = initial;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "base-characteristics-dialog"],
    position: { width: 360 },
    window: { title: "DOS100.foundation.baseCharacteristics.addTitle" },
    actions: {
      saveAndClose: BaseCharacteristicsDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/base-characteristics.hbs" },
  };

  get title(): string {
    return game.i18n.localize(
      this.#initial === null
        ? "DOS100.foundation.baseCharacteristics.addTitle"
        : "DOS100.foundation.baseCharacteristics.editTitle",
    );
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      sheetId: this.id,
      characteristics: CHARACTERISTIC_IDS.map((id) => {
        const value = this.#initial === null ? undefined : this.#initial[id];
        return {
          id,
          abbr: game.i18n.localize(`DOS100.characteristic.${id}.abbr`),
          full: game.i18n.localize(`DOS100.characteristic.${id}.full`),
          present: value !== null,
          value: value === null || value === undefined ? "" : String(value),
        };
      }),
    };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    for (const checkbox of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[data-present-for]"))) {
      checkbox.addEventListener("change", () => {
        const input = this.element.querySelector<HTMLInputElement>(`input[name="${checkbox.dataset.presentFor}"]`);
        if (input) input.disabled = !checkbox.checked;
      });
    }
  }

  protected async _onSaveAndClose(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (form === null) return;
    const raw: Partial<Record<CharacteristicId, PresenceInput>> = {};
    for (const id of CHARACTERISTIC_IDS) {
      const present = form.querySelector<HTMLInputElement>(`input[data-present-for="${id}"]`)?.checked ?? false;
      raw[id] = { present, value: form.querySelector<HTMLInputElement>(`input[name="${id}"]`)?.value ?? "" };
    }
    const result = parseBaseCharacteristics(raw);
    const invalid = new Set(result.ok ? [] : result.errors);
    const message = result.ok
      ? ""
      : game.i18n.format("DOS100.foundation.invalidValues", {
          names: result.errors.map((id) => game.i18n.localize(`DOS100.characteristic.${id}.abbr`)).join(", "),
        });
    for (const id of CHARACTERISTIC_IDS) {
      form.querySelector<HTMLInputElement>(`input[name="${id}"]`)?.setCustomValidity(invalid.has(id) ? message : "");
    }
    if (!form.reportValidity() || !result.ok) return;
    await this.settle(result.value);
  }
}
