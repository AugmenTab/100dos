import { type GrantData } from "../items/grants.js";
import { ABSTRACT_ITEM_TYPES, ACTIONS_ITEM_TYPES, COMPOSITION_ITEM_TYPES, QUANTITY_USES_ITEM_TYPES } from "../items/item-types.js";
import type { FormulaScope } from "../derivation/formula.js";
import { type Actions, type OrdinaryActionsPoolUses, type QuantityActionsPoolUses, type UsagePeriod, isSingleUsePool, shouldRecharge, usesMaximum } from "../items/action.js";
import { ACTION_USE_REFUSALS, type ActionUseRefusal, planActionUse } from "../items/action-use.js";
import { submitRelative } from "../inventory/executor.js";
import { INVENTORY_ERROR_LABELS, planErr } from "../inventory/plan.js";
import { planItemValues } from "../inventory/planners.js";
import { needsResolution } from "../items/action-authoring.js";
import type { Dos100Actor } from "./actor.js";
import type { GearData } from "../items/gear.js";
import { type GearStacking, STACKABLE_ITEM_TYPES, exhaustionAdjustment, gearJointErrors, stackingConversionError, weaponJointErrors, weaponStackingError } from "../items/gear-stacking.js";
import { displayName } from "../display-name.js";
import { type EffectData, grantedStatuses } from "../items/effect.js";
import { type EffectOwnership, effectEnded, effectOwnership } from "../effect-ownership.js";
import { ensureItemTracker, hasItemTracker, itemTrackerCreateData } from "../actor-statuses.js";
import { CHARACTERISTIC_IDS } from "../characteristic.js";
import { uniqueIdentifier } from "../identifier.js";
import { EXCLUSIVE_ITEM_TYPES, exclusiveActivationUpdates } from "../exclusive-activation.js";
import { PHYSICAL_ITEM_TYPES, activationPath, activationState } from "../items/physical-item.js";
import { CONTAINMENT_REFUSALS, type ContainmentItem, containmentGraph, containmentRefusal, immediateContainer } from "../items/containment.js";
import { type ItemCollectionRef, collectionItems, collectionRef } from "../items/item-collection.js";
import { confirmContainerDeletion, containedCount, deleteContents } from "../items/container-operations.js";
import { CHILDREN_SETTLED, CONTENTS_DELETED, DELETE_INTERNAL_MAGAZINE, RESTORED } from "../items/operation-options.js";
import { magazineJointErrors, type MagazineData } from "../items/magazine.js";
import { reloadTimeErrors } from "../items/reload-time.js";
import { CHILD_CHOICES_KEPT, hasGrantRelationships, independentItemCopy, isReciprocalGrant, ownedGrantIds } from "../items/grant-relationships.js";
import { storageTypeChangeError, type AmmunitionStorage } from "../items/storage.js";
import { trackShieldCascade, withShieldOperation } from "../energy-shield-operations.js";
import {
  type WeaponAmmunition,
  installedMagazineId,
  internalMagazineCreateData,
  reconcileWeaponLink,
  weaponHolding,
} from "../items/weapon-ammunition.js";


function storedContainerId(system: unknown): string | null {
  const id = (system as { containerId?: unknown } | null)?.containerId;
  return typeof id === "string" && id !== "" ? id : null;
}

function itemView(item: Item): ContainmentItem {
  return { id: item.id, type: item.type, name: item.name, img: item.img, system: item.system };
}

function operationCollection(operation: { parent?: Actor | null; pack?: string | null }): ItemCollectionRef {
  if (operation.parent) return { kind: "actor", actor: operation.parent };
  if (operation.pack) return { kind: "pack", pack: operation.pack };
  return { kind: "world" };
}

export { ABSTRACT_ITEM_TYPES, ACTIONS_ITEM_TYPES, COMPOSITION_ITEM_TYPES, QUANTITY_USES_ITEM_TYPES };

// All item types that carry system.identifier and receive automatic seeding
// on creation (superset of ABSTRACT_ITEM_TYPES).
const IDENTIFIER_ITEM_TYPES = new Set([...ABSTRACT_ITEM_TYPES, ...COMPOSITION_ITEM_TYPES, "skill", "education", "weapon", "ammunition", "magazine", "armor", "gear", "container"]);

export function toCamelCase(str: string): string {
  const words = str.split(/[^a-zA-Z0-9]+/).filter(w => w.length > 0);
  if (words.length === 0) return "item";
  return words[0].toLowerCase() + words.slice(1).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join("");
}

// Whether an Item being created is a duplicate that still carries its
// original's identifier. Foundry's Duplicate and the PC sheet's both
// record the original in _stats.duplicateSource; once renamed or
// re-identified, a former duplicate dropped elsewhere keeps what it has.
function isFreshDuplicate(document: Item, identifier: string): boolean {
  const sourceUuid = document._stats?.duplicateSource;
  if (!sourceUuid) return false;
  const source = fromUuidSync<Item>(sourceUuid);
  return (source?.system as { identifier?: string } | undefined)?.identifier === identifier;
}

export class Dos100Item extends Item {
  // Every write to an Actor's Items (Document#update, #delete, the
  // embedded-document helpers, Item.create) goes through these, so each is
  // (part of) one bounded Energy Shield operation on this client; see
  // energy-shield-operations.ts. The cascades its hooks start join it.
  static override createDocuments(data: object[] = [], operation: Parameters<typeof Item.createDocuments>[1] = {}): Promise<Item[]> {
    return withShieldOperation(operation?.parent, () => super.createDocuments(data, operation));
  }

  static override updateDocuments(updates: object[] = [], operation: Parameters<typeof Item.updateDocuments>[1] = {}): Promise<Item[]> {
    return withShieldOperation(operation?.parent, () => super.updateDocuments(updates, operation));
  }

  static override deleteDocuments(ids: string[] = [], operation: Parameters<typeof Item.deleteDocuments>[1] = {}): Promise<Item[]> {
    return withShieldOperation(operation?.parent, () => super.deleteDocuments(ids, operation));
  }

  // Joint validation that needs more than one field. Foundry runs this on
  // creation and, through the client's dry-run update, on every update —
  // unlike a TypeDataModel's own validateJoint, which updates skip.
  static override validateJoint(data: Record<string, unknown>): void {
    super.validateJoint(data);
    if (data["type"] === "magazine" && data["system"]) {
      const errors = magazineJointErrors(data["system"] as MagazineData);
      if (errors.length > 0) throw new Error(errors.join("; "));
    }
    // The field's own validator doesn't stop a dotted write merging a base
    // into Single Loading; checking the merged Reload Time here does.
    if (data["type"] === "weapon" && data["system"]) {
      const errors = [...reloadTimeErrors((data["system"] as { reloadTime?: unknown }).reloadTime ?? null), ...weaponJointErrors(data["system"])];
      if (errors.length > 0) throw new Error(errors.join("; "));
    }
    if (data["type"] === "gear" && data["system"]) {
      const errors = gearJointErrors(data["system"] as Parameters<typeof gearJointErrors>[0]);
      if (errors.length > 0) throw new Error(errors.join("; "));
    }
  }

  override prepareBaseData(): void {
    super.prepareBaseData();
  }

  override prepareDerivedData(): void {
    super.prepareDerivedData();
    switch (this.type) {
      case "ability":
        this._prepareAbilityData();
        break;
      case "trait":
        this._prepareTraitData();
        break;
    }
  }

  protected _prepareAbilityData(): void {}
  protected _prepareTraitData(): void {}

  // The ids of the listed children (or supplements) this Item really owns:
  // those that exist on its Actor and name it as their granting parent. A
  // listed id that names another parent is a stale or copied reference,
  // and never this Item's to activate, deactivate or delete.
  ownedGrantIds(kind: "childItemIds" | "supplementItemIds"): string[] {
    const actor = this.actor;
    if (!actor) return [];
    const sysId = game.system.id;
    return ownedGrantIds(this.id, this.getFlag(sysId, kind) as string[] | undefined, (id) => {
      const item = actor.items.get(id);
      return item ? { grantedBy: item.getFlag(sysId, "grantedBy") } : undefined;
    });
  }

  get grantedItems(): Dos100Item[] {
    if (!this.actor) return [];
    const ids = [...this.ownedGrantIds("childItemIds"), ...this.ownedGrantIds("supplementItemIds")];
    return ids.flatMap(id => {
      const item = this.actor!.items.get(id);
      return item ? [item as Dos100Item] : [];
    });
  }

  // The parent that really grants this Item: it names that parent, and
  // the parent lists it.
  get grantingItem(): Dos100Item | null {
    const sysId = game.system.id;
    const id = this.getFlag(sysId, "grantedBy") as string | undefined;
    if (!id || !this.actor) return null;
    const parent = this.actor.items.get(id) as Dos100Item | undefined;
    if (!parent) return null;
    const lists = {
      childItemIds: parent.getFlag(sysId, "childItemIds") as string[] | undefined,
      supplementItemIds: parent.getFlag(sysId, "supplementItemIds") as string[] | undefined,
    };
    return isReciprocalGrant(this.id, id, parent.id, lists) ? parent : null;
  }

  // Whose an owned Effect is (effect-ownership.ts); null for anything else.
  get effectOwnership(): EffectOwnership | null {
    if (this.type !== "effect" || !this.actor) return null;
    return effectOwnership({
      linked: this.grantingItem !== null,
      deleteOnExpire: (this.system as EffectData).deleteOnExpire,
      delivered: Boolean(this.getFlag(game.system.id, "delivered")),
    });
  }

  // Whether an update just ended this Effect: a temporary one is then
  // deleted, with whatever it granted, rather than kept switched off.
  private _endedBy(data: object): boolean {
    const ownership = this.effectOwnership;
    if (!ownership) return false;
    const written = (data as { system?: { active?: boolean; duration?: { remaining?: number | null } } }).system;
    return effectEnded(ownership, { active: written?.active, remaining: written?.duration?.remaining }, (this.system as EffectData).duration);
  }

  // A world or compendium Item can hold no instantiated links: they name
  // documents on one Actor. One made from an owned Item (dragged to the
  // sidebar, or into a compendium) is cleaned of them here, so every later
  // copy of it starts clean too. Authored grants are kept.
  protected override async _preCreate(data: Record<string, unknown>, options: object, user: unknown): Promise<boolean | void> {
    if ((await super._preCreate(data, options, user)) === false) return false;
    if (this.type === "effect") this._preCreateEffect();
    if (this.parent) return;
    const source = this.toObject();
    if (!hasGrantRelationships(source, game.system.id)) return;
    this.updateSource({ flags: independentItemCopy(source, game.system.id)["flags"] ?? {} }, { recursive: false });
  }

  // An Effect that grants Statuses is created holding its tracker, in the
  // same write (status-grants.ts); a copy already holding one keeps it as
  // its own. A world or compendium Effect names no Actor's Body Location:
  // a specific location is bound on the owned copy.
  private _preCreateEffect(): void {
    const system = this.system as EffectData;
    if (grantedStatuses(system).length && !hasItemTracker(this)) {
      const effects = (this.toObject()["effects"] as object[] | undefined) ?? [];
      this.updateSource({ effects: [...effects, itemTrackerCreateData(this.name, this.img)] });
    }
    if (!this.parent && system.medical.location.scope === "location") {
      this.updateSource({ "system.medical.location": { scope: "none", sourceItemId: null, locationId: null } });
    }
  }

  // Seeds a missing system.identifier before the creation is written, so
  // it lands in the same database operation rather than a follow-up update.
  // Done batch-wide rather than per-Document in _preCreate so Items created
  // together (e.g. an Ability's grants) can't seed the same slug as each
  // other — each claimed slug is added to `taken` before the next.
  // Characteristic IDs are reserved (see identifier.ts), so an Item named
  // e.g. "Str" must not seed one.
  protected static override async _preCreateOperation(
    documents: Item[],
    operation: { parent?: Actor | null; pack?: string | null; keepId?: boolean },
    user: unknown,
  ): Promise<boolean | void> {
    if ((await super._preCreateOperation(documents, operation, user)) === false) return false;
    Dos100Item._sanitizeContainment(documents, operation);
    const taken = new Set<string>([
      ...CHARACTERISTIC_IDS,
      ...(operation.parent?.items ?? ([] as Item[]))
        .filter(i => IDENTIFIER_ITEM_TYPES.has(i.type))
        .map(i => (i.system as { identifier?: string }).identifier)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ]);
    for (const document of documents) {
      if (!IDENTIFIER_ITEM_TYPES.has(document.type)) continue;
      const existing = (document.system as { identifier?: string }).identifier;
      // A fresh duplicate ("Rifle (Copy)") takes an identifier from its own
      // name ("rifleCopy") rather than sharing its original's.
      if (existing && !isFreshDuplicate(document, existing)) {
        taken.add(existing);
        continue;
      }
      const slug = uniqueIdentifier(toCamelCase(document.name ?? ""), taken);
      taken.add(slug);
      document.updateSource({ "system.identifier": slug });
    }
  }

  // A Container goes with everything stored in it, however its deletion
  // was asked for (a sheet, the directory, a compendium, a macro). Its
  // contents are deleted first, as one checked and read-back operation
  // (see deleteContents); if that fails, nothing in this deletion goes
  // ahead, so nothing is left half-deleted or reported as gone when it
  // isn't. Items this deletion already includes are left to it, and the
  // contents deletion itself (CONTENTS_DELETED) starts no other.
  protected static override async _preDeleteOperation(documents: Item[], operation: Record<string, unknown>, user: unknown): Promise<boolean | void> {
    if ((await super._preDeleteOperation(documents, operation, user)) === false) return false;
    if (operation[CONTENTS_DELETED] === true) return;
    const deleting = new Set(documents.map((document) => document.id));
    for (const document of documents) {
      if (document.type === "container" && !(await deleteContents(document, deleting))) return false;
    }
  }

  // A created Item's containment reference must name a Container of the
  // collection it is created in: one already there, or (when the creation
  // keeps its ids, as a copied Container tree does) one created with it.
  // Anything else — a reference into the collection it was copied from, a
  // loop, an installed Magazine's own reference — is cleared, so the Item
  // lands at the root. A stored Item is not equipped.
  private static _sanitizeContainment(documents: Item[], operation: { parent?: Actor | null; pack?: string | null; keepId?: boolean }): void {
    const physical = documents.filter((document) => PHYSICAL_ITEM_TYPES.has(document.type));
    if (!physical.some((document) => storedContainerId(document.system) !== null)) return;
    const existing = collectionItems(operationCollection(operation));
    const batch = operation.keepId ? physical.filter((document) => !!document.id).map(itemView) : [];
    const graph = containmentGraph([...existing, ...batch]);
    for (const document of physical) {
      const target = storedContainerId(document.system);
      if (target === null) continue;
      const valid = operation.keepId && document.id
        ? immediateContainer(graph, document.id) === target && !graph.holder.has(document.id)
        : graph.items.get(target)?.type === "container" && existing.some((item) => item.id === target);
      if (!valid) document.updateSource({ "system.containerId": null });
      else if ((document.system as { equipped?: boolean }).equipped) document.updateSource({ "system.equipped": false });
    }
  }

  protected override _onCreate(data: object, options: object, userId: string): void {
    super._onCreate(data, options, userId);
    if (game.user?.id !== userId || !this.actor) return;
    // The cascades belong to this creation's Energy Shield operation.
    this._enforceExclusiveActivation();
    if (this.type === "weapon") trackShieldCascade(this.actor, this._reconcileMagazineLink());
    const grants = (this.system as { grants?: GrantData[] }).grants;
    if (!grants?.length) return;
    // Put back after a deletion: its supplements never went, so only the
    // children deleted with it are granted again.
    const restored = (options as Record<string, unknown>)[RESTORED] === true;
    const missing = restored ? (this.ownedGrantIds("childItemIds").length ? [] : grants.filter((grant) => grant.kind === "child")) : grants;
    if (missing.length) trackShieldCascade(this.actor, this._createGrants(missing, restored));
  }

  // A Weapon arriving on an Actor (acquired, duplicated, transferred) gets
  // a coherent Magazine link: see reconcileWeaponLink.
  private async _reconcileMagazineLink(): Promise<void> {
    const actor = this.actor;
    if (!actor) return;
    const ammunition = (this.system as { ammunition: WeaponAmmunition }).ammunition;
    const siblings = Array.from(actor.items).map((item) => ({ id: item.id, type: item.type, system: item.system }));
    switch (reconcileWeaponLink(this.id, ammunition, siblings)) {
      case "clear":
        await this.update({ "system.ammunition.magazineId": null });
        return;
      case "instantiate": {
        if (ammunition.type !== "internal") return;
        const data = internalMagazineCreateData(this.name, ammunition.magazine);
        const copiedName = this._duplicatedMagazineName();
        if (copiedName) data.name = copiedName;
        const [magazine] = await actor.createEmbeddedDocuments("Item", [data]);
        if (magazine) await this.update({ "system.ammunition.magazineId": magazine.id });
        return;
      }
    }
  }

  // A Weapon duplicated on its own Actor names its new internal Magazine
  // as a copy of the original's ("Tube (Copy)"), as the Weapon itself is.
  // A Weapon arriving from elsewhere names it from its definition.
  private _duplicatedMagazineName(): string | null {
    const sourceUuid = this._stats?.duplicateSource;
    const source = sourceUuid ? fromUuidSync<Item>(sourceUuid) : null;
    if (!source || source.actor !== this.actor) return null;
    const magazineId = installedMagazineId((source.system as { ammunition: WeaponAmmunition }).ammunition);
    const original = magazineId ? this.actor?.items.get(magazineId) : undefined;
    return original ? game.i18n.format("DOCUMENT.CopyOf", { name: original.name }) : null;
  }

  // Refuses edits that would silently destroy a Magazine's contents:
  // replacing a populated storage with another storage type. (Capacity
  // and Caliber against contents are joint validation; see validateJoint.)
  protected override async _preUpdate(changes: Record<string, unknown>, options: object, user: unknown): Promise<boolean | void> {
    if ((await super._preUpdate(changes, options, user)) === false) return false;
    if (PHYSICAL_ITEM_TYPES.has(this.type) && this._preUpdateContainment(changes) === false) return false;
    if (STACKABLE_ITEM_TYPES.has(this.type) && this._preUpdateStacking(changes) === false) return false;
    if (this.type === "magazine" && this._preUpdateMagazine(changes) === false) return false;
    this._keepChildChoices(changes);
  }

  private _preUpdateMagazine(changes: Record<string, unknown>): boolean | void {
    const next = foundry.utils.getProperty(changes, "system.storage") as AmmunitionStorage | undefined;
    if (!next || typeof next !== "object" || !("type" in next)) return;
    const reason = storageTypeChangeError((this.system as MagazineData).storage, next);
    if (reason) {
      ui.notifications?.warn(game.i18n.localize(reason));
      return false;
    }
  }

  // A parent being switched off (or unequipped) records, in the same write,
  // that its children keep their own choices (see CHILD_CHOICES_KEPT). Last,
  // since the rules above may be what unequips it.
  private _keepChildChoices(changes: Record<string, unknown>): void {
    if (!this.actor || this.childChoicesKept || !this.activated) return;
    if (foundry.utils.getProperty(changes, activationPath(this.type)) !== false) return;
    if (this.ownedGrantIds("childItemIds").length) foundry.utils.setProperty(changes, `flags.${game.system.id}.${CHILD_CHOICES_KEPT}`, true);
  }

  // Containment rules, however the update arrives (a sheet, a drop, the
  // Inventory, a macro). `changes` is already expanded.
  //   - A new Container must be a Container of this Item's own collection,
  //     not the Item itself or anything inside it (see containmentRefusal).
  //   - An installed Magazine goes wherever its Weapon goes: its own
  //     reference may only be cleared, or match its Weapon's Container.
  //   - A stored Item isn't equipped: moving one in unequips it in the same
  //     write (what it granted stops counting), and equipping one is refused.
  private _preUpdateContainment(changes: Record<string, unknown>): boolean | void {
    const system = this.system as { containerId: string | null; equipped: boolean };
    const containerChange = foundry.utils.getProperty(changes, "system.containerId");
    const equippedChange = foundry.utils.getProperty(changes, "system.equipped");
    const moving = containerChange !== undefined && (containerChange || null) !== system.containerId;
    if (!moving && equippedChange !== true) return;
    const name = displayName(this);
    const graph = containmentGraph(collectionItems(collectionRef(this)));
    const next = moving ? ((containerChange as string | null) || null) : immediateContainer(graph, this.id);
    if (moving) {
      const holderId = graph.holder.get(this.id);
      const refusal = holderId
        ? next === null || next === immediateContainer(graph, holderId) ? null : "installed"
        : containmentRefusal(graph, this.id, next);
      if (refusal) {
        const destination = next ? (graph.items.get(next)?.name ?? next) : "";
        ui.notifications?.warn(game.i18n.format(CONTAINMENT_REFUSALS[refusal], { name, destination }));
        return false;
      }
    }
    const stored = next !== null || (graph.holder.has(this.id) && immediateContainer(graph, this.id) !== null);
    if (!stored) return;
    if (equippedChange === true) {
      ui.notifications?.warn(game.i18n.format("DOS100.container.errors.equipContained", { name }));
      return false;
    }
    if (system.equipped) foundry.utils.setProperty(changes, "system.equipped", false);
  }

  // The identity and exhaustion rules of what may stack (Gear and Weapons),
  // however the update arrives (the sheet, the Inventory, an Action's use).
  // `changes` is already expanded, and runs before validation, so what is
  // added here is validated too.
  //   - Converting identity never creates or discards objects (see
  //     stackingConversionError); a refused conversion changes nothing.
  //   - A Weapon stack takes no ammunition (see weaponStackingError).
  //   - A stack reaching zero is unequipped in the same update, so what it
  //     granted stops counting; equipping an exhausted stack is refused.
  private _preUpdateStacking(changes: Record<string, unknown>): boolean | void {
    const system = this.system as Pick<GearData, "stacking" | "actions" | "equipped"> & { ammunition?: WeaponAmmunition };
    const warn = (key: string) => ui.notifications?.warn(game.i18n.format(key, { name: displayName(this) }));
    const stackingChange = foundry.utils.getProperty(changes, "system.stacking") as Record<string, unknown> | undefined;
    let stacking: GearStacking = system.stacking;
    if (stackingChange && typeof stackingChange === "object") {
      const written = { ...stackingChange };
      stacking = ("type" in stackingChange ? written : { ...system.stacking, ...written }) as GearStacking;
    }
    if (stacking.type !== system.stacking.type) {
      const per = foundry.utils.getProperty(changes, "system.actions.uses.per");
      const uses = (typeof per === "string" ? { per } : system.actions.uses) as QuantityActionsPoolUses;
      const reason = stackingConversionError(system.stacking, stacking.type, uses);
      if (reason) {
        warn(reason);
        return false;
      }
    }
    if (system.ammunition) {
      const type = foundry.utils.getProperty(changes, "system.ammunition.type") ?? system.ammunition.type;
      const reason = weaponStackingError(system.stacking, { stacking, ammunition: { type } });
      if (reason) {
        warn(reason);
        return false;
      }
    }
    const equippedChange = foundry.utils.getProperty(changes, "system.equipped");
    const equipped = typeof equippedChange === "boolean" ? equippedChange : system.equipped;
    switch (exhaustionAdjustment({ stacking, equipped }, equippedChange === true && !system.equipped)) {
      case "refuse":
        warn("DOS100.gear.errors.equipExhausted");
        return false;
      case "unequip":
        foundry.utils.setProperty(changes, "system.equipped", false);
        return;
    }
  }

  // A locked internal Magazine can't be deleted on its own: it goes with
  // its Weapon.
  protected override async _preDelete(options: Record<string, unknown>, user: unknown): Promise<boolean | void> {
    if ((await super._preDelete(options, user)) === false) return false;
    if (this.type !== "magazine" || !this.actor || options[DELETE_INTERNAL_MAGAZINE] === true) return;
    const holder = this.holdingWeapon;
    if (holder && (holder.system as { ammunition: WeaponAmmunition }).ammunition.type === "internal") {
      ui.notifications?.warn(game.i18n.localize("DOS100.magazine.errors.deleteInternal"));
      return false;
    }
  }

  // Core's confirmation (the directory, a compendium, a sheet), except for
  // a Container holding anything: that one says its contents go too.
  override async deleteDialog(options: object = {}, operation: object = {}): Promise<unknown> {
    if (this.type !== "container" || containedCount(this) === 0) return super.deleteDialog(options, operation);
    if (await confirmContainerDeletion(this)) await this.delete();
    return undefined;
  }

  protected override _onUpdate(data: object, options: object, userId: string): void {
    super._onUpdate(data, options, userId);
    if (game.user?.id !== userId) return;
    // An Effect given its first Status grants gets its tracker.
    if (this.type === "effect" && foundry.utils.hasProperty(data, "system.statuses")) void ensureItemTracker(this);
    if (!this.actor) return;
    if (this._endedBy(data)) {
      trackShieldCascade(this.actor, this.delete());
      return;
    }
    if (!foundry.utils.hasProperty(data, activationPath(this.type))) return;
    this._enforceExclusiveActivation();
    this._settleAlpha1Children(options);
  }

  // Whether this Item is on: active, or equipped for a physical one.
  get activated(): boolean {
    return activationState(this.type, this.system as { active?: boolean; equipped?: boolean }) === true;
  }

  get childChoicesKept(): boolean {
    return this.getFlag(game.system.id, CHILD_CHOICES_KEPT) === true;
  }

  // The Item above holding this one off, though it is itself active: the
  // nearest that is off (or, equipped, isn't carried) itself, not one that
  // is only held off in turn. Null when nothing does.
  get heldOffBy(): Dos100Item | null {
    const collection = (this.actor as Dos100Actor | null)?.derivation?.collection;
    if (!collection || !this.activated || collection.contributing.has(this.id)) return null;
    const seen = new Set([this.id]);
    let holder = this.grantingItem;
    for (let above = holder; above && !seen.has(above.id); above = above.grantingItem) {
      seen.add(above.id);
      holder = above;
      if (!above.activated) break;
    }
    return holder;
  }

  // A child's `active` is its own choice, which its parent never writes:
  // whether it counts is derived from its parents too (collect.ts). The
  // exception is a parent 0.1.0-alpha.1 switched off, whose children it
  // switched off as well (see CHILD_CHOICES_KEPT). They are switched on when
  // that parent is, as they were then. If one of them is chosen first, the
  // others are switched on at once, so that choice can be kept.
  private _settleAlpha1Children(options: object): void {
    const actor = this.actor!;
    const off = this.activated && !this.childChoicesKept ? this._childrenOn() : [];
    if (off.length) trackShieldCascade(actor, actor.updateEmbeddedDocuments("Item", off, { [CHILDREN_SETTLED]: true }));
    if ((options as Record<string, unknown>)[CHILDREN_SETTLED]) return;
    const parent = this.grantingItem;
    if (parent?.ownedGrantIds("childItemIds").includes(this.id)) trackShieldCascade(actor, parent.keepChildChoices(this.id));
  }

  // The updates that switch on every child but `except` that is off.
  // Children are always linkable types, which all carry `active`.
  private _childrenOn(except?: string): object[] {
    return this.ownedGrantIds("childItemIds").flatMap((id) => {
      const item = this.actor!.items.get(id) as Dos100Item | undefined;
      return item && id !== except && ABSTRACT_ITEM_TYPES.has(item.type) && !item.activated ? [{ _id: id, "system.active": true }] : [];
    });
  }

  /**
   * Makes this inactive parent's children's `active` their own choices from
   * now on: `chosen` stays as it is, and the others start switched on. Does
   * nothing for an active parent, or one that already keeps them.
   */
  async keepChildChoices(chosen?: string): Promise<void> {
    if (!this.actor || this.activated || this.childChoicesKept) return;
    await this.actor.updateEmbeddedDocuments("Item", [...this._childrenOn(chosen), { _id: this.id, [`flags.${game.system.id}.${CHILD_CHOICES_KEPT}`]: true }], { [CHILDREN_SETTLED]: true });
  }

  protected override _onDelete(options: object, userId: string): void {
    if (game.user?.id === userId && this.actor) {
      const actor = this.actor;
      // Only children that name this Item as their parent go with it.
      const deletions = this.ownedGrantIds("childItemIds");
      // A Weapon's locked internal Magazine goes with it; a detachable one
      // stays owned (the Weapon's link to it simply disappears).
      if (this.type === "weapon") {
        const ammunition = (this.system as { ammunition: WeaponAmmunition }).ammunition;
        const magazineId = installedMagazineId(ammunition);
        if (ammunition.type === "internal" && magazineId && actor.items.get(magazineId)) deletions.push(magazineId);
      }
      const existing = deletions.filter((id) => actor.items.get(id));
      if (existing.length) trackShieldCascade(actor, actor.deleteEmbeddedDocuments("Item", existing, { [DELETE_INTERNAL_MAGAZINE]: true }));
      // A deleted detachable Magazine leaves no dangling installation link.
      if (this.type === "magazine") {
        const holder = weaponHolding(this._siblingWeapons(), this.id);
        const unlink = holder ? (actor.items.get(holder.id) as Item | undefined)?.update({ "system.ammunition.magazineId": null }) : undefined;
        if (unlink) trackShieldCascade(actor, unlink);
      }
    }
    super._onDelete(options, userId);
  }

  private _siblingWeapons(): { id: string; system: { ammunition: WeaponAmmunition } }[] {
    return Array.from(this.actor?.items ?? [])
      .filter((item) => item.type === "weapon")
      .map((item) => ({ id: item.id, system: item.system as { ammunition: WeaponAmmunition } }));
  }

  // For a Magazine: the Weapon it is installed in or locked to, derived
  // from the Weapons' links (the Magazine stores no back-reference).
  get holdingWeapon(): Dos100Item | null {
    if (this.type !== "magazine" || !this.actor) return null;
    const holder = weaponHolding(this._siblingWeapons(), this.id);
    return holder ? ((this.actor.items.get(holder.id) as Dos100Item | undefined) ?? null) : null;
  }

  // When an exclusive-type Item (Race, Soldier Type) becomes active on an
  // Actor — however that happened: the Dashboard selector, the Item
  // sheet's own Active checkbox, an acquisition, a duplicate — every other
  // Item of the same type on that Actor is deactivated, so the most
  // recently activated one is the selection. What a deactivated Item
  // granted stops counting with it. A no-op when the batch that activated
  // this Item already deactivated the others.
  private _enforceExclusiveActivation(): void {
    if (!this.actor || !EXCLUSIVE_ITEM_TYPES.has(this.type)) return;
    if ((this.system as { active?: boolean }).active !== true) return;
    const candidates = Array.from(this.actor.items).map((item) => ({
      id: item.id,
      type: item.type,
      active: (item.system as { active?: boolean }).active === true,
    }));
    const updates = exclusiveActivationUpdates(candidates, this.type, this.id);
    if (updates.length) trackShieldCascade(this.actor, this.actor.updateEmbeddedDocuments("Item", updates));
  }

  private async _createGrants(grants: GrantData[], restored = false): Promise<void> {
    if (!this.actor) return;
    const sysId = game.system.id;
    // Embed a slot index in each item's flags so we can match the returned
    // documents back to their source grants regardless of return order —
    // createEmbeddedDocuments does not guarantee input-order output.
    const created = await this.actor.createEmbeddedDocuments(
      "Item",
      grants.map((g, i) => ({
        name: g.name,
        type: g.type,
        ...(g.img ? { img: g.img } : {}),
        // A child is switched on. Under an inactive parent that waits until
        // the parent lists it, so it never counts on its own meanwhile.
        system: g.kind === "child" ? { ...g.system, active: this.activated } : g.system,
        flags: { [sysId]: { grantedBy: this.id, _grantSlot: i } },
      })),
    );
    const childIds: string[] = [];
    const supplementIds: string[] = [];
    for (const item of created) {
      const slot = item.getFlag(sysId, "_grantSlot") as number | undefined;
      if (slot === undefined) continue;
      const g = grants[slot];
      if (!g) continue;
      if (g.kind === "child") childIds.push(item.id!);
      else supplementIds.push(item.id!);
    }
    await this.update({
      [`flags.${sysId}.childItemIds`]: childIds,
      ...(restored ? {} : { [`flags.${sysId}.supplementItemIds`]: supplementIds }),
    });
    if (childIds.length === 0) return;
    // An inactive parent put back already keeps its children's choices.
    const off = this.childChoicesKept && !this.activated ? this._childrenOn() : [];
    if (off.length) await this.actor.updateEmbeddedDocuments("Item", off, { [CHILDREN_SETTLED]: true });
    else await this.keepChildChoices();
  }

  // What this Item's use formulas (maxima and charge costs) read: its
  // prepared Actor's Characteristics, or nothing without one.
  get usesScope(): FormulaScope | undefined {
    return (this.parent as Dos100Actor | null)?.derivation?.characteristics.scope;
  }

  // The tail of this Item's queue of Action uses (see useAction).
  #actionUses: Promise<void> = Promise.resolve();

  /**
   * Triggers the named action on this Item, spending what it costs: its
   * shared Item cost from the shared pool (or, for a Single pool, from the
   * stack's quantity) and its own cost from its own pool. Everything is
   * checked before anything is written, and written in one update; if any
   * resource can't cover its cost, nothing is spent and a warning says why.
   * See planActionUse.
   *
   * Uses of one Item's Actions run one at a time, each planned from the
   * state the previous one left, so two quick uses can't both be planned
   * from the same stale quantity or charges.
   */
  useAction(actionId: string): Promise<void> {
    const use = this.#actionUses.then(() => this._useAction(actionId));
    this.#actionUses = use.catch(() => undefined);
    return use;
  }

  // The one entry point for using an Action (sheet, macro or script): it
  // honours the owning Actor's prepared availability, so an inactive Item,
  // or a child of an inactive granting parent, spends nothing.
  private async _useAction(actionId: string): Promise<void> {
    if (!ACTIONS_ITEM_TYPES.has(this.type)) return;
    const system = this.system as { actions: Actions<QuantityActionsPoolUses>; stacking?: GearStacking };
    const derivation = (this.parent as Dos100Actor | null)?.derivation;
    const available = derivation ? derivation.collection.usable.has(this.id!) : true;
    const plan = planActionUse(system.actions, actionId, system.stacking ?? null, available, this.usesScope);
    switch (plan.type) {
      case "ignored":
        return;
      case "refused":
        if (!(await this._resumeUse(actionId))) this._warnUseRefused(actionId, plan.reason);
        return;
      case "use": {
        // Anything with something to resolve (an Attack, a Test, a payload,
        // a delivered Effect) is used through the one Action Use dialog,
        // which spends only what it performs. Plain uses spend at once.
        const actor = this.parent as Dos100Actor | null;
        const action = system.actions.items[actionId];
        if (actor?.derivation && action && needsResolution(action)) {
          const { ActionUseDialog } = await import("../sheets/actors/action-use-dialog.js");
          await ActionUseDialog.open({ actor, token: actor.token }, this.id!, actionId);
          return;
        }
        if (Object.keys(plan.updates).length === 0) return;
        if (actor) await this._spendPlainUse(actor, actionId);
        else await this.update(plan.updates);
      }
    }
  }

  // A use this user already rolled is finished whatever is left now: the
  // last grenade of a stack is spent before its landing is confirmed.
  private async _resumeUse(actionId: string): Promise<boolean> {
    const actor = this.parent as Dos100Actor | null;
    if (!actor?.derivation) return false;
    const { pendingUseFor } = await import("../sheets/actors/use-record.js");
    if (!pendingUseFor(actor, this.id!, actionId)) return false;
    const { ActionUseDialog } = await import("../sheets/actors/action-use-dialog.js");
    await ActionUseDialog.open({ actor, token: actor.token }, this.id!, actionId);
    return true;
  }

  private _warnUseRefused(actionId: string, reason: ActionUseRefusal): void {
    const action = (this.system as { actions: Actions }).actions.items[actionId];
    ui.notifications?.warn(game.i18n.format(ACTION_USE_REFUSALS[reason], { name: `${displayName(this)}: ${action?.name ?? ""}` }));
  }

  // A plain use's spend, through the Actor's executor: two clients using the
  // last charge (or the last object) can't both have it. The second is
  // planned again from what the first left, and refused as it should be.
  private async _spendPlainUse(actor: Dos100Actor, actionId: string): Promise<void> {
    let refused: ActionUseRefusal | null = null;
    const label = `${displayName(this)}: ${(this.system as { actions: Actions }).actions.items[actionId]?.name ?? ""}`;
    const result = await submitRelative(actor, label, () => {
      const system = this.system as { actions: Actions<QuantityActionsPoolUses>; stacking?: GearStacking };
      const available = actor.derivation ? actor.derivation.collection.usable.has(this.id!) : true;
      const plan = planActionUse(system.actions, actionId, system.stacking ?? null, available, this.usesScope);
      if (plan.type === "refused") refused = plan.reason;
      if (plan.type !== "use") return planErr("nothingToDo");
      return planItemValues("useAction", this.id!, this.toObject(), plan.updates, { path: `flags.${game.system.id}.spend`, execution: foundry.utils.randomID() });
    });
    if (refused) this._warnUseRefused(actionId, refused);
    else if (!result.ok && result.error.reason !== "nothingToDo") ui.notifications?.warn(game.i18n.format(INVENTORY_ERROR_LABELS[result.error.reason], { detail: result.error.detail ?? "" }));
  }

  /**
   * Restores uses for all actions on this Item whose usage period matches
   * the given trigger, following the cascade rules in shouldRecharge. Also
   * restores the shared Actions pool if its period matches.
   */
  async rechargeActions(period: UsagePeriod | "encounter"): Promise<void> {
    const updates = this.rechargeUpdates(period);
    if (updates !== null) await this.update(updates);
  }

  /**
   * The update rechargeActions would apply, or null when nothing needs
   * restoring — returned rather than applied so a caller recharging many
   * Items can batch them into one updateEmbeddedDocuments call.
   */
  rechargeUpdates(period: UsagePeriod | "encounter"): Record<string, number> | null {
    if (!ACTIONS_ITEM_TYPES.has(this.type)) return null;
    const system = this.system as { actions: Actions<QuantityActionsPoolUses> };

    const updates: Record<string, number> = {};
    // Up to each pool's maximum; one that doesn't resolve restores nothing.
    const restore = (path: string, uses: OrdinaryActionsPoolUses) => {
      if (!shouldRecharge(period, uses.per)) return;
      const max = usesMaximum(uses, this.usesScope);
      if (max !== null && uses.value < max) updates[path] = max;
    };

    // A Single pool's resource is quantity, which nothing recharges.
    const sharedPool = system.actions.uses;
    if (!isSingleUsePool(sharedPool)) restore("system.actions.uses.value", sharedPool);
    for (const [id, action] of Object.entries(system.actions.items)) restore(`system.actions.items.${id}.uses.value`, action.uses);

    return Object.keys(updates).length > 0 ? updates : null;
  }
}
