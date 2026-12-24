import { STATUS_IDS, type StatusId, isStatusId } from "../../status.js";
import { ListEditorDialog } from "../list-editor-dialog.js";

export type StatusRow = { value: string; options: { value: string; label: string; selected: boolean }[] };

// Each row's choices: every Status no other row has, so none can be
// granted twice. A new row starts with none chosen.
export function statusRows(rows: readonly string[], label: (id: StatusId) => string): StatusRow[] {
  return rows.map((value, index) => {
    const taken = new Set(rows.filter((_, i) => i !== index));
    return { value, options: STATUS_IDS.filter((id) => !taken.has(id)).map((id) => ({ value: id, label: label(id), selected: id === value })) };
  });
}

// Whether another row could hold a Status: one is left, and no row is
// still waiting for its own.
export const canAddStatus = (rows: readonly string[]): boolean => !rows.includes("") && new Set(rows).size < STATUS_IDS.length;

// The Statuses an Effect grants, one per row of the shared list editor.
// Resolves to the chosen set, or null when closed without saving; the
// caller checks and writes it (planGrantWrite).
export class StatusSetDialog extends ListEditorDialog<StatusId[] | null> {
  protected readonly cancelResult = null;
  protected readonly orderable = false;

  static prompt(statuses: readonly StatusId[]): Promise<StatusId[] | null> {
    return new StatusSetDialog(statuses).wait();
  }

  static override DEFAULT_OPTIONS = {
    window: { title: "DOS100.effect.statuses.dialogTitle" },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/shared/list-editor.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const localize = (key: string) => game.i18n.localize(key);
    return {
      rows: statusRows(this.rows, (id) => localize(`DOS100.status.${id}`)),
      orderable: false,
      rowLabel: localize("DOS100.effect.statuses.status"),
      chooseText: localize("DOS100.effect.statuses.choose"),
      deleteLabel: localize("DOS100.effect.statuses.remove"),
      addLabel: localize("DOS100.effect.statuses.add"),
      addDisabled: !canAddStatus(this.rows),
      emptyText: localize("DOS100.effect.statuses.none"),
    };
  }

  // A choice changes what the other rows may offer.
  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    for (const select of Array.from(this.element.querySelectorAll<HTMLSelectElement>("li[data-index] > select"))) {
      select.addEventListener("change", () => {
        this.captureRows();
        void this.render().then(() => this.element.querySelector<HTMLSelectElement>(`li[data-index="${select.dataset.index}"] > select`)?.focus());
      });
    }
  }

  protected result(rows: string[]): StatusId[] {
    return [...new Set(rows.filter(isStatusId))];
  }
}
