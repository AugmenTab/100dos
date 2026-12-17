import { Dos100Item } from "../../documents/item.js";
import { ListEditorDialog } from "../list-editor-dialog.js";

// An Item's Tags, in order: the shared list editor, saved on the Item.
export class TagsEditorDialog extends ListEditorDialog<void> {
  protected readonly cancelResult = undefined;
  protected readonly orderable = true;
  #item: Dos100Item;

  constructor(item: Dos100Item, options?: Partial<Record<string, unknown>>) {
    super((item.system as { tags: string[] }).tags, options);
    this.#item = item;
  }

  static override DEFAULT_OPTIONS = {
    window: { title: "DOS100.item.tagsEditor.title" },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/tags-editor.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { tags: [...this.rows] };
  }

  protected async result(rows: string[]): Promise<void> {
    await this.#item.update({ "system.tags": rows.filter((tag) => tag.trim().length > 0) });
  }
}
