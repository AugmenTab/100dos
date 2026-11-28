import { type GrantData } from "../items/grants.js";
import { type Actions, type UsagePeriod, shouldRecharge } from "../items/action.js";
import { CHARACTERISTIC_IDS } from "../characteristic.js";
import { uniqueIdentifier } from "../identifier.js";
import { EXCLUSIVE_ITEM_TYPES, exclusiveActivationUpdates } from "../exclusive-activation.js";
import { activationPath, activationState } from "../items/physical-item.js";

// Character-composition Item types: built on the shared BaseItemData
// (Changes, child links, activation) without Actions, and not themselves
// linkable as another Item's children/supplements. Their Actions come from
// linked child Items.
export const COMPOSITION_ITEM_TYPES = new Set(["template", "race", "soldierType"]);

// Item types whose system data carries the shared Actions structure —
// checked explicitly rather than duck-typed, since not every Item type
// has (or will have) one.
export const ACTIONS_ITEM_TYPES = new Set(["ability", "trait", "effect", "armor", "gear"]);

// Item types that can be linked as children/supplements in the Link tab.
export const ABSTRACT_ITEM_TYPES = new Set(["ability", "trait", "effect"]);

// All item types that carry system.identifier and receive automatic seeding
// on creation (superset of ABSTRACT_ITEM_TYPES).
const IDENTIFIER_ITEM_TYPES = new Set([...ABSTRACT_ITEM_TYPES, ...COMPOSITION_ITEM_TYPES, "skill", "education"]);

export function toCamelCase(str: string): string {
  const words = str.split(/[^a-zA-Z0-9]+/).filter(w => w.length > 0);
  if (words.length === 0) return "item";
  return words[0].toLowerCase() + words.slice(1).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join("");
}

export class Dos100Item extends Item {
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

  get grantedItems(): Dos100Item[] {
    if (!this.actor) return [];
    const childIds = this.getFlag(game.system.id, "childItemIds") as string[] | undefined;
    const supplementIds = this.getFlag(game.system.id, "supplementItemIds") as string[] | undefined;
    const ids = [...(childIds ?? []), ...(supplementIds ?? [])];
    return ids.flatMap(id => {
      const item = this.actor!.items.get(id);
      return item ? [item as Dos100Item] : [];
    });
  }

  get grantingItem(): Dos100Item | null {
    const id = this.getFlag(game.system.id, "grantedBy") as string | undefined;
    if (!id || !this.actor) return null;
    return (this.actor.items.get(id) as Dos100Item) ?? null;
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
    operation: { parent?: Actor | null },
    user: unknown,
  ): Promise<boolean | void> {
    if ((await super._preCreateOperation(documents, operation, user)) === false) return false;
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
      if (existing) {
        taken.add(existing);
        continue;
      }
      const slug = uniqueIdentifier(toCamelCase(document.name ?? ""), taken);
      taken.add(slug);
      document.updateSource({ "system.identifier": slug });
    }
  }

  protected override _onCreate(data: object, options: object, userId: string): void {
    super._onCreate(data, options, userId);
    if (game.user?.id !== userId || !this.actor) return;
    this._enforceExclusiveActivation();
    const grants = (this.system as { grants?: GrantData[] }).grants;
    if (!grants?.length) return;
    void this._createGrants(grants);
  }

  protected override _onUpdate(data: object, options: object, userId: string): void {
    super._onUpdate(data, options, userId);
    if (game.user?.id !== userId || !this.actor) return;
    // Children follow their parent's activation: `active` for an abstract
    // Item, `equipped` for a physical one.
    const path = activationPath(this.type);
    if (!foundry.utils.hasProperty(data, path)) return;
    this._enforceExclusiveActivation();
    const childIds = this.getFlag(game.system.id, "childItemIds") as string[] | undefined;
    if (!childIds?.length) return;
    const active = activationState(this.type, this.system as { active?: boolean; equipped?: boolean });
    // Children are always linkable types, which all carry `active`.
    const targets = childIds.flatMap(id => {
      const item = this.actor!.items.get(id);
      return item && ABSTRACT_ITEM_TYPES.has(item.type) ? [{ _id: item.id, "system.active": active }] : [];
    });
    if (targets.length) void this.actor.updateEmbeddedDocuments("Item", targets);
  }

  protected override _onDelete(options: object, userId: string): void {
    if (game.user?.id === userId && this.actor) {
      const childIds = this.getFlag(game.system.id, "childItemIds") as string[] | undefined;
      if (childIds?.length) void this.actor.deleteEmbeddedDocuments("Item", childIds);
    }
    super._onDelete(options, userId);
  }

  // When an exclusive-type Item (Race, Soldier Type) becomes active on an
  // Actor — however that happened: the Dashboard selector, the Item
  // sheet's own Active checkbox, an acquisition, a duplicate — every other
  // Item of the same type on that Actor is deactivated, so the most
  // recently activated one is the selection. Each deactivated Item's own
  // _onUpdate then propagates to its children as usual. A no-op when the
  // batch that activated this Item already deactivated the others.
  private _enforceExclusiveActivation(): void {
    if (!this.actor || !EXCLUSIVE_ITEM_TYPES.has(this.type)) return;
    if ((this.system as { active?: boolean }).active !== true) return;
    const candidates = Array.from(this.actor.items).map((item) => ({
      id: item.id,
      type: item.type,
      active: (item.system as { active?: boolean }).active === true,
    }));
    const updates = exclusiveActivationUpdates(candidates, this.type, this.id);
    if (updates.length) void this.actor.updateEmbeddedDocuments("Item", updates);
  }

  private async _createGrants(grants: GrantData[]): Promise<void> {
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
        // A child starts in its parent's activation state (active, or
        // equipped for a physical Item), as it would after any later toggle.
        system: g.kind === "child" ? { ...g.system, active: activationState(this.type, this.system as { active?: boolean; equipped?: boolean }) ?? true } : g.system,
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
      [`flags.${sysId}.supplementItemIds`]: supplementIds,
    });
  }

  /**
   * Triggers the named action on this Item, decrementing its uses if
   * limited. Checks both the shared Actions pool and the action's own pool;
   * emits a warning and returns early if either cannot cover the cost.
   */
  async useAction(actionId: string): Promise<void> {
    if (!ACTIONS_ITEM_TYPES.has(this.type)) return;
    const system = this.system as { actions: Actions };
    const action = system.actions.items[actionId];
    if (!action || action.activation.type === "passive") return;

    const itemCostValue = action.uses.itemCost?.value ?? 0;
    const actionCostValue = action.uses.actionCost?.value ?? 0;

    if (itemCostValue < 0 || actionCostValue < 0) {
      ui.notifications?.warn(
        game.i18n.format("DOS100.action.uses.invalidCost", {
          name: `${this.name}: ${action.name}`,
        }),
      );
      return;
    }

    const sharedPool = system.actions.uses;
    const actionPool = action.uses;
    const exhausted =
      (sharedPool.per !== "unlimited" && sharedPool.value < itemCostValue) ||
      (actionPool.per !== "unlimited" && actionPool.value < actionCostValue);

    if (exhausted) {
      ui.notifications?.warn(
        game.i18n.format("DOS100.action.uses.exhausted", {
          name: `${this.name}: ${action.name}`,
        }),
      );
      return;
    }

    const updates: Record<string, number> = {};

    if (sharedPool.per !== "unlimited") {
      updates["system.actions.uses.value"] = sharedPool.value - itemCostValue;
    }

    if (actionPool.per !== "unlimited") {
      updates[`system.actions.items.${actionId}.uses.value`] = actionPool.value - actionCostValue;
    }

    if (Object.keys(updates).length > 0) {
      await this.update(updates);
    }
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
    const system = this.system as { actions: Actions };

    const updates: Record<string, number> = {};

    const sharedPool = system.actions.uses;
    if (shouldRecharge(period, sharedPool.per) && sharedPool.value < sharedPool.max) {
      updates["system.actions.uses.value"] = sharedPool.max;
    }

    for (const [id, action] of Object.entries(system.actions.items)) {
      if (shouldRecharge(period, action.uses.per) && action.uses.value < action.uses.max) {
        updates[`system.actions.items.${id}.uses.value`] = action.uses.max;
      }
    }

    return Object.keys(updates).length > 0 ? updates : null;
  }
}
