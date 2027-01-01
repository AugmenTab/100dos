import { type ActionData, type Actions, type QuantityActionsPoolUses, isSingleUsePool, resolvedChargeCost } from "./action.js";
import type { FormulaScope } from "../derivation/formula.js";
import { type GearStacking, isExhausted } from "./gear-stacking.js";

export type ActionUseRefusal = "invalidCost" | "exhausted" | "depleted" | "unavailable" | "separateFirst" | "unsupported";

export type ActionUsePlan =
  | { type: "ignored" }
  | { type: "refused"; reason: ActionUseRefusal }
  | { type: "use"; updates: Record<string, number> };

// Each refusal's warning; every one takes the "Item: Action" name.
export const ACTION_USE_REFUSALS: Record<ActionUseRefusal, string> = {
  invalidCost: "DOS100.action.uses.invalidCost",
  exhausted: "DOS100.action.uses.exhausted",
  depleted: "DOS100.gear.errors.useExhausted",
  unavailable: "DOS100.action.uses.unavailable",
  separateFirst: "DOS100.gear.errors.separateFirst",
  unsupported: "DOS100.gear.errors.singleWithoutStack",
};

// What using one Action spends, decided before anything is written: every
// applicable cost is checked against its resource first, and the result is
// one update, so a use spends everything it needs or nothing at all.
//
// The shared Item cost is drawn from the shared pool — or, when that pool
// is Single, from the stack's quantity, with no other counter to keep. The
// Action's own cost is drawn from its own pool. Costs are nonnegative
// integers; zero is a free use. `stacking` is the owning Item's identity,
// or null for an Item that has none (anything but Gear and Weapons).
//
// A stack's members are equivalent. Spending a charge (shared or the
// Action's own) on one member of a multi-object stack would change the
// state of every member, so it is refused until that object is
// represented on its own. Consuming quantity only removes members, and is
// always allowed. An exhausted stack represents no objects, so none of its
// Actions can be used.
//
// `available` is the owning Actor's prepared availability for the Item
// (derivation `collection.usable`): false for an inactive Item, or a child
// whose granting parent isn't active. An unavailable Action is refused
// before anything is spent. An Item outside any prepared Actor passes true.
// `scope` is that Actor's, for the costs' formulas. An unlimited pool has
// no cost to pay, so one left on it (its field is hidden) isn't read.
export function planActionUse(
  actions: Actions<QuantityActionsPoolUses>,
  actionId: string,
  stacking: GearStacking | null,
  available = true,
  scope?: FormulaScope,
): ActionUsePlan {
  const action: ActionData | undefined = actions.items[actionId];
  if (!action || action.activation.type === "passive") return { type: "ignored" };

  const itemCost = actions.uses.per === "unlimited" ? 0 : resolvedChargeCost(action.uses.itemCost, scope);
  const actionCost = action.uses.per === "unlimited" ? 0 : resolvedChargeCost(action.uses.actionCost, scope);
  if (itemCost === null || actionCost === null) return { type: "refused", reason: "invalidCost" };
  if (stacking !== null && isExhausted(stacking)) return { type: "refused", reason: "depleted" };
  if (!available) return { type: "refused", reason: "unavailable" };

  const shared = actions.uses;
  const own = action.uses;
  const updates: Record<string, number> = {};
  let spendsCharges = false;

  if (isSingleUsePool(shared)) {
    if (stacking?.type !== "stack") return { type: "refused", reason: "unsupported" };
    if (stacking.quantity < itemCost) return { type: "refused", reason: "exhausted" };
    if (itemCost > 0) updates["system.stacking.quantity"] = stacking.quantity - itemCost;
  } else if (shared.per !== "unlimited") {
    if (shared.value < itemCost) return { type: "refused", reason: "exhausted" };
    if (itemCost > 0) {
      updates["system.actions.uses.value"] = shared.value - itemCost;
      spendsCharges = true;
    }
  }

  if (own.per !== "unlimited") {
    if (own.value < actionCost) return { type: "refused", reason: "exhausted" };
    if (actionCost > 0) {
      updates[`system.actions.items.${actionId}.uses.value`] = own.value - actionCost;
      spendsCharges = true;
    }
  }

  if (spendsCharges && stacking?.type === "stack" && stacking.quantity > 1) return { type: "refused", reason: "separateFirst" };
  return { type: "use", updates };
}
