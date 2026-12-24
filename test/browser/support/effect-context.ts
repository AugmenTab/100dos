// Context shape mirrors AbstractItemSheet._prepareContext() for the effect
// type — same structure as ability-context.ts but with showCombatTab: false,
// active defaulting to false (Effect's schema default), and a grantSource
// field that may be null or { name, typeLabel }.
import { type EffectData } from "../../../src/module/items/effect.js";
import { DURATION_EVENTS, DURATION_KINDS, DURATION_UNITS, EFFECT_EXPIRATIONS, formulaUnused } from "../../../src/module/items/effect-duration.js";
import { type LinkedItemFixture } from "./ability-context.js";
import { type DeepPartial } from "./deep-partial.js";

// Sheet context only (resolved from the granting Item), not stored data.
export type GrantSourceFixture = { name: string; typeLabel: string };

export type EffectItemFixture = {
  img?: string;
  name?: string;
  system?: DeepPartial<EffectData>;
  grantSource?: GrantSourceFixture | null;
  childItems?: LinkedItemFixture[];
  supplementItems?: LinkedItemFixture[];
  // Sheet context: whether an Actor owns the Effect, and its location select.
  owned?: boolean;
  medicalLocation?: { value: string; choices: { value: string; label: string }[]; unavailable: boolean; owned: boolean };
};

export function buildEffectContext(
  item: EffectItemFixture,
  activeTab: "description" | "details" | "changes" | "links" = "description",
  activeLinksTab: "children" | "supplements" = "children",
) {
  const primaryTabDefs = [
    { id: "description", label: "DOS100.item.tabs.description" },
    { id: "details", label: "DOS100.item.tabs.details" },
    { id: "changes", label: "DOS100.item.tabs.changes" },
    { id: "links", label: "DOS100.item.tabs.links" },
  ] as const;
  const primaryTabs: Record<string, { id: string; label: string; active: boolean; cssClass: string }> = {};
  for (const def of primaryTabDefs) {
    const active = def.id === activeTab;
    primaryTabs[def.id] = { ...def, active, cssClass: active ? "active" : "" };
  }

  const linksTabDefs = [
    { id: "children", label: "DOS100.item.links.children.label" },
    { id: "supplements", label: "DOS100.item.links.supplements.label" },
  ] as const;
  const linksTabs: Record<string, { id: string; label: string; active: boolean; cssClass: string }> = {};
  for (const def of linksTabDefs) {
    const active = def.id === activeLinksTab;
    linksTabs[def.id] = { ...def, active, cssClass: active ? "active" : "" };
  }

  return {
    item: {
      img: item.img ?? "systems/100dos/assets/icons/effect.svg",
      name: item.name ?? "[Browser] Effect",
      type: "effect",
      system: {
        active: item.system?.active ?? false,
        actions: {
          pinned: item.system?.actions?.pinned ?? false,
          items: item.system?.actions?.items ?? {},
          uses: item.system?.actions?.uses ?? { per: "unlimited", value: 0, max: 0, formula: "" },
          notes: {
            effectNotes: item.system?.actions?.notes?.effectNotes ?? [],
            footnotes: item.system?.actions?.notes?.footnotes ?? [],
          },
        },
        tags: item.system?.tags ?? [],
        identifier: item.system?.identifier ?? "",
        deleteOnExpire: item.system?.deleteOnExpire ?? false,
        duration: {
          kind: item.system?.duration?.kind ?? "counted",
          formula: item.system?.duration?.formula ?? "",
          value: item.system?.duration?.value ?? null,
          unit: item.system?.duration?.unit ?? "round",
          expiration: item.system?.duration?.expiration ?? null,
          event: item.system?.duration?.event ?? null,
          remaining: item.system?.duration?.remaining ?? null,
        },
        stackingRule: item.system?.stackingRule ?? "replace",
        statuses: item.system?.statuses ?? [],
        medical: {
          enabled: item.system?.medical?.enabled ?? false,
          urgent: item.system?.medical?.urgent ?? false,
          treatment: item.system?.medical?.treatment ?? "",
          location: {
            scope: item.system?.medical?.location?.scope ?? "none",
            sourceItemId: item.system?.medical?.location?.sourceItemId ?? null,
            locationId: item.system?.medical?.location?.locationId ?? null,
          },
        },
        description: item.system?.description ?? "",
        changes: {
          computed: item.system?.changes?.computed ?? [],
          conditional: item.system?.changes?.conditional ?? [],
        },
      },
    },
    sheetId: "browser-tier-sheet",
    tabs: { primary: primaryTabs, links: linksTabs },
    itemTypeLabel: "Effect",
    showCombatTab: false,
    hasActive: true,
    hasActions: true,
    typeDetailsPartial: "systems/100dos/templates/items/effect-details-fields.hbs",
    grantSource: item.grantSource ?? null,
    durationKinds: DURATION_KINDS,
    durationUnits: DURATION_UNITS,
    durationEvents: DURATION_EVENTS,
    effectExpirations: EFFECT_EXPIRATIONS,
    formulaUnused: formulaUnused({ value: item.system?.duration?.value ?? null, formula: item.system?.duration?.formula ?? "" }),
    durationValue: item.system?.duration?.value ?? "",
    durationRemaining: item.system?.duration?.remaining ?? "",
    owned: item.owned ?? false,
    // Localized by the sheet; the fixture gives the English names.
    grantedStatuses: (item.system?.statuses ?? []).map((id) => ({ id, label: `${id!.charAt(0).toUpperCase()}${id!.slice(1)}`, img: "" })),
    medicalLocation: item.medicalLocation ?? {
      value: "none",
      choices: [
        { value: "none", label: "None" },
        { value: "wholeBody", label: "Whole Body" },
      ],
      unavailable: false,
      owned: item.owned ?? false,
    },
    stackingRules: {
      replace: "DOS100.effect.stackingRule.replace",
      extend: "DOS100.effect.stackingRule.extend",
    },
    usagePeriods: {
      unlimited: "DOS100.action.uses.periods.unlimited",
      encounter: "DOS100.action.uses.periods.encounter",
      day: "DOS100.action.uses.periods.day",
      minute: "DOS100.action.uses.periods.minute",
      hour: "DOS100.action.uses.periods.hour",
      charges: "DOS100.action.uses.periods.charges",
    },
    childItems: item.childItems ?? [],
    supplementItems: item.supplementItems ?? [],
  };
}
