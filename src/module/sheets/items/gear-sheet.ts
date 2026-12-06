import { displayName } from "../../display-name.js";
import type { GearData } from "../../items/gear.js";
import { convertStacking, stackingConversionError } from "../../items/gear-stacking.js";
import { gearContext } from "./gear-context.js";
import { PhysicalItemSheet } from "./physical-item-sheet.js";

// Gear uses the shared physical sheet unchanged: the four primary tabs,
// the physical sidebar (with a stack's quantity and the Breakpoints), and
// the shared Actions, Uses, Notes, Changes and Links. Its own Details
// field is its identity (individual or stack). It has no nickname: only
// Weapons and Armor have one, for the Combat tab.
export class GearItemSheet extends PhysicalItemSheet {
  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "item", "gear"],
    position: { width: 820, height: 640 },
    actions: {
      toggleStacking: GearItemSheet.prototype._onToggleStacking,
    },
  };

  protected override get _hasActions(): boolean {
    return true;
  }

  protected override get _typeDetailsPartial(): string | null {
    return "systems/100dos/templates/items/gear-details-fields.hbs";
  }

  private get gearSystem(): GearData {
    return this.item.system as GearData;
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...(await super._prepareContext(options)),
      gear: gearContext(this.gearSystem),
    };
  }

  // Converts between an individual object and a stack, never creating or
  // discarding objects: a refused conversion says why and changes nothing.
  // The stacking is replaced whole, since an individual object has no
  // quantity to keep.
  protected async _onToggleStacking(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const { stacking, actions } = this.gearSystem;
    const target = stacking.type === "stack" ? "individual" : "stack";
    const reason = stackingConversionError(stacking, target, actions.uses);
    if (reason) {
      ui.notifications?.warn(game.i18n.format(reason, { name: displayName(this.item) }));
      return;
    }
    await this.item.update({ "system.stacking": foundry.data.operators.ForcedReplacement.create(convertStacking(stacking, target)) });
  }
}
