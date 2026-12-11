import type { EnergyShieldState } from "../../energy-shield.js";
import type { EnergyShieldStage } from "../../derivation/energy-shields.js";
import { shieldStateError } from "../../energy-shield-lifecycle.js";
import { PromptDialog } from "../prompt-dialog.js";
import { shieldSourceRows } from "../energy-shield-context.js";
import type { ShieldFieldEdit } from "../../energy-shield-plan.js";
import type { ShieldManagementRequest } from "../../energy-shield-reconciler.js";

export type ShieldSourcesResult = ShieldManagementRequest;

// Every shield source available to the Actor: which is primary (any that
// can be, including an exclusive one declined earlier), and each
// contributing source's own remaining Integrity and recharge delay, for
// manual play until Combat automates it. These write the Actor's state,
// never an Item's grant; the Overshield total isn't a pool and isn't
// editable. Resolves the answer, or null on cancel.
export class EnergyShieldSourcesDialog extends PromptDialog<ShieldSourcesResult | null> {
  protected override readonly cancelResult: ShieldSourcesResult | null = null;
  readonly #stage: EnergyShieldStage;

  static async prompt(stage: EnergyShieldStage): Promise<ShieldSourcesResult | null> {
    return new EnergyShieldSourcesDialog(stage).wait();
  }

  constructor(stage: EnergyShieldStage, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#stage = stage;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "energy-shield-sources-dialog"],
    position: { width: 640 },
    window: { title: "DOS100.energyShield.sources.title" },
    actions: {
      saveAndClose: EnergyShieldSourcesDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/energy-shield-sources.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { rows: shieldSourceRows(this.#stage), primarySourceId: this.#stage.primary?.itemId ?? null };
  }

  // Only what the user changed: each edited field with the value it showed
  // (the input's default value), and the primary only if the selection
  // moved. Untouched values are not sent, so a value changed meanwhile by
  // a refresh or another user is kept, not overwritten.
  protected async _onSaveAndClose(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (form === null) return;
    const edits: ShieldFieldEdit[] = [];
    for (const input of Array.from(form.querySelectorAll<HTMLInputElement>("input[data-shield-state]"))) {
      const itemId = input.dataset.shieldSource;
      const field = input.dataset.shieldState as keyof EnergyShieldState | undefined;
      if (!itemId || (field !== "integrity" && field !== "remainingDelay")) continue;
      const to = input.value.trim() === "" ? Number.NaN : Number(input.value);
      const invalid = shieldStateError({ [field]: to }) !== null;
      input.setCustomValidity(invalid ? game.i18n.localize("DOS100.energyShield.sources.invalid") : "");
      const from = Number(input.defaultValue);
      if (!invalid && to !== from) edits.push({ itemId, field, from, to });
    }
    if (!form.reportValidity()) return;
    const shownPrimary = this.#stage.primary?.itemId ?? null;
    const chosen = form.querySelector<HTMLInputElement>("input[name='primary']:checked")?.value ?? null;
    await this.settle({ shownPrimary, primary: chosen !== shownPrimary ? chosen : null, edits });
  }
}
