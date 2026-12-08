import { type ContainmentGraph, type ContainmentItem, type ContainmentResolution, containmentGraph, immediateContainer, immediateContents, isStored, resolveContainment, rootIds } from "../../items/containment.js";
import type { WeaponAmmunition } from "../../items/weapon-ammunition.js";

// The Inventory's Containers section: every root Container, and, under
// each one the reader has expanded, what it immediately holds (nested
// Containers expand in turn). One flat list of rows, each with its depth,
// so the table stays a table. Pure, so the browser tier renders the
// section from the same context the sheet uses.

export type ContainerInventoryRow = {
  id: string;
  name: string;
  img: string;
  typeKey: string;
  system: unknown;
  depth: number;
  isContainer: boolean;
  // A Container with something in it can be expanded.
  hasContents: boolean;
  expanded: boolean;
  // Inside a Container: carried and equipped follow it.
  stored: boolean;
  // The Container a drop on this row stores into: the row itself if it is
  // a Container, otherwise the Container holding it.
  dropContainerId: string;
  // What it brings to whatever holds it, with its own contents.
  actual: number;
  felt: number;
  carryingUnits: number;
  // An advisory capacity of this Container is exceeded.
  overCapacity: boolean;
  // A locked internal Magazine goes only with its Weapon.
  locked: boolean;
  installedIn: string | null;
};

// An Actor's sheet passes the resolution its preparation already built
// (actor.derivation), so nothing is resolved twice.
export function containerInventoryRows(
  items: readonly ContainmentItem[],
  expanded: ReadonlySet<string>,
  resolution: ContainmentResolution = resolveContainment(containmentGraph(items)),
): ContainerInventoryRow[] {
  const graph = resolution.graph;
  const rows: ContainerInventoryRow[] = [];
  const visit = (id: string, depth: number): void => {
    const item = graph.items.get(id);
    if (!item) return;
    const isContainer = item.type === "container";
    const contents = isContainer ? immediateContents(graph, id) : [];
    const open = isContainer && expanded.has(id) && contents.length > 0;
    const figures = resolution.external(id);
    const capacity = resolution.containers.get(id)?.capacity;
    const holderId = graph.holder.get(id);
    const holder = holderId ? graph.items.get(holderId) : undefined;
    rows.push({
      id,
      name: item.name,
      img: item.img ?? "",
      typeKey: `TYPES.Item.${item.type}`,
      system: item.system,
      depth,
      isContainer,
      hasContents: contents.length > 0,
      expanded: open,
      stored: isStored(graph, id),
      dropContainerId: isContainer ? id : (immediateContainer(graph, id) ?? ""),
      actual: figures.actual,
      felt: figures.felt,
      carryingUnits: resolution.occupied(id),
      overCapacity: !!capacity && (capacity.weight.exceeded || capacity.carryingUnits.exceeded),
      locked: !!holder && (holder.system as { ammunition?: WeaponAmmunition }).ammunition?.type === "internal",
      installedIn: holder?.name ?? null,
    });
    if (open) for (const child of contents) visit(child, depth + 1);
  };
  for (const id of rootIds(graph)) if (graph.items.get(id)?.type === "container") visit(id, 0);
  return rows;
}

// The Items shown at the Inventory's top level, in their type tables:
// everything not stored in a Container (and every non-physical Item,
// which the type tables ignore).
export function rootInventoryItems<T extends ContainmentItem>(items: readonly T[], graph: ContainmentGraph = containmentGraph(items)): T[] {
  return items.filter((item) => !graph.items.has(item.id) || !isStored(graph, item.id));
}
