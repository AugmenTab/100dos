import type { Contribution } from "../../contribution.js";
import {
  CONTAINER_WEIGHT_BEHAVIORS,
  type ContainerWeightBehavior,
  type ContainerWeightBehaviorType,
  REDUCTION_CONDITIONS,
  isReductionBehavior,
} from "../../items/container-properties.js";
import {
  type BreakdownLabels,
  type CapacityUse,
  type ContainmentGraph,
  type ContainmentItem,
  PARENT_DIAGNOSTICS,
  containmentGraph,
  immediateContainer,
  immediateContents,
  resolveContainment,
} from "../../items/containment.js";

// What the Container sheet shows beyond its own fields: the Weight
// Behavior control, the immediate contents with their resolved figures,
// advisory capacity use, and the inclusive totals with their breakdowns.
// Pure, resolved from the Container's whole collection, so the browser
// tier renders the sheet from the same context the sheet uses.

export type ContainerBehaviorOption = { type: ContainerWeightBehaviorType; labelKey: string; hintKey: string; active: boolean };

export type ContainerReductionContext = {
  type: "flat" | "percent";
  value: number;
  labelKey: string;
  max: number | null;
  when: { value: "equipped" | "always"; labelKey: string; icon: string; always: boolean };
};

export type ContainerContentsRow = {
  id: string;
  name: string;
  img: string;
  typeKey: string;
  isContainer: boolean;
  // The Carrying Units it occupies here (0 for an installed Magazine).
  carryingUnits: number;
  // The Weight and Price it brings to this Container, with its own contents.
  actual: number;
  felt: number;
  price: number;
  // An installed Magazine is shown under its Weapon's Container: its Weapon.
  installedIn: string | null;
};

export type CapacityBar = CapacityUse & { percent: number; hasLimit: boolean };

export type ContainerContext = {
  behavior: { options: ContainerBehaviorOption[]; hintKey: string; reduction: ContainerReductionContext | null };
  // `takeOut`: its rows take an Item out one level; otherwise they delete
  // it (see takesOutContents).
  contents: { rows: ContainerContentsRow[]; empty: boolean; carryingUnits: number; actual: number; takeOut: boolean };
  // `limited`: either capacity has a limit, so there are bars to show.
  capacity: { weight: CapacityBar; carryingUnits: CapacityBar; limited: boolean };
  totals: {
    actual: { value: number; contributions: Contribution[] };
    felt: { value: number; contributions: Contribution[] };
    price: { value: number; contributions: Contribution[] };
  };
  // Why this Container's own reference was ignored, if it was.
  diagnosticKey: string | null;
};

function bar(use: CapacityUse): CapacityBar {
  return { ...use, percent: Math.round((use.fraction ?? 0) * 100), hasLimit: use.limit !== null };
}

function reductionContext(behavior: ContainerWeightBehavior): ContainerReductionContext | null {
  if (!isReductionBehavior(behavior)) return null;
  const condition = REDUCTION_CONDITIONS[behavior.when];
  return {
    type: behavior.type,
    value: behavior.value,
    labelKey: behavior.type === "percent" ? "DOS100.container.behavior.reductionPercent" : "DOS100.container.behavior.reductionFlat",
    max: behavior.type === "percent" ? 100 : null,
    when: { value: behavior.when, labelKey: condition.labelKey, icon: condition.icon, always: behavior.when === "always" },
  };
}

// What removing a stored Item from this Container does. In a nested
// Container, or any Container an Actor owns, it is taken out one level:
// into the outer Container, or into the Actor's Inventory. In a top-level
// world or compendium Container, taking it out would only leave a copy of
// a definition beside that definition in the directory (whatever is put in
// one is acquired as a copy), so the stored copy is deleted instead.
export function takesOutContents(graph: ContainmentGraph, containerId: string, owned: boolean): boolean {
  return owned || immediateContainer(graph, containerId) !== null;
}

export function containerContext(containerId: string, collection: readonly ContainmentItem[], labels: BreakdownLabels, options: { owned: boolean }): ContainerContext {
  const graph = containmentGraph(collection);
  const resolution = resolveContainment(graph, labels);
  const resolved = resolution.containers.get(containerId);
  const self = graph.items.get(containerId);
  const behavior = resolved?.behavior ?? ((self?.system as { weightBehavior?: ContainerWeightBehavior } | undefined)?.weightBehavior ?? { type: "normal" });
  const rows: ContainerContentsRow[] = immediateContents(graph, containerId).map((id) => {
    const item = graph.items.get(id)!;
    const figures = resolution.external(id);
    const holderId = graph.holder.get(id);
    return {
      id,
      name: item.name,
      img: item.img ?? "",
      typeKey: `TYPES.Item.${item.type}`,
      isContainer: item.type === "container",
      carryingUnits: resolution.occupied(id),
      actual: figures.actual,
      felt: figures.felt,
      price: figures.price,
      installedIn: holderId ? (graph.items.get(holderId)?.name ?? null) : null,
    };
  });
  const diagnostic = graph.diagnostics.get(containerId);
  const empty: CapacityUse = { used: 0, limit: null, excess: 0, exceeded: false, fraction: null };
  const weight = bar(resolved?.capacity.weight ?? empty);
  const carryingUnits = bar(resolved?.capacity.carryingUnits ?? empty);
  return {
    behavior: {
      options: (Object.keys(CONTAINER_WEIGHT_BEHAVIORS) as ContainerWeightBehaviorType[]).map((type) => ({ type, ...CONTAINER_WEIGHT_BEHAVIORS[type], active: behavior.type === type })),
      hintKey: CONTAINER_WEIGHT_BEHAVIORS[behavior.type].hintKey,
      reduction: reductionContext(behavior),
    },
    contents: { rows, empty: rows.length === 0, carryingUnits: resolved?.contents.carryingUnits ?? 0, actual: resolved?.contents.actual ?? 0, takeOut: takesOutContents(graph, containerId, options.owned) },
    capacity: { weight, carryingUnits, limited: weight.hasLimit || carryingUnits.hasLimit },
    totals: {
      actual: { value: resolved?.external.actual ?? 0, contributions: resolved?.breakdown.actual ?? [] },
      felt: { value: resolved?.external.felt ?? 0, contributions: resolved?.breakdown.felt ?? [] },
      price: { value: resolved?.external.price ?? 0, contributions: resolved?.breakdown.price ?? [] },
    },
    diagnosticKey: diagnostic ? PARENT_DIAGNOSTICS[diagnostic] : null,
  };
}

// Breakdown labels in the reader's language.
export function localizedBreakdownLabels(localize: (key: string, data?: Record<string, string>) => string, number: (value: number) => string): BreakdownLabels {
  return {
    intrinsic: localize("DOS100.container.breakdown.intrinsic"),
    intrinsicFelt: localize("DOS100.container.breakdown.intrinsicFelt"),
    withContents: (name) => localize("DOS100.container.breakdown.withContents", { name }),
    reduction: (behavior) =>
      !isReductionBehavior(behavior)
        ? "" :
      localize("DOS100.container.breakdown.reduction", {
        label: [
          behavior.type === "percent" ? `${number(behavior.value)}%` : `${number(behavior.value)} kgs`,
          localize(behavior.when === "always" ? "DOS100.container.breakdown.reductionAlways" : "DOS100.container.breakdown.reductionEquipped"),
        ].join(", "),
      }),
    fixed: (value) => localize("DOS100.container.breakdown.fixed", { value: number(value) }),
  };
}
