import type { Dos100Item } from "../../documents/item.js";
import { breakpointsMaxUpdate } from "../../items/breakpoints.js";
import { storedCount } from "../../items/storage.js";
import { changeWeaponCategory, changeWeaponType, isWeaponCategory } from "../../items/weapon-classification.js";
import {
  type WeaponAmmunitionType,
  defaultWeaponAmmunition,
  installedMagazineId,
  parseFamilies,
} from "../../items/weapon-ammunition.js";
import type { ReloadTime, WeaponData } from "../../items/weapon.js";
import type { MagazineData } from "../../items/magazine.js";
import { EMPTY_RAILS, suggestedRails } from "../../items/wielding.js";
import { displayName } from "../../display-name.js";
import { AmmunitionWorkbench } from "../workbench/ammunition-workbench.js";
import { PhysicalItemSheet } from "./physical-item-sheet.js";
import { type WeaponAmmunitionStatus, weaponContext } from "./weapon-context.js";

const AMMUNITION_TYPES = new Set<WeaponAmmunitionType>(["none", "internal", "detachable"]);

export class WeaponItemSheet extends PhysicalItemSheet {
  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "item", "weapon"],
    position: { width: 820, height: 640 },
    actions: {
      suggestRails: WeaponItemSheet.prototype._onSuggestRails,
      openMagazine: WeaponItemSheet.prototype._onOpenMagazine,
      openWorkbench: WeaponItemSheet.prototype._onOpenWorkbench,
    },
  };

  // A Weapon's attacks are its Actions.
  protected override get _hasActions(): boolean {
    return true;
  }

  protected override get _typeDetailsPartial(): string | null {
    return "systems/100dos/templates/items/weapon-details-fields.hbs";
  }

  private get weaponSystem(): WeaponData {
    return this.item.system as WeaponData;
  }

  private ammunitionStatus(): WeaponAmmunitionStatus {
    const actor = this.item.actor;
    const id = installedMagazineId(this.weaponSystem.ammunition);
    const magazine = id ? actor?.items.get(id) : undefined;
    if (!magazine || magazine.type !== "magazine") return { owned: actor !== null, magazine: null };
    const data = magazine.system as MagazineData;
    return {
      owned: true,
      magazine: {
        id: magazine.id,
        name: displayName(magazine),
        count: storedCount(data.storage),
        capacity: data.capacity,
        caliber: data.caliber,
        storageType: data.storage.type,
      },
    };
  }

  // The Weapon presents its Magazine's properties, so it re-renders when
  // that Magazine is edited, replaced or deleted.
  #magazineHooks: [string, number][] = [];

  #watchMagazine(): void {
    if (this.#magazineHooks.length > 0) return;
    const onChange = (doc: unknown): void => {
      const item = doc as Item;
      const actor = this.item.actor;
      if (!actor || item.parent?.id !== actor.id || item.id === this.item.id) return;
      if (item.type === "magazine") void this.render();
    };
    for (const hook of ["createItem", "updateItem", "deleteItem"]) this.#magazineHooks.push([hook, Hooks.on(hook, onChange)]);
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    for (const [hook, id] of this.#magazineHooks) Hooks.off(hook, id);
    this.#magazineHooks = [];
    return super.close(options);
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...(await super._prepareContext(options)),
      weapon: weaponContext(this.weaponSystem, this.ammunitionStatus()),
    };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    if (this.item.actor) this.#watchMagazine();
    const system = () => this.weaponSystem;
    const replace = (path: string, value: unknown) =>
      this.item.update({ [path]: foundry.data.operators.ForcedReplacement.create(value) });
    this._bindChange<HTMLSelectElement>("select[data-weapon-category]", async (select) => {
      if (!isWeaponCategory(select.value)) return this.render();
      return replace("system.classification", changeWeaponCategory(system().classification, select.value));
    });
    this._bindChange<HTMLSelectElement>("select[data-weapon-type]", async (select) =>
      replace("system.classification", changeWeaponType(system().classification, select.value)));
    this._bindChange<HTMLInputElement>("input[data-breakpoints-max]", async (input) => {
      const max = Number(input.value);
      if (!Number.isFinite(max)) return this.render();
      return this.item.update({ "system.breakpoints": breakpointsMaxUpdate(system().breakpoints, max) });
    });
    this._bindChange<HTMLSelectElement>("select[data-ammunition-type]", async (select) => {
      const type = select.value as WeaponAmmunitionType;
      // Changing the configuration would orphan an installed or locked
      // Magazine; the control is disabled then, and refused here too.
      if (!AMMUNITION_TYPES.has(type) || installedMagazineId(system().ammunition) !== null) return this.render();
      return replace("system.ammunition", defaultWeaponAmmunition(type));
    });
    this._bindChange<HTMLInputElement>("input[data-ammunition-families]", async (input) =>
      this.item.update({ "system.ammunition.families": parseFamilies(input.value) }));
    this._bindToggle("input[data-toggle-rails]", "system.rails", () => ({ ...EMPTY_RAILS }));
    this._bindToggle("input[data-toggle-optimal]", "system.range.optimal", () => ({ min: "", max: "" }));
    this._bindToggle("input[data-toggle-reach]", "system.range.reach", () => "");
    this._bindToggle("input[data-toggle-reload]", "system.reloadTime", (): ReloadTime => ({ type: "time", base: "" }));
    // Replaced whole, so a timed Weapon's base never survives into Single
    // Loading (the two are exclusive; see ReloadTime).
    this._bindChange<HTMLInputElement>("input[data-toggle-single-loading]", async (input) =>
      replace("system.reloadTime", input.checked ? { type: "singleLoading" } satisfies ReloadTime : { type: "time", base: "" } satisfies ReloadTime));
  }

  // A checkbox that switches a nullable property between null (not
  // applicable) and an empty authored value.
  private _bindToggle(selector: string, path: string, initial: () => unknown): void {
    this._bindChange<HTMLInputElement>(selector, async (input) =>
      this.item.update({ [path]: input.checked ? initial() : null }));
  }

  // The suggestion only fills Rails when asked; changing classification
  // or wielding never rewrites authored Rails.
  protected async _onSuggestRails(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const rails = suggestedRails(this.weaponSystem.classification, this.weaponSystem.wielding);
    if (rails) await this.item.update({ "system.rails": rails });
  }

  protected async _onOpenMagazine(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.identifier;
    if (id) this.item.actor?.items.get(id)?.sheet?.render(true);
  }

  protected async _onOpenWorkbench(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    await AmmunitionWorkbench.open(this.item as Dos100Item);
  }
}
