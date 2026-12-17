import { normalizeIdentities } from "../identity.js";
import { type IdentitySummary } from "./identity-editor.js";
import { ListEditorDialog } from "./list-editor-dialog.js";

// What the dialog answers: the set to store (normalized), null to inherit,
// or undefined when cancelled (nothing is written).
export type IdentityEdit = string[] | null | undefined;

// One identity set's draft (the shared list editor): rows edited, then
// Save once. Unordered, so no grip. Opening it, or cancelling, takes no
// ownership of an inherited set; unticking Inherit starts an empty draft,
// and Save stores it.
export class IdentitySetDialog extends ListEditorDialog<IdentityEdit> {
  protected readonly cancelResult = undefined;
  protected readonly orderable = false;
  #summary: IdentitySummary;
  #inheriting: boolean;

  constructor(summary: IdentitySummary, options?: Partial<Record<string, unknown>>) {
    super(summary.own ? summary.values : [], {
      ...options,
      window: { title: game.i18n.format("DOS100.identity.edit", { name: summary.label }) },
    });
    this.#summary = summary;
    this.#inheriting = summary.inheritable && !summary.own;
  }

  static override PARTS = {
    form: { template: "systems/100dos/templates/shared/list-editor.hbs" },
  };

  static prompt(summary: IdentitySummary): Promise<IdentityEdit> {
    return new IdentitySetDialog(summary).wait();
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const name = this.#summary.label;
    return {
      rows: [...this.rows],
      orderable: false,
      rowLabel: name,
      deleteLabel: game.i18n.format("DOS100.identity.remove", { name }),
      addLabel: game.i18n.format("DOS100.identity.addNamed", { name }),
      emptyText: game.i18n.localize("DOS100.identity.none"),
      suggestions: this.#summary.suggestions,
      suggestionsId: `${this.id}-suggestions`,
      inheritLabel: this.#summary.inheritable ? game.i18n.format("DOS100.identity.inheritNamed", { name }) : null,
      inheriting: this.#inheriting,
      inactiveText: this.#inheriting ? this.#summary.inheritedText : null,
    };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    this.element.querySelector<HTMLInputElement>("input[data-list-inherit]")?.addEventListener("change", (event) => {
      this.captureRows();
      this.#inheriting = (event.target as HTMLInputElement).checked;
      void this.render();
    });
  }

  protected result(rows: string[]): IdentityEdit {
    return this.#inheriting ? null : normalizeIdentities(rows);
  }
}
