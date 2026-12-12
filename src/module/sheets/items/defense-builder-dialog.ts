import { ACTION_TYPES } from "../../items/action.js";
import { DAMAGE_TYPES } from "../../items/damage.js";
import { SPECIAL_RULES } from "../../items/special-rules.js";
import {
  CRITERION_DOMAINS,
  CRITERION_TYPES,
  DAMAGE_STAGES,
  DEFENSE_CLASSIFICATIONS,
  DEFENSE_TARGETS,
  type DamageStage,
  type Defense,
  type DefenseCriterion,
  type NumericOperationType,
  type DefenseCriterionType,
  type DefenseMatchList,
  type DefenseOperationKind,
  type DefenseTarget,
  MATCH_LISTS,
  NUMERIC_OPERATION_TYPES,
  TARGET_RULES,
  allowedOperations,
  blankCriterion,
  blankDefense,
  defenseErrors,
  shapeDefense,
} from "../../defense.js";
import { identityDisplay } from "../../identity.js";
import { PromptDialog } from "../prompt-dialog.js";

// One editing row. `key` is the row's identity for the dialog's lifetime:
// its fields are named by it and Remove names it, so reading the form and
// removing a row never depend on the rows' positions, and moving a row to
// another list never reorders them.
type CriterionRow = { key: string; list: DefenseMatchList; criterion: DefenseCriterion };

// Criteria naming an open identity, typed rather than chosen.
const OPEN_CRITERIA = new Set<DefenseCriterionType>(["material", "property", "condition"]);

// The Defense Builder: adds or edits one Defense as a whole — name and
// description, classification, target (with its Special Rule or
// exposure), the operations that target allows (a numeric operation with
// its operand and, for damage, its stage; prevention; suppression; none
// for a descriptive rule), the all / any / exclude criteria its target's
// events can describe, and an optional stacking identity. Changing the
// target or operation reshapes the draft (shapeDefense), so the dialog
// never holds an invalid combination. Resolves the Defense, or null on
// cancel.
export class DefenseBuilderDialog extends PromptDialog<Defense | null> {
  protected override readonly cancelResult: Defense | null = null;
  #defense: Defense;
  // Criteria in editing order; each keeps its list.
  #criteria: CriterionRow[];
  #nextKey = 0;
  readonly #adding: boolean;

  static async prompt(initial: Defense | null): Promise<Defense | null> {
    return new DefenseBuilderDialog(initial).wait();
  }

  constructor(initial: Defense | null, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#adding = initial === null;
    this.#defense = structuredClone(initial ?? blankDefense(foundry.utils.randomID(), game.i18n.localize("DOS100.defense.new")));
    this.#criteria = MATCH_LISTS.flatMap((list) => this.#defense.match[list].map((criterion) => this.#row(list, criterion)));
  }

  #row(list: DefenseMatchList, criterion: DefenseCriterion): CriterionRow {
    return { key: `c${this.#nextKey++}`, list, criterion };
  }

  // The draft's match lists from the rows, in row order.
  #syncMatch(): void {
    this.#defense.match = { all: [], any: [], exclude: [] };
    for (const { list, criterion } of this.#criteria) this.#defense.match[list].push(criterion);
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "defense-builder-dialog"],
    position: { width: 560 },
    actions: {
      addCriterion: DefenseBuilderDialog.prototype._onAddCriterion,
      removeCriterion: DefenseBuilderDialog.prototype._onRemoveCriterion,
      saveAndClose: DefenseBuilderDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/defense-builder.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#adding ? "DOS100.defense.addTitle" : "DOS100.defense.editTitle");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const defense = this.#defense;
    const localize = (key: string) => game.i18n.localize(key);
    const options = (values: readonly string[], label: (value: string) => string, selected: string | null | undefined) =>
      values.map((value) => ({ value, label: label(value), selected: value === selected }));
    const rule = TARGET_RULES[defense.target];
    const domainTypes = CRITERION_TYPES.filter((type) => CRITERION_DOMAINS[type] === rule.domain);
    const numeric = defense.operation?.kind === "numeric" ? defense.operation : null;
    return {
      sheetId: this.id,
      defense,
      classifications: options(DEFENSE_CLASSIFICATIONS, (v) => localize(`DOS100.defense.classification.${v}`), defense.classification),
      targets: options(DEFENSE_TARGETS, (v) => localize(`DOS100.defense.target.${v}`), defense.target),
      targetHint: localize(`DOS100.defense.targetHint.${defense.target}`),
      rules: defense.target === "specialRule" ? options(Object.keys(SPECIAL_RULES), (v) => localize(SPECIAL_RULES[v as keyof typeof SPECIAL_RULES].name), defense.rule) : null,
      hasExposure: defense.target === "environmentalExposure",
      operationKinds: rule.operations.length > 0 ? options(allowedOperations(defense.target, defense.rule), (v) => localize(`DOS100.defense.operation.${v}`), defense.operation?.kind) : null,
      numeric: numeric
        ? {
            types: options(NUMERIC_OPERATION_TYPES, (v) => localize(`DOS100.overrides.operation.${v}`), numeric.type),
            value: numeric.value,
            stages: rule.stage ? options(DAMAGE_STAGES, (v) => localize(`DOS100.defense.stage.${v}`), numeric.stage) : null,
          }
        : null,
      canMatch: domainTypes.length > 0,
      criteria: this.#criteria.map(({ key, list, criterion }) => ({
        key,
        lists: options(MATCH_LISTS, (v) => localize(`DOS100.defense.match.${v}`), list),
        types: options(domainTypes, (v) => localize(`DOS100.defense.criterion.${v}`), criterion.type),
        value: criterion.value,
        choices: this.#choices(criterion),
      })),
      stacking: defense.stacking ?? "",
    };
  }

  // A closed vocabulary's options, or null for an open identity.
  #choices(criterion: DefenseCriterion): { value: string; label: string; selected: boolean }[] | null {
    const localize = (key: string) => game.i18n.localize(key);
    const table: Record<string, string> | null =
      criterion.type === "damageType" ? DAMAGE_TYPES
      : criterion.type === "actionType" ? ACTION_TYPES
      : criterion.type === "specialRule" ? Object.fromEntries(Object.entries(SPECIAL_RULES).map(([id, entry]) => [id, entry.name]))
      : null;
    return table ? Object.entries(table).map(([value, key]) => ({ value, label: localize(key), selected: value === criterion.value })) : null;
  }

  // Reads the form into the draft, reshaped for its target and kind.
  #readForm(): void {
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (!form) return;
    const value = (name: string) => form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${name}"]`)?.value;
    const draft = this.#defense;
    draft.name = (value("name") ?? "").trim();
    draft.description = value("description") ?? "";
    draft.classification = (value("classification") ?? draft.classification) as Defense["classification"];
    const target = (value("target") ?? draft.target) as DefenseTarget;
    if (value("rule") !== undefined) draft.rule = value("rule") as Defense["rule"];
    if (value("exposure") !== undefined) draft.exposure = identityDisplay(value("exposure")!);
    const operation = draft.operation;
    if (operation?.kind === "numeric") {
      draft.operation = {
        ...operation,
        type: (value("operationType") ?? operation.type) as NumericOperationType,
        value: (value("operand") ?? operation.value).trim(),
        ...(value("stage") !== undefined ? { stage: value("stage") as DamageStage } : {}),
      };
    }
    this.#criteria = this.#criteria.map(({ key, list, criterion }) => {
      const type = (value(`criteria.${key}.type`) ?? criterion.type) as DefenseCriterionType;
      const next = type === criterion.type ? criterion : blankCriterion(type);
      const raw = type === criterion.type ? value(`criteria.${key}.value`) : undefined;
      return {
        key,
        list: (value(`criteria.${key}.list`) ?? list) as DefenseMatchList,
        criterion: { ...next, value: raw === undefined ? next.value : OPEN_CRITERIA.has(type) ? identityDisplay(raw) : raw } as DefenseCriterion,
      };
    });
    const stacking = identityDisplay(value("stacking") ?? "");
    draft.stacking = stacking === "" ? null : stacking;
    this.#syncMatch();
    const kind = (value("operationKind") ?? draft.operation?.kind ?? null) as DefenseOperationKind | null;
    this.#defense = shapeDefense(this.#defense, target, kind);
    // Rows outside the new target's domain were dropped; the rest keep
    // their keys and order.
    const domain = TARGET_RULES[target].domain;
    this.#criteria = this.#criteria.filter(({ criterion }) => CRITERION_DOMAINS[criterion.type] === domain);
    this.#syncMatch();
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    // Structural choices reshape the form.
    for (const select of Array.from(this.element.querySelectorAll<HTMLSelectElement>("select[data-reshape]"))) {
      select.addEventListener("change", () => {
        this.#readForm();
        void this.render();
      });
    }
  }

  protected async _onAddCriterion(): Promise<void> {
    this.#readForm();
    const type = CRITERION_TYPES.find((t) => CRITERION_DOMAINS[t] === TARGET_RULES[this.#defense.target].domain);
    if (!type) return;
    this.#criteria.push(this.#row("all", blankCriterion(type)));
    this.#syncMatch();
    await this.render();
  }

  // Removes the row whose Remove was clicked, by its key.
  protected async _onRemoveCriterion(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#readForm();
    this.#criteria = this.#criteria.filter((row) => row.key !== target.dataset.criterionKey);
    this.#syncMatch();
    await this.render();
  }

  protected async _onSaveAndClose(): Promise<void> {
    this.#readForm();
    const errors = defenseErrors(this.#defense);
    const name = this.element.querySelector<HTMLInputElement>('[name="name"]');
    name?.setCustomValidity(errors.includes("blankName") ? game.i18n.localize("DOS100.defense.errors.blankName") : "");
    if (errors.length > 0) {
      const others = errors.filter((code) => code !== "blankName");
      if (others.length > 0) ui.notifications?.warn(others.map((code) => game.i18n.localize(`DOS100.defense.errors.${code}`)).join(" "));
      name?.reportValidity();
      return;
    }
    await this.settle(this.#defense);
  }
}
