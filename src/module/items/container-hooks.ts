import { TREE_COPY } from "./operation-options.js";
import { copySourceContents } from "./container-operations.js";
import { collectionRef, sameCollection } from "./item-collection.js";
import { PHYSICAL_ITEM_TYPES } from "./physical-item.js";

// Hooks that keep Container trees whole and their views current.
//
// Foundry's own Duplicate and Import Entry copy one document. When that
// document is a populated Container, its creating client copies the
// contents in after it (see copySourceContents). Copies this system plans
// as a whole tree say so (TREE_COPY), and are skipped.
//
// A Container's sheet shows figures from its whole collection, so a change
// to any physical Item of that collection re-renders the open Container
// sheets there.

function onCreated(item: Item, options: Record<string, unknown>, userId: string): void {
  if (userId !== game.user?.id || item.type !== "container" || options[TREE_COPY] === true) return;
  const source = item._stats.duplicateSource ?? item._stats.compendiumSource ?? null;
  if (source) void copySourceContents(item, source);
}

function refreshContainerSheets(item: Item): void {
  if (!PHYSICAL_ITEM_TYPES.has(item.type)) return;
  const ref = collectionRef(item);
  for (const app of foundry.applications.instances.values()) {
    const document = (app as unknown as { document?: Item }).document;
    if (!document || document.type !== "container" || !app.rendered) continue;
    if (document === item || sameCollection(collectionRef(document), ref)) void app.render();
  }
}

export function registerContainerHooks(): void {
  Hooks.on("createItem", (item, options, userId) => {
    onCreated(item as Item, options as Record<string, unknown>, userId as string);
    refreshContainerSheets(item as Item);
  });
  Hooks.on("updateItem", (item) => refreshContainerSheets(item as Item));
  Hooks.on("deleteItem", (item) => refreshContainerSheets(item as Item));
}
