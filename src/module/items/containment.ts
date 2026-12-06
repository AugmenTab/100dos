import type { Contribution } from "../contribution.js";
import { occupiedCarryingUnits } from "./carrying-units.js";
import { type ContainerCapacity, type ContainerWeightBehavior, DEFAULT_CONTAINER_CAPACITY, DEFAULT_WEIGHT_BEHAVIOR, feltReduction, isReductionBehavior } from "./container-properties.js";
import { PHYSICAL_ITEM_TYPES } from "./physical-item.js";
import { type AmmunitionStorage, contentsTotals } from "./storage.js";
import { type WeaponAmmunition, installedMagazineId } from "./weapon-ammunition.js";

// Containment is a relationship between sibling documents of one Foundry
// collection (an Actor's Items, the world's Items, one compendium). Each
// physical Item's `containerId` names its immediate Container among those
// siblings; that reference is the only record, so a Container's contents
// are found by looking at its siblings, never stored on it. Everything
// here is pure and works on plain views of one collection, so it can't
// depend on a sheet, on Foundry, or on the order Items prepare in.
//
// An installed Magazine is physically part of its Weapon: it is wherever
// its Weapon is, whatever its own stored `containerId` says (the Weapon's
// `magazineId` is the one authoritative link). A reference that can't be
// honoured (a missing or non-Container target, the Item itself, a loop)
// never hides an Item: it is shown at its collection's root, with a
// diagnostic.

export type ContainmentItem = {
  id: string;
  type: string;
  name: string;
  img?: string;
  system: unknown;
};

export type ParentDiagnostic = "missing" | "notContainer" | "self" | "cycle";

export const PARENT_DIAGNOSTICS: Record<ParentDiagnostic, string> = {
  missing: "DOS100.container.diagnostics.missing",
  notContainer: "DOS100.container.diagnostics.notContainer",
  self: "DOS100.container.diagnostics.self",
  cycle: "DOS100.container.diagnostics.cycle",
};

export type ContainmentGraph = {
  // Every physical Item of the collection, by id.
  readonly items: ReadonlyMap<string, ContainmentItem>;
  // The effective immediate Container of each physical Item; null at the root.
  readonly parent: ReadonlyMap<string, string | null>;
  // Installed or locked Magazines, and the Weapon holding each.
  readonly holder: ReadonlyMap<string, string>;
  // The effective immediate contents of each Container, by name.
  readonly children: ReadonlyMap<string, readonly string[]>;
  // Why an Item's own reference was set aside, when it was.
  readonly diagnostics: ReadonlyMap<string, ParentDiagnostic>;
};

function storedContainerId(item: ContainmentItem): string | null {
  const id = (item.system as { containerId?: unknown } | null)?.containerId;
  return typeof id === "string" && id !== "" ? id : null;
}

const byName = (items: ReadonlyMap<string, ContainmentItem>) => (a: string, b: string) =>
  (items.get(a)?.name ?? "").localeCompare(items.get(b)?.name ?? "") || a.localeCompare(b);

// Resolves one collection's containment. Non-physical Items are ignored:
// they are never contents and never Containers.
export function containmentGraph(collection: Iterable<ContainmentItem>): ContainmentGraph {
  const items = new Map<string, ContainmentItem>();
  for (const item of collection) if (PHYSICAL_ITEM_TYPES.has(item.type)) items.set(item.id, item);

  // Installed Magazines: the first Weapon naming an existing Magazine holds it.
  const holder = new Map<string, string>();
  for (const item of items.values()) {
    if (item.type !== "weapon") continue;
    const ammunition = (item.system as { ammunition?: WeaponAmmunition }).ammunition;
    const magazineId = ammunition ? installedMagazineId(ammunition) : null;
    if (magazineId && items.get(magazineId)?.type === "magazine" && !holder.has(magazineId)) holder.set(magazineId, item.id);
  }

  // Each stored reference, if it can be honoured on its own.
  const diagnostics = new Map<string, ParentDiagnostic>();
  const edge = new Map<string, string | null>();
  for (const item of items.values()) {
    if (holder.has(item.id)) continue;
    const target = storedContainerId(item);
    if (target === null) edge.set(item.id, null);
    else if (target === item.id) {
      diagnostics.set(item.id, "self");
      edge.set(item.id, null);
    } else if (!items.has(target)) {
      diagnostics.set(item.id, "missing");
      edge.set(item.id, null);
    } else if (items.get(target)!.type !== "container") {
      diagnostics.set(item.id, "notContainer");
      edge.set(item.id, null);
    } else edge.set(item.id, target);
  }

  // Loops: every Item on one is shown at the root. Items merely leading
  // into a loop keep their (valid) Container.
  const state = new Map<string, "visiting" | "done">();
  for (const start of edge.keys()) {
    const path: string[] = [];
    let current: string | null = start;
    while (current !== null && !state.has(current)) {
      state.set(current, "visiting");
      path.push(current);
      current = edge.get(current) ?? null;
    }
    if (current !== null && state.get(current) === "visiting") {
      for (const id of path.slice(path.indexOf(current))) {
        edge.set(id, null);
        diagnostics.set(id, "cycle");
      }
    }
    for (const id of path) state.set(id, "done");
  }

  const parent = new Map<string, string | null>(edge);
  for (const [magazineId, weaponId] of holder) parent.set(magazineId, edge.get(weaponId) ?? null);

  const children = new Map<string, string[]>();
  for (const item of items.values()) if (item.type === "container") children.set(item.id, []);
  for (const [id, container] of parent) if (container !== null) children.get(container)!.push(id);
  const order = byName(items);
  for (const list of children.values()) list.sort(order);

  return { items, parent, holder, children, diagnostics };
}

export function immediateContainer(graph: ContainmentGraph, id: string): string | null {
  return graph.parent.get(id) ?? null;
}

export function immediateContents(graph: ContainmentGraph, containerId: string): readonly string[] {
  return graph.children.get(containerId) ?? [];
}

// Every Item inside a Container, at any depth, depth-first in display order.
export function descendants(graph: ContainmentGraph, containerId: string): string[] {
  const result: string[] = [];
  const visit = (id: string): void => {
    for (const child of immediateContents(graph, id)) {
      result.push(child);
      visit(child);
    }
  };
  visit(containerId);
  return result;
}

// An Item's Containers, nearest first.
export function ancestors(graph: ContainmentGraph, id: string): string[] {
  const result: string[] = [];
  for (let current = immediateContainer(graph, id); current !== null; current = immediateContainer(graph, current)) result.push(current);
  return result;
}

// The physical Items at the collection's root, by name.
export function rootIds(graph: ContainmentGraph): string[] {
  return [...graph.parent].filter(([, container]) => container === null).map(([id]) => id).sort(byName(graph.items));
}

export type ContainmentTreeNode = { id: string; children: ContainmentTreeNode[] };

// The whole collection as a tree of its physical Items.
export function containmentTree(graph: ContainmentGraph): ContainmentTreeNode[] {
  const node = (id: string): ContainmentTreeNode => ({ id, children: immediateContents(graph, id).map(node) });
  return rootIds(graph).map(node);
}

export function isStored(graph: ContainmentGraph, id: string): boolean {
  return immediateContainer(graph, id) !== null;
}

// ── Validity of a move ──────────────────────────────────────────────────

export type ContainmentRefusal = "notFound" | "notPhysical" | "notContainer" | "self" | "descendant" | "installed";

export const CONTAINMENT_REFUSALS: Record<ContainmentRefusal, string> = {
  notFound: "DOS100.container.errors.notFound",
  notPhysical: "DOS100.container.errors.notPhysical",
  notContainer: "DOS100.container.errors.notContainer",
  self: "DOS100.container.errors.self",
  descendant: "DOS100.container.errors.descendant",
  installed: "DOS100.container.errors.installed",
};

// Why `itemId` can't be given `destinationId` (null: the collection's
// root) as its immediate Container, or null when it can. A destination
// outside this collection is simply not found here. An installed Magazine
// goes where its Weapon goes, so it can't be moved on its own.
export function containmentRefusal(
  graph: ContainmentGraph,
  itemId: string,
  destinationId: string | null,
  collection?: Iterable<ContainmentItem>,
): ContainmentRefusal | null {
  if (!graph.items.has(itemId)) {
    const exists = collection && [...collection].some((item) => item.id === itemId);
    return exists ? "notPhysical" : "notFound";
  }
  if (graph.holder.has(itemId)) return "installed";
  if (destinationId === null) return null;
  const destination = graph.items.get(destinationId);
  if (!destination) return "notFound";
  if (destination.type !== "container") return "notContainer";
  if (destinationId === itemId) return "self";
  if (ancestors(graph, destinationId).includes(itemId)) return "descendant";
  return null;
}

// The Containers an Item may be moved into, by name.
export function validDestinations(graph: ContainmentGraph, itemId: string): string[] {
  return [...graph.children.keys()].filter((id) => containmentRefusal(graph, itemId, id) === null).sort(byName(graph.items));
}

// Whether the Item contributes to its bearer's carrying burden: an Item in
// a Container follows its outermost Container's own `carried`, and an
// installed Magazine follows its Weapon. Its own stored `carried` is kept
// for when it is moved out.
export function effectiveCarried(graph: ContainmentGraph, id: string): boolean {
  const subject = graph.holder.get(id) ?? id;
  const chain = ancestors(graph, subject);
  const outermost = chain.length > 0 ? chain[chain.length - 1]! : subject;
  return (graph.items.get(outermost)?.system as { carried?: unknown } | undefined)?.carried === true;
}

// ── Physical resolution ─────────────────────────────────────────────────

export type PhysicalFigures = { actual: number; felt: number; price: number };

export type CapacityUse = {
  used: number;
  limit: number | null;
  // How far past the limit, or 0.
  excess: number;
  exceeded: boolean;
  // Fill for a bar, 0–1; null when there is no limit to fill.
  fraction: number | null;
};

export type ContainerResolution = {
  id: string;
  // The empty Container's own Weight and Price.
  intrinsic: PhysicalFigures;
  // Its immediate contents, each resolved from the inside out.
  contents: {
    actual: number;
    // Felt Weight before, and after, this Container's own reduction.
    feltBeforeReduction: number;
    felt: number;
    price: number;
    carryingUnits: number;
    count: number;
  };
  // Felt Weight this Container's behavior removes from its contents.
  reduction: number;
  // The Container with everything in it.
  inclusive: PhysicalFigures;
  // What reaches whatever holds it: inclusive, except that a Fixed
  // Container weighs only itself. Price always includes the contents.
  external: PhysicalFigures;
  // Advisory: contents Actual Weight (its own Weight excluded, Felt
  // reductions not counted), and immediate contents' Carrying Units (a
  // nested Container occupies only its own).
  capacity: { weight: CapacityUse; carryingUnits: CapacityUse };
  // Why `external` is what it is, for tooltips.
  breakdown: { actual: Contribution[]; felt: Contribution[]; price: Contribution[] };
  behavior: ContainerWeightBehavior;
};

export type BreakdownLabels = {
  intrinsic: string;
  intrinsicFelt: string;
  withContents: (name: string) => string;
  reduction: (behavior: ContainerWeightBehavior) => string;
  fixed: (contentsActual: number) => string;
};

export const PLAIN_LABELS: BreakdownLabels = {
  intrinsic: "Empty Container",
  intrinsicFelt: "Intrinsic Felt Weight",
  withContents: (name) => `${name} and contents`,
  reduction: (behavior) => (behavior.type === "percent" ? `Reduction (${behavior.value}%)` : "Reduction"),
  fixed: (actual) => `Fixed (${actual} inside)`,
};

export type ContainmentResolution = {
  graph: ContainmentGraph;
  containers: ReadonlyMap<string, ContainerResolution>;
  // What an Item contributes to whatever holds it.
  external(id: string): PhysicalFigures;
  // The Carrying Units an Item occupies where it is stored.
  occupied(id: string): number;
};

// Sums kept free of binary noise (0.1 + 0.2), so a full Container doesn't
// read as over capacity by 0.0000000000004.
function tidy(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

// An Item's own prepared Weight and Price totals. A Magazine carries its
// loaded ammunition, which is not an Item of its own.
function ownFigures(item: ContainmentItem): PhysicalFigures {
  const system = item.system as { weight?: { actual?: { total?: unknown }; felt?: { total?: unknown } }; price?: { total?: unknown }; storage?: AmmunitionStorage };
  const figures = { actual: num(system.weight?.actual?.total), felt: num(system.weight?.felt?.total), price: num(system.price?.total) };
  if (item.type === "magazine" && system.storage) {
    const loaded = contentsTotals(system.storage);
    figures.actual += loaded.weight;
    figures.felt += loaded.feltWeight;
    figures.price += loaded.price;
  }
  return figures;
}

export function capacityUse(used: number, limit: number | null): CapacityUse {
  const amount = tidy(used);
  if (limit === null) return { used: amount, limit: null, excess: 0, exceeded: false, fraction: null };
  const excess = tidy(Math.max(0, amount - limit));
  const fraction = limit > 0 ? Math.min(1, amount / limit) : amount > 0 ? 1 : 0;
  return { used: amount, limit, excess, exceeded: excess > 0, fraction };
}

// Resolves every Container of the collection from the innermost outward.
// Every physical object counts exactly once: an installed Magazine (with
// its ammunition) counts by itself, beside its Weapon, never through the
// Weapon's informational assembled figures.
export function resolveContainment(graph: ContainmentGraph, labels: BreakdownLabels = PLAIN_LABELS): ContainmentResolution {
  const containers = new Map<string, ContainerResolution>();

  const occupied = (id: string): number => {
    if (graph.holder.has(id)) return 0;
    const item = graph.items.get(id);
    return item ? occupiedCarryingUnits(item.type, item.system as Parameters<typeof occupiedCarryingUnits>[1]) : 0;
  };

  const resolve = (id: string): ContainerResolution => {
    const cached = containers.get(id);
    if (cached) return cached;
    const item = graph.items.get(id)!;
    const system = item.system as { weightBehavior?: ContainerWeightBehavior; capacity?: ContainerCapacity; equipped?: unknown };
    const behavior = system.weightBehavior ?? DEFAULT_WEIGHT_BEHAVIOR;
    const capacity = system.capacity ?? DEFAULT_CONTAINER_CAPACITY;
    const intrinsic = ownFigures(item);
    const actual: Contribution[] = [{ label: labels.intrinsic, value: intrinsic.actual }];
    const felt: Contribution[] = [{ label: labels.intrinsicFelt, value: intrinsic.felt }];
    const price: Contribution[] = [{ label: labels.intrinsic, value: intrinsic.price }];
    const contents = { actual: 0, feltBeforeReduction: 0, felt: 0, price: 0, carryingUnits: 0, count: 0 };
    for (const childId of immediateContents(graph, id)) {
      const child = graph.items.get(childId)!;
      const figures = external(childId);
      const label = child.type === "container" ? labels.withContents(child.name) : child.name;
      contents.actual += figures.actual;
      contents.feltBeforeReduction += figures.felt;
      contents.price += figures.price;
      contents.carryingUnits += occupied(childId);
      contents.count += 1;
      actual.push({ label, value: tidy(figures.actual) });
      felt.push({ label, value: tidy(figures.felt) });
      price.push({ label, value: tidy(figures.price) });
    }
    // Stored, a Container isn't worn: an equipped-only reduction lapses.
    const equipped = system.equipped === true && immediateContainer(graph, id) === null;
    const reduction = tidy(feltReduction(behavior, contents.feltBeforeReduction, equipped));
    contents.actual = tidy(contents.actual);
    contents.feltBeforeReduction = tidy(contents.feltBeforeReduction);
    contents.felt = tidy(contents.feltBeforeReduction - reduction);
    contents.price = tidy(contents.price);
    contents.carryingUnits = tidy(contents.carryingUnits);
    if (reduction > 0 && isReductionBehavior(behavior)) felt.push({ label: labels.reduction(behavior), value: -reduction });
    const inclusive = {
      actual: tidy(intrinsic.actual + contents.actual),
      felt: tidy(intrinsic.felt + contents.felt),
      price: tidy(intrinsic.price + contents.price),
    };
    const fixed = behavior.type === "fixed";
    const resolution: ContainerResolution = {
      id,
      intrinsic,
      contents,
      reduction,
      inclusive,
      external: fixed ? { actual: intrinsic.actual, felt: intrinsic.felt, price: inclusive.price } : inclusive,
      capacity: { weight: capacityUse(contents.actual, capacity.weight), carryingUnits: capacityUse(contents.carryingUnits, capacity.carryingUnits) },
      breakdown: fixed
        ? {
            actual: [actual[0]!, { label: labels.fixed(contents.actual), value: 0 }],
            felt: [felt[0]!, { label: labels.fixed(contents.actual), value: 0 }],
            price,
          }
        : { actual, felt, price },
      behavior,
    };
    containers.set(id, resolution);
    return resolution;
  };

  const external = (id: string): PhysicalFigures => {
    const item = graph.items.get(id);
    if (!item) return { actual: 0, felt: 0, price: 0 };
    return item.type === "container" ? resolve(id).external : ownFigures(item);
  };

  for (const id of graph.children.keys()) resolve(id);
  return { graph, containers, external, occupied };
}

// The accounting contract for the Actor derivation (not applied yet):
// resolve every physical object once, and sum only the collection's
// root-level objects, each with its resolved contents. A contained Item
// already counts through its outermost Container, and an installed
// Magazine counts beside its Weapon; nothing inside a Container is added
// again, and no assembled figure is ever summed. `carriedOnly` keeps the
// roots that are carried, so an uncarried Container's contents burden no
// one.
export function rootTotals(resolution: ContainmentResolution, options: { carriedOnly?: boolean } = {}): PhysicalFigures {
  const totals = { actual: 0, felt: 0, price: 0 };
  for (const id of rootIds(resolution.graph)) {
    if (options.carriedOnly && !effectiveCarried(resolution.graph, id)) continue;
    const figures = resolution.external(id);
    totals.actual += figures.actual;
    totals.felt += figures.felt;
    totals.price += figures.price;
  }
  return { actual: tidy(totals.actual), felt: tidy(totals.felt), price: tidy(totals.price) };
}
