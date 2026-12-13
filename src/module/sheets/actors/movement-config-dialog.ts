import type { ActorMovement } from "../../movement.js";
import { PromptDialog } from "../prompt-dialog.js";
import { type MovementGroup, type MovementGroupContext, movementGroupContext, movementGroupUpdate } from "./movement-config-context.js";

// The Settings page's Movement dialog for one movement group (Land, or an
// alternate mode): its authored speed formulas and, for an alternate mode,
// whether it exists (movement-config-context.ts). Resolves the Actor
// update to make, or null on cancel; it writes nothing itself.
export class MovementConfigDialog extends PromptDialog<Record<string, unknown> | null> {
  protected override readonly cancelResult = null;
  readonly #context: MovementGroupContext;
  readonly #actorName: string;

  static async prompt(movement: ActorMovement, group: MovementGroup, actorName: string): Promise<Record<string, unknown> | null> {
    return new MovementConfigDialog(movementGroupContext(movement, group), actorName).wait();
  }

  constructor(context: MovementGroupContext, actorName: string, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#context = context;
    this.#actorName = actorName;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog"],
    position: { width: 560 },
    actions: {
      saveAndClose: MovementConfigDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/movement-config.hbs" },
  };

  get title(): string {
    const mode = game.i18n.localize(`DOS100.movement.modes.${this.#context.group}`);
    return game.i18n.format("DOS100.pc.settings.movement.title", { mode, name: this.#actorName });
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const context = this.#context;
    const localize = (key: string) => game.i18n.localize(key);
    return {
      sheetId: this.id,
      ...context,
      sections: context.sections.map((section) => ({
        label: localize(section.labelKey),
        rows: section.rows.map((speed) => ({
          ...speed,
          label: localize(speed.labelKey),
          rule: speed.ruleKey ? localize(speed.ruleKey) : null,
          placeholder: localize(speed.ruleKey ? "DOS100.pc.settings.movement.standard" : "DOS100.pc.settings.movement.noStandard"),
          // An unavailable mode's current speeds don't exist.
          current: context.available ? speed.value : null,
        })),
      })),
    };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    // An alternate mode's formulas follow its availability checkbox.
    const toggle = this.element.querySelector<HTMLInputElement>('[name="available"]');
    const sync = () => {
      for (const field of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[data-speed-formula]"))) field.disabled = toggle !== null && !toggle.checked;
    };
    toggle?.addEventListener("change", sync);
    sync();
  }

  protected async _onSaveAndClose(): Promise<void> {
    const formulas: Record<string, string> = {};
    for (const input of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[data-speed-formula]"))) formulas[input.name] = input.value;
    const toggle = this.element.querySelector<HTMLInputElement>('[name="available"]');
    await this.settle(movementGroupUpdate(this.#context, formulas, toggle ? toggle.checked : true));
  }
}
