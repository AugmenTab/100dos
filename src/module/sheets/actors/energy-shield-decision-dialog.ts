import type { ShieldDecision, ShieldPlanningInput, ShieldResolution } from "../../energy-shield-lifecycle.js";
import { prospectivePrimaryStatistics } from "../../derivation/energy-shields.js";
import { derivationLabels } from "../../derivation/labels.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import type { PcDerivation } from "../../derivation/prepare-pc.js";
import { PromptDialog } from "../prompt-dialog.js";
import { type ShieldDecisionContext, shieldDecisionContext } from "../energy-shield-context.js";

// Asks which shield should be the primary when an operation introduced a
// competing exclusive source (replace: Switch or Cancel), or several
// candidates arrived at once with no primary (choose). Every figure is
// the shield's resolved figure as the primary, after the Actor's shield
// Changes. Cancel (or closing) keeps the current primary and its state,
// and leaves the new source unselected.
export class EnergyShieldDecisionDialog extends PromptDialog<ShieldResolution | null> {
  protected override readonly cancelResult: ShieldResolution | null = null;
  readonly #context: ShieldDecisionContext;
  readonly #actorName: string;

  static async prompt(actor: Actor, decision: ShieldDecision, input: ShieldPlanningInput): Promise<ShieldResolution | null> {
    const derivation = (actor as Actor & { derivation?: PcDerivation }).derivation;
    if (!derivation) return null;
    const context = { changes: derivation.collection.changes, scope: derivation.characteristics.scope, labels: derivationLabels(gameText()) };
    const rows = shieldDecisionContext(decision, input.state.sources, (source) => prospectivePrimaryStatistics(source, context));
    return new EnergyShieldDecisionDialog(rows, actor.name).wait();
  }

  constructor(context: ShieldDecisionContext, actorName: string, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#context = context;
    this.#actorName = actorName;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "energy-shield-decision-dialog"],
    position: { width: 520 },
    window: { title: "DOS100.energyShield.decision.replaceTitle" },
    actions: {
      confirm: EnergyShieldDecisionDialog.prototype._onConfirm,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/energy-shield-decision.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#context.kind === "replace" ? "DOS100.energyShield.decision.replaceTitle" : "DOS100.energyShield.decision.chooseTitle");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { ...this.#context, actorName: this.#actorName };
  }

  protected async _onConfirm(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const checked = this.element.querySelector<HTMLInputElement>("input[name='primary']:checked");
    await this.settle({ primary: checked?.value ?? this.#context.initial });
  }
}
