import type { Dos100Item } from "../../documents/item.js";
import { runInventoryOperation } from "../../inventory/actor-inventory.js";
import { planRecharge, planTopUp, planUnload } from "../../inventory/planners.js";
import type { MagazineData } from "../../items/magazine.js";
import { emptyStorage, isStorageType } from "../../items/storage.js";
import type { WeaponAmmunition } from "../../items/weapon-ammunition.js";
import { displayName } from "../../display-name.js";
import { AmmunitionWorkbench } from "../workbench/ammunition-workbench.js";
import { type MagazinePlacement, magazineContext } from "./magazine-context.js";
import { PhysicalItemSheet } from "./physical-item-sheet.js";

export class MagazineItemSheet extends PhysicalItemSheet {
  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "item", "magazine"],
    position: { width: 760, height: 620 },
    actions: {
      topUpMagazine: MagazineItemSheet.prototype._onTopUp,
      refillMagazine: MagazineItemSheet.prototype._onRefill,
      unloadMagazine: MagazineItemSheet.prototype._onUnload,
      rechargeMagazine: MagazineItemSheet.prototype._onRecharge,
    },
  };

  protected override get _typeDetailsPartial(): string | null {
    return "systems/100dos/templates/items/magazine-details-fields.hbs";
  }

  private placement(): MagazinePlacement {
    const holder = (this.item as Dos100Item).holdingWeapon;
    return {
      owned: this.item.actor !== null,
      weapon: holder
        ? { id: holder.id, name: displayName(holder), internal: (holder.system as { ammunition: WeaponAmmunition }).ammunition.type === "internal" }
        : null,
    };
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...(await super._prepareContext(options)),
      magazine: magazineContext(this.item.system as MagazineData, this.placement(), (key) => game.i18n.localize(key)),
    };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    // Changing storage type replaces the storage whole with an empty one
    // of the new type; the Item refuses it while anything is stored.
    this._bindChange<HTMLSelectElement>("select[data-storage-type]", async (select) => {
      if (!isStorageType(select.value)) return this.render();
      return this.item.update({ "system.storage": foundry.data.operators.ForcedReplacement.create(emptyStorage(select.value)) });
    });
    this._bindChange<HTMLInputElement>("input[data-toggle-reload-override]", async (input) =>
      this.item.update({ "system.reloadTimeOverride": input.checked ? { type: "add", value: "0" } : null }));
  }

  private get label(): string {
    return displayName(this.item);
  }

  protected async _onTopUp(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const actor = this.item.actor;
    if (actor) await runInventoryOperation(actor, `${game.i18n.localize("DOS100.workbench.topUp")}: ${this.label}`, (view) => planTopUp(view, this.item.id));
  }

  protected async _onUnload(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const actor = this.item.actor;
    if (actor) await runInventoryOperation(actor, `${game.i18n.localize("DOS100.workbench.unload")}: ${this.label}`, (view) => planUnload(view, this.item.id));
  }

  protected async _onRecharge(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const actor = this.item.actor;
    if (actor) await runInventoryOperation(actor, `${game.i18n.localize("DOS100.workbench.recharge")}: ${this.label}`, (view) => planRecharge(view, this.item.id));
  }

  // Refill and Tank fill need a pattern or a source: the Workbench.
  protected async _onRefill(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    await AmmunitionWorkbench.open(this.item as Dos100Item);
  }
}
