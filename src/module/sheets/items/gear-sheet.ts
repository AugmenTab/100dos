import type { GearData } from "../../items/gear.js";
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
  };

  protected override get _hasActions(): boolean {
    return true;
  }

  protected override get _typeDetailsPartial(): string | null {
    return "systems/100dos/templates/items/gear-details-fields.hbs";
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...(await super._prepareContext(options)),
      gear: gearContext(this.item.system as GearData),
    };
  }
}
