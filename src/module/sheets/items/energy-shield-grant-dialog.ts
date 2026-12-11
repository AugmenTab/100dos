import { type EnergyShieldGrant, type EnergyShieldGrantField, newEnergyShieldGrant, parseEnergyShieldGrant } from "../../energy-shield.js";
import { PromptDialog } from "../prompt-dialog.js";
import { stackingOptions } from "../energy-shield-context.js";

const FIELDS: readonly EnergyShieldGrantField[] = ["stacking", "integrity", "rechargeDelay", "rechargeRate"];

// Adds or edits an Item's Energy Shield grant as a whole: its stacking
// policy and foundational figures. Resolves the grant, or null on cancel
// (leaving the Item as it was). A new grant starts exclusive.
export class EnergyShieldGrantDialog extends PromptDialog<EnergyShieldGrant | null> {
  protected override readonly cancelResult: EnergyShieldGrant | null = null;
  readonly #initial: EnergyShieldGrant | null;

  static async prompt(initial: EnergyShieldGrant | null): Promise<EnergyShieldGrant | null> {
    return new EnergyShieldGrantDialog(initial).wait();
  }

  constructor(initial: EnergyShieldGrant | null, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#initial = initial;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "energy-shield-grant-dialog"],
    position: { width: 380 },
    window: { title: "DOS100.energyShield.grant.addTitle" },
    actions: {
      saveAndClose: EnergyShieldGrantDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/energy-shield-grant.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#initial === null ? "DOS100.energyShield.grant.addTitle" : "DOS100.energyShield.grant.editTitle");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const grant = this.#initial ?? newEnergyShieldGrant();
    return {
      sheetId: this.id,
      grant,
      stackingOptions: stackingOptions().map((option) => ({ ...option, selected: option.value === grant.stacking })),
    };
  }

  protected async _onSaveAndClose(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (form === null) return;
    const inputs = new Map(FIELDS.map((field) => [field, form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${field}"]`)] as const));
    const result = parseEnergyShieldGrant(Object.fromEntries(FIELDS.map((field) => [field, inputs.get(field)?.value ?? ""])));
    const invalid = new Set(result.ok ? [] : result.errors);
    for (const [field, input] of inputs) input?.setCustomValidity(invalid.has(field) ? game.i18n.localize(`DOS100.energyShield.grant.invalid.${field}`) : "");
    if (!form.reportValidity() || !result.ok) return;
    await this.settle(result.value);
  }
}
