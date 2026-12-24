import type { ActorCollection } from "../../derivation/collect.js";
import { type GearStacking, isExhausted } from "../../items/gear-stacking.js";

// One Dashboard Quick Use control. Every pinned Item stays listed whatever
// its state; `unavailable` dims it, and the tooltip says why.
//   - An Effect's control toggles its own `active`, so it is always
//     clickable; it reads unavailable while the Effect isn't effectively
//     active (switched off, or held off by an inactive granting Item).
//   - Any other Item's control uses an Action; it reads unavailable while
//     the preparation says its Actions can't be used (inactive, a child of
//     an inactive parent, or an exhausted stack). Clicking one anyway is
//     refused by Dos100Item.useAction, which spends nothing.
export type QuickUseRow = {
  id: string;
  name: string;
  img: string;
  unavailable: boolean;
  tooltip: string;
};

// A table row's Use Actions control: an Item's one usable Action, or why
// it can't be used from there. A passive Action is never used, so it
// neither counts nor hides the one that is. With several, the control says
// where to choose (the Combat tab, or Quick Use's chooser) rather than
// guessing one. Null with nothing to use.
export type RowUse = { actionId: string | null; reason: string | null };

export type UsableActions = Record<string, { activation?: { type?: string } }>;

// One Action of the Quick Use chooser (action-choice-dialog.ts).
export type ActionChoice = { id: string; name: string; typeKey: string };

export const actionChoices = (actions: Record<string, { name: string; type: string; activation?: { type?: string } }>): ActionChoice[] =>
  usableActionIds(actions).map((id) => ({ id, name: actions[id]!.name, typeKey: `DOS100.action.type.${actions[id]!.type}` }));

export const usableActionIds = (actions: UsableActions): string[] => Object.keys(actions).filter((id) => actions[id]!.activation?.type !== "passive");

export function rowUse(actions: UsableActions): RowUse | null {
  const ids = usableActionIds(actions);
  if (ids.length === 0) return null;
  return ids.length === 1 ? { actionId: ids[0]!, reason: null } : { actionId: null, reason: "DOS100.item.table.useSeveral" };
}

export function quickUseRows(
  collection: Pick<ActorCollection, "pinned" | "contributing" | "usable">,
  format: (key: string, data: Record<string, string>) => string,
): QuickUseRow[] {
  return collection.pinned.map((item) => {
    const system = item.system as { active?: unknown; stacking?: GearStacking };
    const name = item.name;
    let reason: string | null = null;
    if (item.type === "effect") {
      if (!collection.contributing.has(item.id)) {
        reason = system.active === true ? "DOS100.action.uses.unavailable" : "DOS100.pc.dashboard.quickUse.inactiveEffect";
      }
    } else if (!collection.usable.has(item.id)) {
      reason = item.type === "gear" && system.stacking && isExhausted(system.stacking) ? "DOS100.gear.errors.useExhausted" : "DOS100.action.uses.unavailable";
    }
    return { id: item.id, name, img: item.img, unavailable: reason !== null, tooltip: reason ? format(reason, { name }) : name };
  });
}
