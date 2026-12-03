import {
  SPECIAL_RULES,
  type ActionSpecialRules,
  type SpecialRuleId,
  type SpecialRuleRowMode,
  normalizeSpecialRules,
  specialRuleModes,
} from "../../items/special-rules.js";
import { PromptDialog } from "../prompt-dialog.js";

export type SpecialRuleRowContext = {
  id: SpecialRuleId;
  name: string;
  hasValue: boolean;
  modes: { value: SpecialRuleRowMode; labelKey: string; selected: boolean }[];
  formula: string;
  formulaEnabled: boolean;
};

const MODE_LABELS: Record<SpecialRuleRowMode, string> = {
  inherit: "DOS100.item.specialRulesDialog.mode.inherit",
  disabled: "DOS100.item.specialRulesDialog.mode.disabled",
  override: "DOS100.item.specialRulesDialog.mode.override",
  add: "DOS100.item.specialRulesDialog.mode.add",
  scale: "DOS100.item.specialRulesDialog.mode.scale",
};

// Modes whose operand field is used, for a rule with a value.
const OPERAND_MODES = new Set<SpecialRuleRowMode>(["override", "add", "scale"]);
// Modes that can't be saved without an operand.
const OPERAND_REQUIRED = new Set<SpecialRuleRowMode>(["add", "scale"]);

// Pure, for the browser tier: one row per Special Rule, offering only the
// modes valid for that rule (Add and Scale only for rules with a value).
export function specialRuleRows(current: ActionSpecialRules): SpecialRuleRowContext[] {
  return (Object.keys(SPECIAL_RULES) as SpecialRuleId[]).map((id) => {
    const override = current[id];
    const mode: SpecialRuleRowMode = override?.mode ?? "inherit";
    const hasValue = SPECIAL_RULES[id].hasValue;
    return {
      id,
      name: SPECIAL_RULES[id].name,
      hasValue,
      modes: specialRuleModes(id).map((value) => ({ value, labelKey: MODE_LABELS[value], selected: value === mode })),
      formula: override && "formula" in override ? (override.formula ?? "") : "",
      formulaEnabled: hasValue && OPERAND_MODES.has(mode),
    };
  });
}

// Edits a Special Rules override map — an Action's, an Ammunition's, a
// Magazine's, or a probabilistic outcome's. Resolves to the new map, or
// null on cancel. The caller writes it.
export class SpecialRulesDialog extends PromptDialog<ActionSpecialRules | null> {
  protected readonly cancelResult = null;
  #current: ActionSpecialRules;

  constructor(current: ActionSpecialRules, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#current = current;
  }

  static prompt(current: ActionSpecialRules): Promise<ActionSpecialRules | null> {
    return new SpecialRulesDialog(current).wait();
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "special-rules-dialog"],
    position: { width: 520 },
    window: { title: "DOS100.item.specialRulesDialog.title" },
    actions: {
      saveAndClose: SpecialRulesDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/special-rules-dialog.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { rows: specialRuleRows(this.#current) };
  }

  override _onRender(_context: Record<string, unknown>, _options: Record<string, unknown>): void {
    for (const row of Array.from(this.element.querySelectorAll<HTMLElement>("[data-rule-id-row]"))) {
      const id = row.dataset.ruleIdRow as SpecialRuleId;
      const modeSelect = row.querySelector<HTMLSelectElement>("select");
      const formulaInput = row.querySelector<HTMLInputElement>("input");
      if (!modeSelect || !formulaInput) continue;
      modeSelect.addEventListener("change", () => {
        const mode = modeSelect.value as SpecialRuleRowMode;
        const enabled = SPECIAL_RULES[id].hasValue && OPERAND_MODES.has(mode);
        formulaInput.disabled = !enabled;
        formulaInput.required = OPERAND_REQUIRED.has(mode);
        if (!enabled) formulaInput.value = "";
      });
      formulaInput.required = OPERAND_REQUIRED.has(modeSelect.value as SpecialRuleRowMode);
    }
  }

  protected async _onSaveAndClose(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    for (const input of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[required]"))) {
      if (!input.reportValidity()) return;
    }
    const rows = Array.from(this.element.querySelectorAll<HTMLElement>("[data-rule-id-row]")).map((row) => ({
      id: row.dataset.ruleIdRow as SpecialRuleId,
      mode: (row.querySelector<HTMLSelectElement>("select")?.value ?? "inherit") as SpecialRuleRowMode,
      formula: row.querySelector<HTMLInputElement>("input")?.value,
    }));
    await this.settle(normalizeSpecialRules(rows));
  }
}

// Writes a Special Rules map at `path`, replacing it whole so that a
// changed mode never leaves a stale operand behind.
export function specialRulesUpdate(path: string, rules: ActionSpecialRules): Record<string, unknown> {
  return { [path]: foundry.data.operators.ForcedReplacement.create(rules) };
}
