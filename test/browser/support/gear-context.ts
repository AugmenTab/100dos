// Context for items/shell/item-shell.hbs rendering a Gear Item: the shared
// shell (see ability-context.ts) with the four primary tabs, the physical
// sidebar, and the Details context computed by the very same gearContext()
// and physicalSidebarContext() the sheet uses.
import { type QuantityActionsPoolUses, sharedUsagePeriods } from "../../../src/module/items/action.js";
import { type GearData } from "../../../src/module/items/gear.js";
import { gearContext } from "../../../src/module/sheets/items/gear-context.js";
import { physicalSidebarContext } from "../../../src/module/sheets/items/physical-sidebar-context.js";
import { buildAbilityContext } from "./ability-context.js";

export type GearTab = "description" | "details" | "changes" | "links";

const TABS: { id: GearTab; label: string }[] = [
  { id: "description", label: "DOS100.item.tabs.description" },
  { id: "details", label: "DOS100.item.tabs.details" },
  { id: "changes", label: "DOS100.item.tabs.changes" },
  { id: "links", label: "DOS100.item.tabs.links" },
];

const value = (base: number, quantity = 1) => ({ base, each: base, total: base * quantity, contributions: [] });

// The schema's defaults (see items/gear.ts), with the authored overrides.
// Derived totals follow the effective quantity, as prepareDerivedData does.
export function gearSystem(overrides: Partial<GearData> = {}, unit = { weight: 0, price: 0 }): GearData {
  const stacking = overrides.stacking ?? { type: "individual" };
  const quantity = stacking.type === "stack" ? stacking.quantity : 1;
  return {
    description: "",
    tags: [],
    identifier: "",
    changes: { computed: [], conditional: [] },
    grants: [],
    actions: { pinned: false, items: {}, uses: { per: "unlimited", value: 0, max: 0, formula: "" }, notes: { effectNotes: [], footnotes: [] } },
    carried: true,
    equipped: false,
    weight: { actual: value(unit.weight, quantity), felt: value(unit.weight, quantity) },
    price: value(unit.price, quantity),
    nickname: "",
    breakpoints: { value: 200, max: 200 },
    ...overrides,
    stacking,
  } as GearData;
}

export const singleUses = (): QuantityActionsPoolUses => ({ per: "single" });

export function buildGearContext(system: GearData, activeTab: GearTab = "details") {
  const shell = buildAbilityContext({ name: "[Browser] Gear" }, activeTab);
  const primary = Object.fromEntries(
    TABS.map((tab) => [tab.id, { ...tab, active: tab.id === activeTab, cssClass: tab.id === activeTab ? "active" : "" }]),
  );
  const physical = physicalSidebarContext(system, "gear");
  return {
    ...shell,
    item: { ...shell.item, type: "gear", img: "icons/svg/item-bag.svg", system },
    tabs: { ...shell.tabs, primary },
    itemTypeLabel: "Gear",
    showCombatTab: false,
    hasActive: false,
    hasActions: true,
    isPhysical: true,
    nameClass: physical.exhausted ? "depleted" : "",
    ...physical,
    stored: false,
    equipUnavailable: physical.exhausted,
    usagePeriods: sharedUsagePeriods(system.stacking.type === "stack"),
    singleUseAvailable: physical.quantity?.value ?? 0,
    typeDetailsPartial: "systems/100dos/templates/items/gear-details-fields.hbs",
    typeTabsPartial: null,
    gear: gearContext(system),
  };
}
