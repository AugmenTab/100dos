// Context for items/shell/item-shell.hbs rendering a Container: the shared
// shell (see ability-context.ts) with the five primary tabs, the physical
// sidebar, and the Details and Contents context computed by the very same
// containerContext() and physicalSidebarContext() the sheet uses, resolved
// from a whole collection of Items.
import { sharedUsagePeriods } from "../../../src/module/items/action.js";
import type { ContainerData } from "../../../src/module/items/container.js";
import type { ContainmentItem } from "../../../src/module/items/containment.js";
import { containerContext, localizedBreakdownLabels } from "../../../src/module/sheets/items/container-context.js";
import { physicalSidebarContext } from "../../../src/module/sheets/items/physical-sidebar-context.js";
import { buildAbilityContext } from "./ability-context.js";

export type ContainerTab = "description" | "details" | "contents" | "changes" | "links";

const TABS: { id: ContainerTab; label: string }[] = [
  { id: "description", label: "DOS100.item.tabs.description" },
  { id: "details", label: "DOS100.item.tabs.details" },
  { id: "contents", label: "DOS100.container.contents.label" },
  { id: "changes", label: "DOS100.item.tabs.changes" },
  { id: "links", label: "DOS100.item.tabs.links" },
];

const value = (base: number, quantity = 1) => ({ base, each: base, total: base * quantity, contributions: [] });

// The schema's defaults (see items/container.ts), with authored overrides.
export function containerSystem(overrides: Partial<ContainerData> = {}, unit = { weight: 0, price: 0 }): ContainerData {
  return {
    description: "",
    tags: [],
    identifier: "",
    changes: { computed: [], conditional: [] },
    grants: [],
    actions: { pinned: false, items: {}, uses: { per: "unlimited", value: 0, max: 0, formula: "" }, notes: { effectNotes: [], footnotes: [] } },
    carried: true,
    equipped: false,
    containerId: null,
    carryingUnits: 0,
    weight: { actual: value(unit.weight), felt: value(unit.weight) },
    price: value(unit.price),
    breakpoints: { value: 200, max: 200 },
    capacity: { weight: null, carryingUnits: null },
    weightBehavior: { type: "normal" },
    ...overrides,
  } as ContainerData;
}

// A prepared physical Item of the same collection.
export function stored(id: string, type: string, options: { in?: string | null; weight?: number; price?: number; units?: number; quantity?: number; system?: Record<string, unknown> } = {}): ContainmentItem {
  const quantity = options.quantity ?? 1;
  const weight = (options.weight ?? 0) * quantity;
  return {
    id,
    type,
    name: id,
    system: {
      containerId: options.in ?? null,
      carried: true,
      equipped: false,
      carryingUnits: options.units ?? 0,
      weight: { actual: { total: weight }, felt: { total: weight } },
      price: { total: (options.price ?? 0) * quantity },
      ...(type === "gear" ? { stacking: quantity === 1 && options.quantity === undefined ? { type: "individual" } : { type: "stack", quantity } } : {}),
      ...options.system,
    },
  };
}

const format = (key: string, data?: Record<string, string>) => {
  // Resolved by the harness's localize stand-in at render time is not
  // available here, so breakdown labels carry their keys.
  return data ? `${key}:${Object.values(data).join(",")}` : key;
};

// `owned`: an Actor's Container (the default), or a world or compendium one.
export function buildContainerContext(system: ContainerData, collection: ContainmentItem[] = [], activeTab: ContainerTab = "details", id = "self", owned = true) {
  // The shell's own primary tabs are replaced below.
  const shell = buildAbilityContext({ name: "[Browser] Container" }, activeTab === "contents" ? "details" : activeTab);
  const primary = Object.fromEntries(TABS.map((tab) => [tab.id, { ...tab, active: tab.id === activeTab, cssClass: tab.id === activeTab ? "active" : "" }]));
  const physical = physicalSidebarContext(system, "container");
  const self: ContainmentItem = { id, type: "container", name: "[Browser] Container", system };
  return {
    ...shell,
    item: { ...shell.item, id, type: "container", img: "icons/svg/chest.svg", system },
    tabs: { ...shell.tabs, primary },
    itemTypeLabel: "Container",
    showCombatTab: false,
    hasActive: false,
    hasActions: true,
    isPhysical: true,
    editable: true,
    nameClass: "",
    ...physical,
    stored: system.containerId !== null,
    equipUnavailable: system.containerId !== null,
    usagePeriods: sharedUsagePeriods(false),
    singleUseAvailable: 0,
    typeDetailsPartial: "systems/100dos/templates/items/container-details-fields.hbs",
    typeTabsPartial: "systems/100dos/templates/items/container-contents-tab.hbs",
    container: containerContext(id, [self, ...collection], localizedBreakdownLabels(format, String), { owned }),
  };
}
