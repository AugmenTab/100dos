import type { AmmunitionData } from "../items/ammunition.js";
import type { MagazineData } from "../items/magazine.js";
import type { WeaponData } from "../items/weapon.js";
import { debug } from "../logger.js";
import { type GearStacking, adjustedQuantity } from "../items/gear-stacking.js";
import { submitPlan, submitRelative } from "./executor.js";
import { INVENTORY_ERROR_LABELS, type InventoryPlan, type OperationRecord, type PlanResult, planErr } from "./plan.js";
import { type AmmunitionView, type InventoryView, type MagazineView, type WeaponView, planItemValues } from "./planners.js";

// Plain planner views of an Actor's ammunition, Magazines and Weapons.
export function inventoryView(actor: Actor): InventoryView {
  const items = Array.from(actor.items);
  const ammunition: AmmunitionView[] = items
    .filter((item) => item.type === "ammunition")
    .map((item) => ({ id: item.id, name: item.name, img: item.img, system: item.system as AmmunitionData, source: item.toObject() }));
  const magazines: MagazineView[] = items
    .filter((item) => item.type === "magazine")
    .map((item) => ({ id: item.id, name: item.name, system: item.system as MagazineData, source: item.toObject() }));
  const weapons: WeaponView[] = items
    .filter((item) => item.type === "weapon")
    .map((item) => ({ id: item.id, name: item.name, system: item.system as WeaponData, source: item.toObject() }));
  return { ammunition, magazines, weapons, newId: () => foundry.utils.randomID() };
}

export function localizeInventoryError(error: { reason: keyof typeof INVENTORY_ERROR_LABELS; detail?: string }): string {
  return game.i18n.format(INVENTORY_ERROR_LABELS[error.reason], { detail: error.detail ?? "" });
}

// Plans against the Actor's current inventory and, if a plan results
// (and the optional confirmation accepts it), commits it. Every surface —
// the Workbench, Item sheets, inventory rows — goes through here, so they
// share one implementation and one set of rules. Failures are reported to
// the user and returned.
export async function runInventoryOperation(
  actor: Actor,
  label: string,
  planner: (view: InventoryView) => PlanResult,
  confirm?: (plan: InventoryPlan) => Promise<boolean>,
  options: { record?: boolean } = {},
): Promise<PlanResult<OperationRecord>> {
  const planned = planner(inventoryView(actor));
  if (!planned.ok) {
    debug("Inventory operation refused while planning", { label, ...planned.error, target: { name: actor.name, uuid: actor.uuid } });
    ui.notifications?.warn(localizeInventoryError(planned.error));
    return planned;
  }
  if (confirm && !(await confirm(planned.value))) return { ok: false, error: { reason: "nothingToDo", detail: "cancelled" } };
  const result = await submitPlan(actor, planned.value, label, options);
  if (!result.ok) ui.notifications?.warn(localizeInventoryError(result.error));
  return result;
}

// One step up or down in an owned Item's quantity: Ammunition's, or a
// stack's. Each step counts, however quickly they come and whoever else is
// stepping it; an individual object has none. (A rolled use writes its own
// spend: see docs/architecture.md, "Gear", for when the two cross.) A stack
// reaching zero is unequipped by the Item itself (_preUpdateStacking).
export async function adjustItemQuantity(actor: Actor, itemId: string, delta: number, label: string): Promise<void> {
  if (!Number.isInteger(delta)) return;
  const result = await submitRelative(actor, label, () => {
    const item = actor.items.get(itemId);
    if (!item) return planErr("notFound", itemId);
    const system = item.system as { quantity?: number; stacking?: GearStacking };
    const next = system.stacking ? adjustedQuantity(system.stacking, delta) : typeof system.quantity === "number" ? Math.max(0, system.quantity + delta) : null;
    if (next === null) return planErr("nothingToDo");
    if (!system.stacking) return planItemValues("adjustQuantity", itemId, item.toObject(), { "system.quantity": next });
    return planItemValues("adjustQuantity", itemId, item.toObject(), { "system.stacking.quantity": next }, { path: `flags.${game.system.id}.spend`, execution: foundry.utils.randomID() });
  });
  if (!result.ok && result.error.reason !== "nothingToDo") ui.notifications?.warn(localizeInventoryError(result.error));
}
