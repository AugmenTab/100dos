import { copyTree, hasTreeToCopy } from "./container-operations.js";
import { containmentGraph, isStored } from "./containment.js";
import { type ItemCollectionRef, collectionItems } from "./item-collection.js";

// The world Items directory and Item compendiums, made aware of Containers:
//   - Items stored in a Container aren't listed at the directory's top
//     level; they are reached through their Container's sheet. Only the
//     rendered tree is filtered: the collection, its folders and search
//     data are untouched, and an Item whose reference is invalid shows.
//     It re-renders whenever an Item's containment changes.
//   - Dropping a populated Container (or a Weapon with its Magazine) in
//     copies the whole tree into this collection (see copyTree), rather
//     than Foundry's single-document import.

type DirectoryTreeNode = foundry.applications.sidebar.DirectoryTreeNode;
type DirectoryClass = typeof foundry.applications.sidebar.DocumentDirectory;

function filteredTree(node: DirectoryTreeNode, hidden: ReadonlySet<string>): DirectoryTreeNode {
  return {
    ...node,
    entries: node.entries.filter((entry) => !hidden.has(entry._id ?? entry.id ?? "")),
    children: node.children.map((child) => filteredTree(child, hidden)),
  };
}

function storedIds(ref: ItemCollectionRef): Set<string> {
  const graph = containmentGraph(collectionItems(ref));
  return new Set([...graph.items.keys()].filter((id) => isStored(graph, id)));
}

function directoryRef(app: foundry.applications.sidebar.DocumentDirectory): ItemCollectionRef | null {
  const collection = app.collection as { documentName?: string; collection?: string; metadata?: unknown } | null;
  if (!collection || collection.documentName !== "Item") return null;
  if (collection === game.items) return { kind: "world" };
  return typeof collection.collection === "string" && game.packs.get(collection.collection) ? { kind: "pack", pack: collection.collection } : null;
}

function containerAware<T extends DirectoryClass>(Base: T): T {
  const baseKeys = (Base.DEFAULT_OPTIONS as { renderUpdateKeys?: string[] }).renderUpdateKeys ?? [];
  return class extends Base {
    // Core re-renders a directory on an update only when one of these keys
    // changed (name, img, ownership, sort, folder). Storing an Item or
    // taking it out changes only its containment, which decides whether it
    // is listed here, so it must re-render too: otherwise an Item taken
    // out of a Container stays missing, and one put in stays listed, until
    // something else redraws the directory.
    static override DEFAULT_OPTIONS = { renderUpdateKeys: [...baseKeys, "system.containerId"] };

    override async _prepareDirectoryContext(context: Record<string, unknown>, options: Record<string, unknown>): Promise<void> {
      await super._prepareDirectoryContext(context, options);
      const ref = directoryRef(this);
      const tree = context["tree"] as DirectoryTreeNode | undefined;
      if (!ref || !tree) return;
      const hidden = storedIds(ref);
      if (hidden.size > 0) context["tree"] = filteredTree(tree, hidden);
    }

    override async _createDroppedEntry(entry: Item, updates: Record<string, unknown> = {}): Promise<Item> {
      const ref = directoryRef(this);
      if (!ref || !hasTreeToCopy(entry)) return super._createDroppedEntry(entry, updates);
      const copy = await copyTree(entry, ref, { containerId: null, folder: (updates["folder"] as string | null | undefined) ?? null });
      // Core sorts what this returns; a copy that didn't happen was already reported.
      if (!copy) throw new Error(`${entry.name} wasn't copied`);
      return copy;
    }
  };
}

// The Container-aware world Items directory; set during init, before the
// sidebar is built.
export function registerContainerDirectory(): void {
  CONFIG.ui["items"] = containerAware(foundry.applications.sidebar.tabs.ItemDirectory);
}

// The Container-aware window for every Item compendium; set once the
// compendiums exist (setup). Foundry builds a compendium created later in
// the session with core's window straight away, then redraws the
// Compendium directory; that redraw adopts it, replacing the unrendered
// core window, so it is Container-aware without a reload. Such a pack is
// also indexed only by core's fields, so the Items created in it would have
// no containment in its index (core indexes a new document by the fields
// already loaded); adopting it loads the configured ones.
export function registerContainerCompendiums(): void {
  const Compendium = containerAware(foundry.applications.sidebar.apps.Compendium);
  const adopt = (): void => {
    for (const pack of game.packs) {
      if (pack.documentName !== "Item" || pack.applicationClass === Compendium) continue;
      pack.applicationClass = Compendium;
      pack.apps = pack.apps.map((app) => (app instanceof Compendium || app.rendered ? app : new Compendium({ collection: pack })));
      if (!pack.indexed) void pack.getIndex();
    }
  };
  adopt();
  Hooks.on("renderCompendiumDirectory", adopt);
}
