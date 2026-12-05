import { type ContainmentItem, containmentGraph, descendants, immediateContainer } from "../items/containment.js";
import { independentItemCopy } from "../items/grant-relationships.js";
import { type WeaponAmmunition, installedMagazineId } from "../items/weapon-ammunition.js";
import { EMPTY_SUMMARY, type InventoryPlan, type PlanResult, type PlannedCreate, planErr, planOk } from "./plan.js";

// Pure planning for operations on Container trees: copying a whole
// populated Container (or any physical Item with what is stored in or
// installed in it) into a collection, and deleting a Container while
// keeping what it held. The results are ordinary inventory plans, so they
// run through the same execution, read-back and compensation as every
// other inventory operation.

// A physical Item of the source collection, with its full stored data.
export type TreeSourceItem = ContainmentItem & { source: Record<string, unknown>; uuid?: string };

export type TreeCopyOptions = {
  // Where the copied root goes in the destination: inside this Container
  // of the destination collection, or at its root.
  containerId: string | null;
  newId: () => string;
  systemId: string;
  // A new name for the copied root ("Backpack (Copy)").
  rename?: string;
  // Recorded on the copied root, as Foundry's Duplicate does.
  duplicateSource?: string;
  // The destination directory folder, for world and compendium copies.
  folder?: string | null;
  // Whether the copy leaves its source collection. Directory-only state
  // (folder, sort, ownership, document stats) doesn't follow it across;
  // only its compendium provenance does.
  crossCollection: boolean;
  // Whether the source collection is a compendium: each copy then records
  // its source entry's uuid as its compendiumSource, as Foundry's import does.
  fromCompendium?: boolean;
  // When the root already exists in the destination (Foundry created it,
  // and its contents follow), its id there: the plan creates only what is
  // inside it.
  existingRootId?: string;
};

// The physical graph a copy of `rootId` includes: the root, everything
// stored in it at any depth, and every Magazine installed in a Weapon among
// them, each exactly once.
export function treeMembers(items: readonly ContainmentItem[], rootId: string): string[] {
  const graph = containmentGraph(items);
  if (!graph.items.has(rootId)) return [];
  const members = [rootId, ...descendants(graph, rootId)];
  const included = new Set(members);
  for (const id of [...members]) {
    for (const [magazineId, weaponId] of graph.holder) {
      if (weaponId === id && !included.has(magazineId)) {
        included.add(magazineId);
        members.push(magazineId);
      }
    }
  }
  return members;
}

// Creation data for an independent copy of a Container tree. Every copied
// Item gets a fresh id allocated here, its containment remapped to the
// copied Containers, and each copied Weapon's Magazine link remapped to
// its copied Magazine (with the Magazine's stored ammunition): nothing
// keeps a reference into the source collection. Instantiated grant
// relationships are dropped (authored grants are kept, so an Actor
// acquiring the copy creates fresh children); see independentItemCopy.
// An internal Weapon whose Magazine wasn't copied keeps a null link, so it
// instantiates one on an Actor as usual. Stored Items are unequipped.
// The plan expects every new id to be absent, so retrying it can never
// create the contents twice.
export function planTreeCopy(items: readonly TreeSourceItem[], rootId: string, options: TreeCopyOptions): PlanResult {
  const byId = new Map(items.map((item) => [item.id, item]));
  const root = byId.get(rootId);
  if (!root) return planErr("notFound", rootId);
  const graph = containmentGraph(items);
  if (!graph.items.has(rootId)) return planErr("wrongType", root.name);
  const members = treeMembers(items, rootId);
  const ids = new Map<string, string>();
  for (const id of members) ids.set(id, id === rootId && options.existingRootId ? options.existingRootId : options.newId());

  const creates: PlannedCreate[] = [];
  for (const id of members) {
    if (id === rootId && options.existingRootId) continue;
    const item = byId.get(id)!;
    const data = independentItemCopy(item.source, options.systemId);
    const _id = ids.get(id)!;
    data["_id"] = _id;
    if (options.crossCollection) {
      const previous = (data["_stats"] as { compendiumSource?: string | null } | undefined)?.compendiumSource ?? null;
      const compendiumSource = options.fromCompendium && item.uuid ? item.uuid : previous;
      delete data["sort"];
      delete data["ownership"];
      delete data["_stats"];
      if (compendiumSource) data["_stats"] = { compendiumSource };
    }
    if (options.folder !== undefined) data["folder"] = options.folder;
    else if (options.crossCollection) delete data["folder"];
    const system = { ...((data["system"] as Record<string, unknown> | undefined) ?? {}) };
    data["system"] = system;
    const parent = immediateContainer(graph, id);
    const installed = graph.holder.has(id);
    system["containerId"] = id === rootId ? options.containerId : installed ? null : parent === null ? null : (ids.get(parent) ?? null);
    if (system["containerId"] !== null) system["equipped"] = false;
    if (item.type === "weapon" && system["ammunition"]) {
      const ammunition = system["ammunition"] as WeaponAmmunition;
      const magazineId = installedMagazineId(ammunition);
      if (ammunition.type !== "none") system["ammunition"] = { ...ammunition, magazineId: magazineId ? (ids.get(magazineId) ?? null) : null };
    }
    if (id === rootId) {
      if (options.rename) data["name"] = options.rename;
      if (options.duplicateSource) data["_stats"] = { ...((data["_stats"] as Record<string, unknown> | undefined) ?? {}), duplicateSource: options.duplicateSource };
    }
    creates.push({ _id, data });
  }
  if (creates.length === 0) return planErr("nothingToDo");
  return planOk({
    kind: "copyTree",
    creates,
    updates: [],
    deletes: [],
    expectations: creates.map(({ _id }) => ({ _id, absent: true })),
    summary: EMPTY_SUMMARY,
  });
}

// Whether what landed matches what a copy planned: every copied Item
// exists, in the Container (and with the Magazine) planned for it. Lists
// what doesn't, so a copy that landed incoherently is reported, never
// taken for success.
export function treeCopyMismatches(plan: InventoryPlan, lookup: (id: string) => Record<string, unknown> | undefined): string[] {
  const failures: string[] = [];
  for (const { _id, data } of plan.creates) {
    const landed = lookup(_id);
    if (!landed) {
      failures.push(`${_id} wasn't created`);
      continue;
    }
    const planned = data["system"] as { containerId?: unknown; ammunition?: WeaponAmmunition };
    const actual = landed["system"] as { containerId?: unknown; ammunition?: WeaponAmmunition } | undefined;
    if ((actual?.containerId ?? null) !== (planned.containerId ?? null)) failures.push(`${_id} isn't in its planned Container`);
    if (planned.ammunition && planned.ammunition.type !== "none" && actual?.ammunition && installedMagazineId(actual.ammunition) !== installedMagazineId(planned.ammunition)) {
      failures.push(`${_id} isn't linked to its copied Magazine`);
    }
  }
  return failures;
}

// Deleting a Container without deleting what it holds: its immediate
// contents move out one level (into its own Container, or the root) and
// it is deleted, in one operation. Nested Containers keep their contents.
// An installed Magazine's stale reference is cleared rather than moved.
export function planDeleteContainer(items: readonly TreeSourceItem[], containerId: string): PlanResult {
  const graph = containmentGraph(items);
  const target = items.find((item) => item.id === containerId);
  if (!target) return planErr("notFound", containerId);
  if (target.type !== "container") return planErr("wrongType", target.name);
  const outer = immediateContainer(graph, containerId);
  const stored = items.filter((item) => item.id !== containerId && (item.system as { containerId?: unknown }).containerId === containerId);
  const updates = stored.map((item) => ({ _id: item.id, set: { "system.containerId": graph.holder.has(item.id) ? null : outer } }));
  return planOk({
    kind: "deleteContainer",
    creates: [],
    updates,
    deletes: [{ _id: containerId, data: target.source }],
    // An Item moved in after planning would be left naming a deleted
    // Container; it isn't lost (it shows at the root), but the stored
    // contents must be exactly the ones planned.
    expectations: [{ _id: containerId }, ...stored.map((item) => ({ _id: item.id, values: { "system.containerId": containerId } }))],
    summary: EMPTY_SUMMARY,
  });
}

// One level outward: from an Item's Container into that Container's own
// Container, or the root. Null when the Item isn't stored.
export function oneLevelOut(items: readonly ContainmentItem[], itemId: string): { from: string; to: string | null } | null {
  const graph = containmentGraph(items);
  const from = immediateContainer(graph, itemId);
  if (from === null) return null;
  return { from, to: immediateContainer(graph, from) };
}
