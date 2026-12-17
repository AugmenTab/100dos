import { independentItemCopy } from "../items/grant-relationships.js";
import { clearCopiedLocation } from "../effect-location.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

export abstract class Dos100ActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  // Core's copy of an Item dropped from another Actor or the world, made
  // an independent copy: it takes none of the source Actor's links (see
  // independentItemCopy). Sorting on this Actor, a non-owner's drop and a
  // compendium import stay with core; a compendium Item, like any world
  // Item, holds no links (see Dos100Item._preCreate).
  //
  // An injury from another Actor leaves its specific Body Location behind
  // (clearCopiedLocation), and says so; a world Item holds none.
  override async _onDropItem(event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.actor.isOwner || item.parent?.uuid === this.actor.uuid || item.pack) return super._onDropItem(event, item);
    const keepId = this.actor.items.get(item.id) === undefined;
    const data = independentItemCopy(item.toObject(), game.system.id);
    const cleared = item.parent !== null && clearCopiedLocation(data);
    const [created] = await this.actor.createEmbeddedDocuments("Item", [data], { keepId });
    if (created && cleared) ui.notifications?.info(game.i18n.format("DOS100.effect.medical.location.cleared", { name: created.name }));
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
