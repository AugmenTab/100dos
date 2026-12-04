import { independentItemCopy } from "../items/grant-relationships.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

export abstract class Dos100ActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  // Core's copy of an Item dropped from another Actor or the world, made
  // an independent copy: it takes none of the source Actor's links (see
  // independentItemCopy). Sorting on this Actor, a non-owner's drop and a
  // compendium import stay with core; a compendium Item, like any world
  // Item, holds no links (see Dos100Item._preCreate).
  override async _onDropItem(event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.actor.isOwner || item.parent?.uuid === this.actor.uuid || item.pack) return super._onDropItem(event, item);
    const keepId = this.actor.items.get(item.id) === undefined;
    const [created] = await this.actor.createEmbeddedDocuments("Item", [independentItemCopy(item.toObject(), game.system.id)], { keepId });
    return created ?? null;
  }

  static override DEFAULT_OPTIONS: Record<string, unknown> = {
    classes: ["dos100", "sheet", "actor"],
    position: { width: 1000, height: 760 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
  };

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...await super._prepareContext(options),
      actor: this.actor,
    };
  }
}
