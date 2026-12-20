// Context shape mirrors ActionSheet._prepareContext() closely enough to
// render items/action/action-shell.hbs faithfully. Tab computation is
// ApplicationV2 machinery out of scope for this tier — its result shape
// is reproduced directly instead, with the editor's own rule: the Damage
// tab only with a payload, labelled Healing for Healing. The 19.4 rows
// come from the production builder (action-editor-context.ts).
import type { ActionSpecialRules, ActionType } from "../../../src/module/items/action.js";
import type { AuthoredAction } from "../../../src/module/items/action-authoring.js";
import { authoringContext } from "../../../src/module/sheets/items/action-editor-context.js";
import { formatLang } from "./render.js";

export type ActionFixture = Partial<AuthoredAction> & {
  img?: string;
  name?: string;
  specialRules?: ActionSpecialRules;
};

export type ActionTab = "description" | "usage" | "action" | "damage" | "targeting" | "effects";

const TAB_DEFS = [
  { id: "description", label: "DOS100.item.actionSheet.tabs.description" },
  { id: "usage", label: "DOS100.item.actionSheet.tabs.usage" },
  { id: "action", label: "DOS100.item.actionSheet.tabs.action" },
  { id: "damage", label: "DOS100.item.actionSheet.tabs.damage" },
  { id: "targeting", label: "DOS100.item.actionSheet.tabs.targeting" },
  { id: "effects", label: "DOS100.item.actionSheet.tabs.effects" },
] as const;

const VIEW_DEFS = [
  { id: "text", label: "DOS100.item.actionSheet.tabs.description" },
  { id: "effectNotes", label: "DOS100.item.effectNotes.label" },
  { id: "footnotes", label: "DOS100.item.footnotes.label" },
] as const;

export const editorText = { localize: (key: string) => formatLang(key), format: (key: string, data: Record<string, string>) => formatLang(key, data) };

export function buildActionContext(action: ActionFixture = {}, activeTab: ActionTab = "description") {
  const authored: AuthoredAction & { specialRules?: ActionSpecialRules } = { ...action, type: (action.type ?? "other") as ActionType };
  const authoring = authoringContext(authored, editorText);
  const tabs = (defs: readonly { id: string; label: string }[], active: string) => {
    const out: Record<string, { id: string; label: string; active: boolean; cssClass: string }> = {};
    for (const def of defs) out[def.id] = { ...def, active: def.id === active, cssClass: def.id === active ? "active" : "" };
    return out;
  };
  const primary = tabs(TAB_DEFS, activeTab);
  if (!authoring.payload) delete primary["damage"];
  else if (authoring.healing) primary["damage"]!.label = "DOS100.item.actionSheet.tabs.healing";

  return {
    action: {
      img: action.img ?? "icons/svg/item-bag.svg",
      name: action.name ?? "[Browser] Action",
      type: authored.type,
    },
    sheetId: "browser-tier-action-sheet",
    tabs: { primary, views: tabs(VIEW_DEFS, "text") },
    authoring,
    damageData: { dice: { count: "2", die: "d10" }, base: "10", pierce: "4", types: ["universal"], specialDamageBonus: "" },
    outcomes: { ordinary: 100, rows: [] },
  };
}
