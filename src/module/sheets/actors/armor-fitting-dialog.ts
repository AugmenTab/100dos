import { PromptDialog } from "../prompt-dialog.js";
import type { FittingChange, FittingContext } from "./armor-fitting-context.js";

export type ArmorFittingResult = { openedFor: string; changes: FittingChange[] };

// Each equipped Armor region's Body Location: automatic, or an explicit
// choice. Resolves only what the user changed, with the anatomy the
// dialog was opened for and what each changed region held then, or null
// on cancel; the sheet writes it only if none of that changed meanwhile
// (armorFittingUpdate).
export class ArmorFittingDialog extends PromptDialog<ArmorFittingResult | null> {
  protected override readonly cancelResult: ArmorFittingResult | null = null;
  readonly #context: FittingContext;

  static async prompt(context: FittingContext): Promise<ArmorFittingResult | null> {
    return new ArmorFittingDialog(context).wait();
  }

  constructor(context: FittingContext, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#context = context;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "armor-fitting-dialog"],
    position: { width: 560 },
    window: { title: "DOS100.combat.fitting.title" },
    actions: {
      saveAndClose: ArmorFittingDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/armor-fitting.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { ...this.#context };
  }

  protected async _onSaveAndClose(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const openedFor = this.#context.sourceItemId;
    if (openedFor === null) return void (await this.settle(null));
    const changes: FittingChange[] = [];
    for (const select of Array.from(this.element.querySelectorAll<HTMLSelectElement>("select[data-fitting-region]"))) {
      const row = this.#context.rows.find((r) => `${r.armorId}.${r.regionId}` === select.dataset.fittingRegion);
      if (!row || select.value === row.selected) continue;
      changes.push({ armorId: row.armorId, regionId: row.regionId, from: row.stored, locationId: select.value === "" ? null : select.value });
    }
    await this.settle({ openedFor, changes });
  }
}
