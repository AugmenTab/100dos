import { type DamageDie, type DamageType, isDamageDie, isDamageType, normalizeDamageTypes } from "../../items/damage.js";
import {
  type AttackOverrides,
  type NumericTargetId,
  type OverrideOperation,
  type OverrideScope,
  type OverrideTakes,
  TAKES_ALL,
  numericTargets,
  overridesFromEditor,
} from "../../items/overrides.js";
import type { ActionSpecialRules } from "../../items/special-rules.js";
import { type AuthoredAction, type EffectDelivery, availableTriggers, deliveryProblems, newDelivery } from "../../items/action-authoring.js";
import { PromptDialog } from "../prompt-dialog.js";
import { DeliveryDialog } from "./action-authoring-dialogs.js";
import { deliveryRows, responseChoices } from "./action-editor-context.js";
import { bindDrop, droppedItem, effectRef, markDropZone } from "./item-drop.js";
import { overrideEditorContext } from "./override-editor-context.js";
import { SpecialRulesDialog } from "./special-rules-dialog.js";

// A round can't know which Action fires it, so its deliveries are checked
// against a plain Attack: any Test trigger, On Hit, On Damage, or the
// inherited Evasion response.
const ROUND_ATTACK: AuthoredAction = { type: "rangedAttack" };
const legacyName = (): string => game.i18n.localize("DOS100.action.responses.legacyName");

// The one editor for typed Overrides wherever they occur: Ammunition and
// Magazine Attack Overrides ("attack" scope) and probabilistic outcomes
// ("damage" scope). Resolves to the new overrides, or null on cancel; the
// caller writes them. `takes` leaves out what a known Attack can't use,
// and `action` reads the Action itself, live, for one use's own Delivered
// Effects.
export class OverrideEditorDialog extends PromptDialog<AttackOverrides | null> {
  protected readonly cancelResult = null;
  #overrides: AttackOverrides;
  #scope: OverrideScope;
  #takes: OverrideTakes;
  #action: () => AuthoredAction;
  #specialRules: ActionSpecialRules;

  constructor(overrides: AttackOverrides, scope: OverrideScope, takes: OverrideTakes = TAKES_ALL, action: () => AuthoredAction = () => ROUND_ATTACK, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#overrides = overrides;
    this.#scope = scope;
    this.#takes = takes;
    this.#action = action;
    this.#specialRules = { ...(overrides.specialRules ?? {}) };
  }

  static prompt(overrides: AttackOverrides, scope: OverrideScope, takes: OverrideTakes = TAKES_ALL, action?: () => AuthoredAction): Promise<AttackOverrides | null> {
    return new OverrideEditorDialog(overrides, scope, takes, action).wait();
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "override-editor-dialog"],
    position: { width: 640 },
    window: { title: "DOS100.overrides.editor.title" },
    actions: {
      saveOverrides: OverrideEditorDialog.prototype._onSave,
      editOverrideSpecialRules: OverrideEditorDialog.prototype._onEditSpecialRules,
      editDelivery: OverrideEditorDialog.prototype._onEditDelivery,
      removeDelivery: OverrideEditorDialog.prototype._onRemoveDelivery,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/override-editor.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const current = { ...this.#overrides, specialRules: this.#specialRules };
    const text = { localize: (key: string) => game.i18n.localize(key), format: (key: string, data: Record<string, string>) => game.i18n.format(key, data) };
    return {
      editor: overrideEditorContext(current, this.#scope, (key) => game.i18n.localize(key), this.#takes),
      // Attack scope only: what each round fired with these overrides
      // delivers, beside the Action's own.
      deliveries: this.#scope === "attack" ? { rows: deliveryRows(this.#effects, responseChoices(this.#action(), text), text), emptyKey: "DOS100.overrides.editor.effectsEmpty", hintKey: "DOS100.overrides.editor.effectsHint" } : null,
    };
  }

  get #effects(): EffectDelivery[] {
    return this.#overrides.effects ?? [];
  }

  async #deliveryDialog(delivery: EffectDelivery): Promise<EffectDelivery | null> {
    const action = this.#action();
    return DeliveryDialog.prompt({
      delivery,
      triggers: availableTriggers(action, legacyName()),
      responses: responseChoices(action, game.i18n),
      validate: (candidate) => deliveryProblems(candidate, this.#action(), legacyName()),
    });
  }

  // An Effect dropped on the table is delivered at once; its row edits it.
  async #onDropDelivery(event: DragEvent): Promise<void> {
    const item = await droppedItem(event, "effect");
    if (!item) {
      ui.notifications?.warn(game.i18n.localize("DOS100.delivery.notEffect"));
      return;
    }
    this.#overrides = this.#read();
    this.#overrides = { ...this.#overrides, effects: [...this.#effects, newDelivery(foundry.utils.randomID(), effectRef(item), this.#action(), legacyName())] };
    await this.render();
  }

  protected async _onEditDelivery(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#overrides = this.#read();
    const opened = this.#effects.find((d) => d.id === target.dataset.deliveryId);
    if (!opened) return;
    const delivery = await this.#deliveryDialog(opened);
    if (!delivery) return;
    this.#overrides = { ...this.#overrides, effects: this.#effects.map((d) => (d.id === delivery.id ? delivery : d)) };
    await this.render();
  }

  protected async _onRemoveDelivery(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#overrides = this.#read();
    this.#overrides = { ...this.#overrides, effects: this.#effects.filter((d) => d.id !== target.dataset.deliveryId) };
    await this.render();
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
    const zone = this.element.querySelector<HTMLElement>("[data-drop-zone='delivery']");
    if (zone) {
      markDropZone(zone);
      bindDrop(zone, (event) => void this.#onDropDelivery(event));
    }
  }

  // Captures the form so a nested dialog's re-render keeps unsaved edits.
  #read(): AttackOverrides {
    const numeric: Partial<Record<NumericTargetId, { operation: OverrideOperation; value: string }>> = {};
    for (const { id } of numericTargets(this.#scope, this.#takes)) {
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
      { numeric, die, damageTypes: types.length > 0 ? normalizeDamageTypes(types) : null, specialRules: this.#specialRules, effects: this.#effects },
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
