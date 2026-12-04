// Context for items/shell/item-shell.hbs rendering an Armor Item: the
// shared shell (see ability-context.ts) with Armor's five tabs, the
// physical sidebar, and the Details and Protection context computed by the
// very same armorContext() and physicalSidebarContext() the sheet uses.
import { type ArmorData } from "../../../src/module/items/armor.js";
import { armorContext } from "../../../src/module/sheets/items/armor-context.js";
import { physicalSidebarContext } from "../../../src/module/sheets/items/physical-sidebar-context.js";
import { buildAbilityContext } from "./ability-context.js";

export type ArmorTab = "description" | "details" | "protection" | "changes" | "links";

const TABS: { id: ArmorTab; label: string }[] = [
  { id: "description", label: "DOS100.item.tabs.description" },
  { id: "details", label: "DOS100.item.tabs.details" },
  { id: "protection", label: "DOS100.item.tabs.protection" },
  { id: "changes", label: "DOS100.item.tabs.changes" },
  { id: "links", label: "DOS100.item.tabs.links" },
];

const value = (base: number) => ({ base, each: base, total: base, contributions: [] });

// The schema's defaults (see items/armor.ts), with the authored overrides.
export function armorSystem(overrides: Partial<ArmorData> = {}): ArmorData {
  return {
    description: "",
    tags: [],
    identifier: "",
    changes: { computed: [], conditional: [] },
    grants: [],
    actions: { pinned: false, items: {}, uses: { per: "unlimited", value: 0, max: 0, formula: "" }, notes: { effectNotes: [], footnotes: [] } },
    carried: true,
    equipped: false,
    weight: { actual: value(0), felt: value(0) },
    price: value(0),
    nickname: "",
    powerType: "standard",
    weightClass: null,
    protection: {},
    weaponHardpoints: 0,
    don: { value: 0, unit: "halfAction" },
    doff: { value: 0, unit: "halfAction" },
    ...overrides,
  } as ArmorData;
}

export function buildArmorContext(system: ArmorData, activeTab: ArmorTab = "details", legacyQuantity: number | null = null) {
  const shell = buildAbilityContext({ name: "[Browser] Armor" }, activeTab === "protection" ? "description" : activeTab);
  const primary = Object.fromEntries(
    TABS.map((tab) => [tab.id, { ...tab, active: tab.id === activeTab, cssClass: tab.id === activeTab ? "active" : "" }]),
  );
  return {
    ...shell,
    item: { ...shell.item, type: "armor", img: "icons/svg/item-bag.svg", system },
    tabs: { ...shell.tabs, primary },
    itemTypeLabel: "Armor",
    showCombatTab: false,
    hasActive: false,
    hasActions: true,
    isPhysical: true,
    nameClass: "",
    ...physicalSidebarContext(system, "armor"),
    typeDetailsPartial: "systems/100dos/templates/items/armor-details-fields.hbs",
    typeTabsPartial: "systems/100dos/templates/items/armor-protection-tab.hbs",
    armor: armorContext(system, legacyQuantity),
  };
}
