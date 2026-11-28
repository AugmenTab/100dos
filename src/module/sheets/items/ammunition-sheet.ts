import type { AmmunitionData } from "../../items/ammunition.js";
import { ammunitionAbbreviation } from "../../items/ammunition-snapshot.js";
import { summarizeOverrides } from "../../items/overrides.js";
import { PhysicalItemSheet } from "./physical-item-sheet.js";

// Ordinary and Special Ammunition are the same type: Special Ammunition
// differs by its authored properties and Attack Overrides.
export class AmmunitionItemSheet extends PhysicalItemSheet {
  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "item", "ammunition"],
    position: { width: 760, height: 560 },
  };

  protected override get _typeDetailsPartial(): string | null {
    return "systems/100dos/templates/items/ammunition-details-fields.hbs";
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const system = this.item.system as AmmunitionData;
    return {
      ...(await super._prepareContext(options)),
      ammunition: {
        abbreviationFallback: ammunitionAbbreviation({ name: this.item.name }),
        overridesSummary: summarizeOverrides(system.attackOverrides, (key) => game.i18n.localize(key)),
      },
    };
  }
}
