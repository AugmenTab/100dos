import { type ActorCollection, type CollectableItem, childParent, suppressor } from "../../derivation/collect.js";
import { type GearStacking, isExhausted } from "../../items/gear-stacking.js";

// One Dashboard Quick Use control. Every pinned Item stays listed whatever
// its state; `unavailable` dims it, and the tooltip says why.
//   - An Effect's control toggles its own `active`, so it is always
//     clickable; it reads unavailable while the Effect isn't effectively
//     active. Switched off and suppressed (on, but held off by an inactive
//     granting Item) look and read apart, and the tooltip, which is then
//     also the control's name, says what a click does.
//   - Any other Item's control uses an Action; it reads unavailable while
//     the preparation says its Actions can't be used (inactive, a child of
//     an inactive parent, or an exhausted stack). Clicking one anyway is
//     refused by Dos100Item.useAction, which spends nothing.
export type QuickUseRow = {
  id: string;
  name: string;
  img: string;
  unavailable: boolean;
  suppressed: boolean;
  tooltip: string;
  // The control's accessible name.
  label: string;
};

const Q = "DOS100.pc.dashboard.quickUse";

// A table row's Use Actions control: an Item's one usable Action, or null for
// several to choose from (action-chooser.ts). A passive Action is never
// used, so it neither counts nor hides the one that is. Null with nothing
// to use.
export type RowUse = { actionId: string | null };

export type UsableActions = Record<string, { name?: string; activation?: { type?: string } }>;

export const usableActionIds = (actions: UsableActions): string[] => Object.keys(actions).filter((id) => actions[id]!.activation?.type !== "passive");

export function rowUse(actions: UsableActions): RowUse | null {
  const ids = usableActionIds(actions);
  if (ids.length === 0) return null;
  return { actionId: ids.length === 1 ? ids[0]! : null };
}

// A Weapon by its Nickname, as on the Combat tab; what a Weapon grants
// (at any depth) by that Weapon, then its own name.
function hoverName(item: CollectableItem, itemsById: ActorCollection["itemsById"]): string {
  const weaponName = (weapon: CollectableItem) => (weapon.system as { nickname?: string }).nickname || weapon.name;
  if (item.type === "weapon") return weaponName(item);
  const seen = new Set<string>();
  for (let at = childParent(item, itemsById); at && !seen.has(at.id); at = childParent(at, itemsById)) {
    if (at.type === "weapon") return `${weaponName(at)} · ${item.name}`;
    seen.add(at.id);
  }
  return item.name;
}

export function quickUseRows(
  collection: Pick<ActorCollection, "itemsById" | "pinned" | "contributing" | "usable">,
  format: (key: string, data: Record<string, string>) => string,
): QuickUseRow[] {
  return collection.pinned.map((item) => {
    const system = item.system as { active?: unknown; stacking?: GearStacking };
    const name = hoverName(item, collection.itemsById);
    const row = { id: item.id, name: item.name, img: item.img, suppressed: false };
    if (item.type === "effect") {
      if (collection.contributing.has(item.id)) return { ...row, unavailable: false, tooltip: name, label: item.name };
      const parent = suppressor(item, collection)?.name;
      const enabled = system.active === true;
      const key = parent === undefined ? `${Q}.disabled` : `${Q}.${enabled ? "suppressed" : "disabledUnder"}`;
      const tooltip = format(key, { name, ...(parent === undefined ? {} : { parent }) });
      return { ...row, unavailable: true, suppressed: enabled, tooltip, label: tooltip };
    }
    let reason: string | null = null;
    if (!collection.usable.has(item.id)) {
      reason = system.stacking && isExhausted(system.stacking) ? "DOS100.gear.errors.useExhausted" : "DOS100.action.uses.unavailable";
    }
    return { ...row, unavailable: reason !== null, tooltip: reason ? format(reason, { name }) : name, label: item.name };
  });
}
