import { resolveTargetLabel } from "../../change-targets.js";
import type { Dos100Actor } from "../../documents/actor.js";
import { PromptDialog } from "../prompt-dialog.js";
import { validationGroups } from "./validation-context.js";

// The Settings page's Validate Actor dialog: a read-only, grouped view of
// the Actor's latest preparation diagnostics (validation-context.ts), with
// each originating Item one click away. It reads `actor.derivation` and
// never prepares, reconciles or writes anything; it re-renders with the
// Actor, so fixing a problem elsewhere updates it.
export class ActorValidationDialog extends PromptDialog<null> {
  protected override readonly cancelResult = null;
  readonly #actor: Dos100Actor;

  static async open(actor: Dos100Actor): Promise<void> {
    await new ActorValidationDialog(actor).wait();
  }

  constructor(actor: Dos100Actor, options?: Partial<Record<string, unknown>>) {
    super({ id: `dos100-validation-${actor.id}`, ...options });
    this.#actor = actor;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog"],
    position: { width: 520 },
    window: { resizable: true },
    actions: {
      openValidationItem: ActorValidationDialog.prototype._onOpenItem,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/actor-validation.hbs", scrollable: [""] },
  };

  get title(): string {
    return game.i18n.format("DOS100.validation.title", { name: this.#actor.name ?? "" });
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const actor = this.#actor;
    const derivation = actor.derivation;
    const localize = (key: string) => game.i18n.localize(key);
    const format = (key: string, data?: Record<string, string>) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
    const composition = (["race", "soldierType"] as const).flatMap((kind) => {
      const selection = derivation?.collection[kind];
      return selection?.status === "selected" ? [{ kind, id: selection.item.id, name: selection.item.name }] : [];
    });
    const groups = derivation
      ? validationGroups({
          diagnostics: derivation.diagnostics,
          itemName: (id) => derivation.collection.itemsById.get(id)?.name,
          composition,
          format,
          targetLabel: (target) => {
            const label = resolveTargetLabel(target, localize, actor as unknown as Parameters<typeof resolveTargetLabel>[2]);
            // An unknown key localizes to itself: show the target as stored.
            return label.startsWith("DOS100.") ? target : label;
          },
        })
      : [];
    const count = groups.reduce((total, group) => total + group.entries.length, 0);
    return { groups, count, summary: game.i18n.format("DOS100.validation.summary", { count: String(count) }) };
  }

  // Re-rendered by the Actor's own updates, like its sheet.
  get #apps(): Record<string, unknown> {
    return (this.#actor as unknown as { apps: Record<string, unknown> }).apps;
  }

  override async _onFirstRender(context: Record<string, unknown>, options: Record<string, unknown>): Promise<void> {
    await super._onFirstRender(context, options);
    this.#apps[this.id] = this;
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    delete this.#apps[this.id];
    return super.close(options);
  }

  protected _onOpenItem(_event: PointerEvent, target: HTMLElement): void {
    const id = target.dataset.itemId;
    const item = id ? this.#actor.items.get(id) : undefined;
    item?.sheet?.render(true);
  }
}
