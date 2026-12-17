import { type AcquisitionStampType, acquisitionStampContext } from "../../items/acquisition-stamp.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

// The one editor for Language and Faction Training Stamps: the name (the
// acquired name) and the default XP cost.
export class AcquisitionStampSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "item", "acquisition-stamp"],
    position: { width: 420, height: "auto" as const },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
  };

  static override PARTS = {
    body: { template: "systems/100dos/templates/items/acquisition-stamp.hbs" },
  };

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const item = this.item;
    return {
      ...await super._prepareContext(options),
      ...acquisitionStampContext({ name: item.name ?? "", img: item.img ?? "", type: item.type as AcquisitionStampType, system: item.system }, this.id),
    };
  }
}
