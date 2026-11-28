import { type DamageDie, type DamageType, isDamageDie, isDamageType, normalizeDamageTypes } from "../../items/damage.js";
import {
  type AttackOverrides,
  type NumericTargetId,
  type OverrideOperation,
  type OverrideScope,
  numericTargets,
  overridesFromEditor,
} from "../../items/overrides.js";
import type { ActionSpecialRules } from "../../items/special-rules.js";
import { PromptDialog } from "../prompt-dialog.js";
import { overrideEditorContext } from "./override-editor-context.js";
import { SpecialRulesDialog } from "./special-rules-dialog.js";

// The one editor for typed Overrides wherever they occur: Ammunition and
// Magazine Attack Overrides ("attack" scope) and probabilistic outcomes
// ("damage" scope). Resolves to the new overrides, or null on cancel; the
// caller writes them.
export class OverrideEditorDialog extends PromptDialog<AttackOverrides | null> {
  protected readonly cancelResult = null;
  #overrides: AttackOverrides;
  #scope: OverrideScope;
  #specialRules: ActionSpecialRules;

  constructor(overrides: AttackOverrides, scope: OverrideScope, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#overrides = overrides;
    this.#scope = scope;
    this.#specialRules = { ...(overrides.specialRules ?? {}) };
  }

  static prompt(overrides: AttackOverrides, scope: OverrideScope): Promise<AttackOverrides | null> {
    return new OverrideEditorDialog(overrides, scope).wait();
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "override-editor-dialog"],
    position: { width: 520 },
    window: { title: "DOS100.overrides.editor.title" },
    actions: {
      saveOverrides: OverrideEditorDialog.prototype._onSave,
      editOverrideSpecialRules: OverrideEditorDialog.prototype._onEditSpecialRules,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/override-editor.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const current = { ...this.#overrides, specialRules: this.#specialRules };
    return { editor: overrideEditorContext(current, this.#scope, (key) => game.i18n.localize(key)) };
  }

  override _onRender(_context: Record<string, unknown>, _options: Record<string, unknown>): void {
    for (const row of Array.from(this.element.querySelectorAll<HTMLElement>("[data-override-target]"))) {
      const select = row.querySelector<HTMLSelectElement>("select");
      const input = row.querySelector<HTMLInputElement>("input");
      if (!select || !input) continue;
      const sync = (): void => {
        input.disabled = select.value === "";
        input.required = select.value !== "";
      };
      sync();
      select.addEventListener("change", sync);
    }
  }

  // Captures the form so a nested dialog's re-render keeps unsaved edits.
  #read(): AttackOverrides {
    const numeric: Partial<Record<NumericTargetId, { operation: OverrideOperation; value: string }>> = {};
    for (const { id } of numericTargets(this.#scope)) {
      const row = this.element.querySelector<HTMLElement>(`[data-override-target="${id}"]`);
      const operation = (row?.querySelector<HTMLSelectElement>("select")?.value || "inherit") as OverrideOperation;
      numeric[id] = { operation, value: row?.querySelector<HTMLInputElement>("input")?.value ?? "" };
    }
    const dieValue = this.element.querySelector<HTMLSelectElement>("select[data-override-die]")?.value ?? "";
    const die: DamageDie | null = isDamageDie(dieValue) ? dieValue : null;
    const types = Array.from(this.element.querySelectorAll<HTMLInputElement>("input[data-override-damage-type]:checked"))
      .map((input) => input.value)
      .filter(isDamageType) as DamageType[];
    return overridesFromEditor(
      { numeric, die, damageTypes: types.length > 0 ? normalizeDamageTypes(types) : null, specialRules: this.#specialRules },
      this.#scope,
    );
  }

  protected async _onEditSpecialRules(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    this.#overrides = this.#read();
    const result = await SpecialRulesDialog.prompt(this.#specialRules);
    if (result === null) return;
    this.#specialRules = result;
    await this.render();
  }

  protected async _onSave(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    for (const input of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[required]"))) {
      if (!input.reportValidity()) return;
    }
    await this.settle(this.#read());
  }
}
