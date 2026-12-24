import { statusIdsOf } from "../../status-grants.js";
import { ListEditorDialog } from "../list-editor-dialog.js";
import { statusOptions } from "./status-options.js";

// The Statuses an Effect grants: the shared list editor with a select per
// row. A Status chosen in one row can't be chosen in another. Resolves to
// the chosen ids, or null on cancel; the caller writes them.
export class GrantedStatusesDialog extends ListEditorDialog<string[] | null> {
  protected readonly cancelResult = null;
  protected readonly orderable = false;

  static override DEFAULT_OPTIONS = {
    window: { title: "DOS100.effect.statuses.dialogTitle" },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/shared/list-editor.hbs" },
  };

  static prompt(statuses: readonly string[]): Promise<string[] | null> {
    return new GrantedStatusesDialog(statuses).wait();
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const localize = (key: string) => game.i18n.localize(`DOS100.effect.statuses.${key}`);
    return {
      rows: this.rows.map((row) => ({ options: statusOptions(row, this.rows, localize("choose"), (id) => game.i18n.localize(`DOS100.status.${id}`)) })),
      orderable: false,
      rowLabel: localize("row"),
      deleteLabel: localize("remove"),
      addLabel: localize("add"),
      emptyText: localize("none"),
    };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    // A choice frees or takes a Status in the other rows.
    for (const select of Array.from(this.element.querySelectorAll<HTMLSelectElement>("li[data-index] > select"))) {
      select.addEventListener("change", () => {
        this.captureRows();
        void this.render();
      });
    }
  }

  protected result(rows: string[]): string[] {
    return [...new Set(statusIdsOf(rows))];
  }
}
