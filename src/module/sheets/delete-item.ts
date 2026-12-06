import { displayName } from "../display-name.js";
import { runInventoryOperation } from "../inventory/actor-inventory.js";
import { planUnloadAndDelete } from "../inventory/planners.js";
import { confirmContainerDeletion, containedCount } from "../items/container-operations.js";
import { storedContentsAtRisk } from "./actors/weapon-inventory-context.js";

// The row Delete control, wherever a table lists Items: the PC Inventory
// and a Container's Contents. An Item goes at once, as in any Inventory
// table, except where deleting it would take more with it, which is said
// first:
//   - A Container holding anything goes with all of it (its own deletion
//     does that; see Dos100Item._preDeleteOperation).
//   - On an Actor, a Weapon or Magazine holding ammunition offers Unload &
//     Delete, which returns the contents to loose stacks, or Delete, which
//     discards them.
export async function deleteItem(item: Item): Promise<void> {
  if (item.type === "container") {
    if (containedCount(item) === 0 || (await confirmContainerDeletion(item))) await item.delete();
    return;
  }
  const actor = item.actor;
  const risk = actor ? storedContentsAtRisk(item, Array.from(actor.items)) : null;
  if (!actor || !risk) {
    await item.delete();
    return;
  }
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.format("DOS100.inventory.deleteLoaded.title", { name: displayName(item) }) },
    content: `<p>${foundry.utils.escapeHTML(game.i18n.format("DOS100.inventory.deleteLoaded.content", { name: displayName(item), count: String(risk.count) }))}</p>`,
    buttons: [
      { action: "unload", label: game.i18n.localize("DOS100.inventory.deleteLoaded.unload"), default: true },
      { action: "delete", label: game.i18n.localize("DOS100.inventory.deleteLoaded.delete") },
      { action: "cancel", label: game.i18n.localize("DOS100.dialog.cancel") },
    ],
    rejectClose: false,
  });
  if (choice === "unload") {
    // One operation: the contents come back and the Item goes, or
    // neither happens. Like any deletion it isn't offered for Undo: the
    // deleted Item's Workbench closes with it, and recreating a Weapon
    // re-runs its Magazine lifecycle, so the reversal couldn't be
    // promised.
    await runInventoryOperation(
      actor,
      `${game.i18n.localize("DOS100.inventory.deleteLoaded.unload")}: ${displayName(item)}`,
      (view) => planUnloadAndDelete(view, item.id),
      undefined,
      { record: false },
    );
  } else if (choice === "delete") {
    await item.delete();
  }
}
