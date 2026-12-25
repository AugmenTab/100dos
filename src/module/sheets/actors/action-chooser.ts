import { displayName } from "../../display-name.js";
import { type UsableActions, usableActionIds } from "./quick-use-context.js";

// The Action a control that names only an Item uses: its one usable Action
// at once, or the one chosen when it has several. Null when it has none, or
// the choice is dismissed.
export async function chooseAction(item: Item): Promise<string | null> {
  const actions = (item.system as { actions?: { items: UsableActions } }).actions?.items ?? {};
  const ids = usableActionIds(actions);
  if (ids.length <= 1) return ids[0] ?? null;
  const chosen = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.format("DOS100.item.table.useActions", { name: displayName(item) }) },
    content: `<p>${foundry.utils.escapeHTML(game.i18n.localize("DOS100.item.table.chooseAction"))}</p>`,
    buttons: ids.map((id) => ({ action: id, label: foundry.utils.escapeHTML(actions[id]!.name ?? "") })),
    rejectClose: false,
  });
  return chosen !== null && ids.includes(chosen) ? chosen : null;
}
