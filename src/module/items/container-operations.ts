import { displayName } from "../display-name.js";
import { commitCollectionPlan } from "../inventory/commit.js";
import { planDeleteContainer, planTreeCopy, treeCopyMismatches, treeMembers, type TreeCopyOptions, type TreeSourceItem } from "../inventory/container-tree.js";
import { submitPlan } from "../inventory/executor.js";
import { INVENTORY_ERROR_LABELS, type InventoryPlan, type OperationRecord, type PlanResult } from "../inventory/plan.js";
import { CONTAINMENT_REFUSALS, containmentGraph, containmentRefusal, immediateContainer, immediateContents, isStored } from "./containment.js";
import {
  type ItemCollectionRef,
  canModifyCollection,
  collectionDocument,
  collectionDocuments,
  collectionItems,
  collectionRef,
  operationTarget,
  sameCollection,
} from "./item-collection.js";
import { PHYSICAL_ITEM_TYPES } from "./physical-item.js";

// The Container operations every surface shares (the Container sheet, the
// PC Inventory, the Items directory, compendiums): moving within one
// collection, taking an Item out one level, copying a whole tree to
// another collection or beside itself, and deleting a Container while
// keeping what it holds. Moves are single-document updates, validated by
// the Item itself; multi-document work goes through inventory plans, so
// it is checked, written as one batch, read back and compensated.

function warn(key: string, data: Record<string, string> = {}): void {
  ui.notifications?.warn(game.i18n.format(key, data));
}

function reportPlanError(result: PlanResult<unknown>): void {
  if (!result.ok) warn(INVENTORY_ERROR_LABELS[result.error.reason], { detail: result.error.detail ?? "" });
}

// Runs a plan on its collection: an Actor's through the inventory
// executor, the world's or a compendium's on this client (see
// commitCollectionPlan). Not recorded for Undo.
export function runCollectionPlan(ref: ItemCollectionRef, plan: InventoryPlan, label: string): Promise<PlanResult<OperationRecord>> {
  if (ref.kind === "actor") return submitPlan(ref.actor, plan, label, { record: false });
  return commitCollectionPlan(ref, plan, label);
}

function refusalMessage(item: Item, destinationId: string | null): string | null {
  const ref = collectionRef(item);
  const items = collectionItems(ref);
  const graph = containmentGraph(items);
  const refusal = containmentRefusal(graph, item.id, destinationId, items);
  if (!refusal) return null;
  const destination = destinationId ? (graph.items.get(destinationId)?.name ?? "") : "";
  return game.i18n.format(CONTAINMENT_REFUSALS[refusal], { name: displayName(item), destination });
}

// Moves an Item within its own collection into a Container (or, with
// null, to the root). The same document moves: its identity, quantity,
// uses, Breakpoints, Actions, Changes and grant relationships are kept. A
// Container moves with everything inside it. An equipped Item is
// unequipped as it goes in (see Dos100Item._preUpdateContainment).
export async function moveToContainer(item: Item, destinationId: string | null): Promise<boolean> {
  const current = (item.system as { containerId?: string | null }).containerId ?? null;
  if (current === destinationId) return false;
  const reason = refusalMessage(item, destinationId);
  if (reason) {
    ui.notifications?.warn(reason);
    return false;
  }
  await item.update({ "system.containerId": destinationId });
  return ((item.system as { containerId?: string | null }).containerId ?? null) === destinationId;
}

// Takes an Item out of its Container, one level outward: into that
// Container's own Container, or the collection's root.
export async function takeOutOneLevel(item: Item): Promise<boolean> {
  const graph = containmentGraph(collectionItems(collectionRef(item)));
  const from = immediateContainer(graph, item.id);
  if (from === null) return false;
  return moveToContainer(item, immediateContainer(graph, from));
}

// Whether copying the Item elsewhere must bring other documents with it:
// a Container holding anything, or a Weapon holding a Magazine.
export function hasTreeToCopy(item: Item): boolean {
  if (!PHYSICAL_ITEM_TYPES.has(item.type)) return false;
  return treeMembers(collectionItems(collectionRef(item)), item.id).length > 1;
}

async function treeSource(item: Item): Promise<TreeSourceItem[]> {
  const ref = collectionRef(item);
  const members = treeMembers(collectionItems(ref), item.id);
  const documents = await collectionDocuments(ref, members.length > 0 ? members : [item.id]);
  return documents.map((document) => ({ id: document.id, uuid: document.uuid, type: document.type, name: document.name, img: document.img, system: document.system, source: document.toObject() }));
}

type CopyRequest = Pick<TreeCopyOptions, "containerId" | "rename" | "duplicateSource" | "folder" | "existingRootId">;

async function executeTreeCopy(sourceItem: Item, destination: ItemCollectionRef, request: CopyRequest): Promise<string | null> {
  const name = displayName(sourceItem);
  if (!canModifyCollection(destination)) {
    warn(destination.kind === "pack" ? "DOS100.container.errors.locked" : INVENTORY_ERROR_LABELS.permission);
    return null;
  }
  const source = await treeSource(sourceItem);
  const planned = planTreeCopy(source, sourceItem.id, {
    ...request,
    newId: () => foundry.utils.randomID(),
    systemId: game.system.id,
    crossCollection: !sameCollection(collectionRef(sourceItem), destination),
    fromCompendium: collectionRef(sourceItem).kind === "pack",
  });
  if (!planned.ok) {
    reportPlanError(planned);
    return null;
  }
  const plan = planned.value;
  const result = await runCollectionPlan(destination, plan, name);
  if (!result.ok) {
    reportPlanError(result);
    return null;
  }
  // The batch landed; check it landed coherently. If it didn't, remove
  // what was created rather than leave a half-linked copy, and say so.
  const mismatches = treeCopyMismatches(plan, (id) => collectionDocument(destination, id)?.toObject());
  if (mismatches.length > 0) {
    const created = plan.creates.map((c) => c._id).filter((id) => collectionDocument(destination, id));
    try {
      if (created.length > 0) await Item.implementation.deleteDocuments(created, operationTarget(destination));
    } catch {
      // Reported below either way.
    }
    warn("DOS100.container.errors.copyFailed", { name, detail: mismatches.join("; ") });
    return null;
  }
  return request.existingRootId ?? plan.creates[0]?._id ?? null;
}

// Copies an Item, with everything stored in it at any depth and any
// installed Magazines, into another collection (or beside itself): new
// independent documents with fresh ids, remapped containment and Magazine
// links, and no instantiated grant relationships (an Actor acquiring them
// creates fresh children from their authored grants). The source is never
// changed. Resolves the copied root, or null when nothing was copied.
export async function copyTree(source: Item, destination: ItemCollectionRef, request: Omit<CopyRequest, "existingRootId">): Promise<Item | null> {
  const id = await executeTreeCopy(source, destination, request);
  return id ? (collectionDocument(destination, id) ?? null) : null;
}

// Duplicates an Item with its whole physical contents beside the original
// (in the same Container, or at the root), as an independent copy.
export function duplicateTree(item: Item): Promise<Item | null> {
  return copyTree(item, collectionRef(item), {
    containerId: (item.system as { containerId?: string | null }).containerId ?? null,
    rename: game.i18n.format("DOCUMENT.CopyOf", { name: item.name }),
    duplicateSource: item.uuid,
    ...(item.parent ? {} : { folder: (item as unknown as { folder?: { id: string } | null }).folder?.id ?? null }),
  });
}

// Whether dropping `dropped` into `destination` relocates an existing
// physical object rather than acquiring a new one from a definition.
// Collection membership alone doesn't decide it:
//   - An Actor's own Item is a possession: reorganizing it moves it.
//   - In the world or a compendium, an Item already stored in a Container
//     is an object somebody packed: it moves between Containers.
//   - A root-level world or compendium Item is a reusable definition:
//     every drop acquires a new, independent copy (its whole tree, for a
//     populated Container or a Weapon with its Magazine), and the
//     definition stays where it is.
//   - An Item from any other collection is always copied.
export function relocatesOnDrop(dropped: Item, destination: ItemCollectionRef): boolean {
  const source = collectionRef(dropped);
  if (!sameCollection(source, destination)) return false;
  if (source.kind === "actor") return true;
  return isStored(containmentGraph(collectionItems(source)), dropped.id);
}

// Places a physical Item dropped into a destination collection at
// `containerId`: moves it there when the drop relocates it (see
// relocatesOnDrop), otherwise copies it in as a new independent Item.
// Resolves the resulting document, or null when nothing changed.
export async function placeDroppedItem(dropped: Item, destination: ItemCollectionRef, containerId: string | null): Promise<Item | null> {
  if (!PHYSICAL_ITEM_TYPES.has(dropped.type)) return null;
  if (relocatesOnDrop(dropped, destination)) return (await moveToContainer(dropped, containerId)) ? dropped : null;
  return copyTree(dropped, destination, { containerId });
}

// Copies the contents of `source` (a Container elsewhere) into `created`,
// a Container Foundry has just made from it by its own Duplicate or
// Import, so a populated Container is never copied empty. Does nothing
// when the source holds nothing, or `created` already holds something.
export async function copySourceContents(created: Item, sourceUuid: string): Promise<void> {
  const source = await fromUuid<Item>(sourceUuid);
  if (!source || source.type !== "container" || source.uuid === created.uuid) return;
  const sourceGraph = containmentGraph(collectionItems(collectionRef(source)));
  if (immediateContents(sourceGraph, source.id).length === 0) return;
  const destination = collectionRef(created);
  if (immediateContents(containmentGraph(collectionItems(destination)), created.id).length > 0) return;
  await executeTreeCopy(source, destination, { containerId: (created.system as { containerId?: string | null }).containerId ?? null, existingRootId: created.id });
}

// Deletes a Container without deleting what it holds: its contents move
// out one level in the same operation. An Actor's goes through the
// inventory executor; elsewhere the Item's own deletion releases them
// (see Dos100Item._releaseContents).
export async function deleteContainer(item: Item): Promise<boolean> {
  const ref = collectionRef(item);
  if (ref.kind !== "actor") {
    await item.delete();
    return !collectionDocument(ref, item.id);
  }
  const source = Array.from(ref.actor.items).map((document) => ({ id: document.id, type: document.type, name: document.name, system: document.system, source: document.toObject() }));
  const planned = planDeleteContainer(source, item.id);
  if (!planned.ok) {
    reportPlanError(planned);
    return false;
  }
  const result = await runCollectionPlan(ref, planned.value, displayName(item));
  reportPlanError(result);
  return result.ok;
}
