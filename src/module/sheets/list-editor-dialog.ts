import { PromptDialog } from "./prompt-dialog.js";

const ROW_FIELDS = "li[data-index] > input, li[data-index] > select";

// An open-ended list edited as a draft (templates/shared/list-editor.hbs):
// one text (or select) row per entry, rows added and deleted, then Save once or
// Cancel. Nothing is written while it's open; closing it any way but Save
// answers cancelResult (PromptDialog). Tags keep their order, so their
// rows can be dragged; an unordered set (Materials, Attack Properties,
// conditions) has no grip.
export abstract class ListEditorDialog<TResult> extends PromptDialog<TResult> {
  protected rows: string[];
  protected abstract readonly orderable: boolean;
  #dragIndex: number | null = null;

  constructor(rows: readonly string[], options?: Partial<Record<string, unknown>>) {
    super(options);
    this.rows = [...rows];
  }

  static override DEFAULT_OPTIONS: Record<string, unknown> = {
    classes: ["dos100", "dos100-list-editor-dialog"],
    position: { width: 360 },
    actions: {
      addRow: ListEditorDialog.prototype._onAddRow,
      deleteRow: ListEditorDialog.prototype._onDeleteRow,
      saveAndClose: ListEditorDialog.prototype._onSaveAndClose,
    },
  };

  // What Save answers, from the rows as typed.
  protected abstract result(rows: string[]): TResult | Promise<TResult>;

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    for (const input of Array.from(this.element.querySelectorAll<HTMLInputElement>("li[data-index] > input"))) {
      // Enter adds the next row rather than doing nothing.
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        void this._onAddRow();
      });
    }
    if (!this.orderable) return;
    for (const row of Array.from(this.element.querySelectorAll<HTMLElement>("li[data-index]"))) {
      row.addEventListener("dragstart", (event) => {
        if ((event.target as Element).closest("input")) return event.preventDefault();
        this.#dragIndex = Number(row.dataset.index);
        event.dataTransfer?.setData("text/plain", String(this.#dragIndex));
      });
      row.addEventListener("dragover", (event) => event.preventDefault());
      row.addEventListener("drop", (event) => {
        event.preventDefault();
        const target = Number(row.dataset.index);
        if (this.#dragIndex === null || this.#dragIndex === target) return;
        this.captureRows();
        const [moved] = this.rows.splice(this.#dragIndex, 1);
        this.rows.splice(target, 0, moved!);
        this.#dragIndex = null;
        void this.render();
      });
    }
  }

  // The rows as currently typed (the inputs hold the draft between renders).
  protected captureRows(): void {
    const inputs = this.element.querySelectorAll<HTMLInputElement | HTMLSelectElement>(ROW_FIELDS);
    if (inputs.length > 0 || this.rows.length === 0) this.rows = Array.from(inputs).map((input) => input.value);
  }

  protected async _onAddRow(): Promise<void> {
    this.captureRows();
    this.rows.push("");
    await this.render();
    Array.from(this.element.querySelectorAll<HTMLElement>(ROW_FIELDS)).at(-1)?.focus();
  }

  protected async _onDeleteRow(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.captureRows();
    this.rows.splice(Number(target.dataset.index), 1);
    await this.render();
  }

  protected async _onSaveAndClose(): Promise<void> {
    this.captureRows();
    await this.settle(await this.result(this.rows));
  }
}
