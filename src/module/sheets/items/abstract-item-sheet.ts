import { Dos100Item, ABSTRACT_ITEM_TYPES, QUANTITY_USES_ITEM_TYPES, toCamelCase } from "../../documents/item.js";
import {
  type ActionData,
  type QuantityActionsPoolUses,
  type SharedUsagePeriod,
  changeSharedUsagePeriod,
  isSingleUsePool,
  sharedUsagePeriods,
} from "../../items/action.js";
import { type GrantData, type GrantKind } from "../../items/grants.js";
import { independentItemCopy } from "../../items/grant-relationships.js";
import { ActionSheet } from "./action-sheet.js";
import { type ChangeData, type ConditionalChangeData, type ChangeTarget, type ConditionalNoteTarget } from "../../change.js";
import { resolveTargetLabel, type ActorContext } from "../../change-targets.js";
import { signedModifier } from "../../test-resolution/conditionals.js";
import { ChangeEditorDialog } from "./change-editor-dialog.js";
import { TagsEditorDialog } from "./tags-editor-dialog.js";
import { PHYSICAL_ITEM_TYPES, activationState } from "../../items/physical-item.js";
import { physicalSidebarContext } from "./physical-sidebar-context.js";
import { containmentGraph, isStored } from "../../items/containment.js";
import { collectionItems, collectionRef } from "../../items/item-collection.js";
import type { EnergyShieldGrant } from "../../energy-shield.js";
import type { PcDerivation } from "../../derivation/prepare-pc.js";
import { selectPrimaryEnergyShield } from "../../energy-shield-reconciler.js";
import { reportShieldOperation } from "../energy-shield-notifications.js";
import { type ShieldGrantRow, type ShieldItemStatus, shieldGrantRow, shieldItemStatus } from "../energy-shield-context.js";
import { EnergyShieldGrantDialog } from "./energy-shield-grant-dialog.js";
import { removeSense, sensesOf, upsertSense } from "../../sense.js";
import { SenseBuilderDialog } from "./sense-builder-dialog.js";
import { senseRows } from "./sense-context.js";
import { defensesOf, removeDefense, upsertDefense } from "../../defense.js";
import { DefenseBuilderDialog } from "./defense-builder-dialog.js";
import { defenseRows } from "./defense-context.js";
import { identitySummary, sameStoredSet } from "../identity-editor.js";
import { IdentitySetDialog } from "../identity-set-dialog.js";
import { STATUS_IDS } from "../../status.js";

// The open identity sets each type authors on its sheet.
const ITEM_IDENTITY_FIELDS: Record<string, { field: string; label: string }[]> = {
  weapon: [
    { field: "materials", label: "DOS100.identity.materials" },
    { field: "attackProperties", label: "DOS100.identity.attackProperties" },
  ],
  ammunition: [
    { field: "materials", label: "DOS100.identity.materials" },
    { field: "attackProperties", label: "DOS100.identity.attackProperties" },
  ],
  effect: [{ field: "conditions", label: "DOS100.identity.conditions" }],
};

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

// Reusable shell for Item types representing capabilities/features rather
// than physical inventory objects — header + sidebar + tab navigation, per
// .local/plan.md's "Abstract Item Sheet Shell". Despite the name, the
// physical types (PhysicalItemSheet) build on it too.
export abstract class AbstractItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static override DEFAULT_OPTIONS: Record<string, unknown> = {
    classes: ["dos100", "sheet", "item"],
    position: { width: 800, height: 560 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      addAction: AbstractItemSheet.prototype._onAddAction,
      editAction: AbstractItemSheet.prototype._onEditAction,
      duplicateAction: AbstractItemSheet.prototype._onDuplicateAction,
      deleteAction: AbstractItemSheet.prototype._onDeleteAction,
      addChange: AbstractItemSheet.prototype._onAddChange,
      editChange: AbstractItemSheet.prototype._onEditChange,
      duplicateChange: AbstractItemSheet.prototype._onDuplicateChange,
      deleteChange: AbstractItemSheet.prototype._onDeleteChange,
      addConditional: AbstractItemSheet.prototype._onAddConditional,
      editConditional: AbstractItemSheet.prototype._onEditConditional,
      duplicateConditional: AbstractItemSheet.prototype._onDuplicateConditional,
      deleteConditional: AbstractItemSheet.prototype._onDeleteConditional,
      addEffectNote: AbstractItemSheet.prototype._onAddEffectNote,
      deleteEffectNote: AbstractItemSheet.prototype._onDeleteEffectNote,
      addFootnote: AbstractItemSheet.prototype._onAddFootnote,
      deleteFootnote: AbstractItemSheet.prototype._onDeleteFootnote,
      openLinkedItem: AbstractItemSheet.prototype._onOpenLinkedItem,
      deleteLinkedItem: AbstractItemSheet.prototype._onDeleteLinkedItem,
      editTags: AbstractItemSheet.prototype._onEditTags,
      editEnergyShield: AbstractItemSheet.prototype._onEditEnergyShield,
      deleteEnergyShield: AbstractItemSheet.prototype._onDeleteEnergyShield,
      selectPrimaryEnergyShield: AbstractItemSheet.prototype._onSelectPrimaryEnergyShield,
      addSense: AbstractItemSheet.prototype._onAddSense,
      editSense: AbstractItemSheet.prototype._onEditSense,
      deleteSense: AbstractItemSheet.prototype._onDeleteSense,
      editIdentities: AbstractItemSheet.prototype._onEditIdentities,
      addDefense: AbstractItemSheet.prototype._onAddDefense,
      editDefense: AbstractItemSheet.prototype._onEditDefense,
      deleteDefense: AbstractItemSheet.prototype._onDeleteDefense,
    },
  };

  // `scrollable` has Foundry save and restore the tab panels' scroll
  // position across re-renders. Without it, every update (a field edit, an
  // added row, a dialog save) re-renders the sheet scrolled to the top.
  static override PARTS: Record<string, { template: string; scrollable?: string[] }> = {
    body: { template: "systems/100dos/templates/items/shell/item-shell.hbs", scrollable: [".dos100-item-tab-panels"] },
  };

  static override TABS = {
    primary: {
      initial: "description",
      tabs: [
        { id: "description", label: "DOS100.item.tabs.description" },
        { id: "details", label: "DOS100.item.tabs.details" },
        { id: "changes", label: "DOS100.item.tabs.changes" },
        { id: "links", label: "DOS100.item.tabs.links" },
      ],
    },
    links: {
      initial: "children",
      tabs: [
        { id: "children", label: "DOS100.item.links.children.label" },
        { id: "supplements", label: "DOS100.item.links.supplements.label" },
      ],
    },
  };

  protected get _showCombatTab(): boolean {
    return false;
  }

  // Whether this type carries Actions: the Pinned checkbox, the Actions
  // table, shared uses, and Action notes. Composition types don't.
  protected get _hasActions(): boolean {
    return true;
  }

  protected get _typeDetailsPartial(): string | null {
    return null;
  }

  // Panels for any primary tabs a type adds to TABS beyond the shared four.
  protected get _typeTabsPartial(): string | null {
    return null;
  }

  // The Item's Energy Shield grant, for every type that carries one, and
  // on a PC's own Item how it stands there (from the prepared Actor).
  private _energyShieldContext(): { grant: ShieldGrantRow | null; status: ShieldItemStatus | null } | null {
    const system = this.item.system as { energyShield?: EnergyShieldGrant | null };
    if (!("energyShield" in system)) return null;
    const grant = shieldGrantRow(system.energyShield ?? null);
    const stage = (this.item.actor as (Actor & { derivation?: PcDerivation }) | null)?.derivation?.energyShields;
    return { grant, status: grant && stage ? shieldItemStatus(this.item.id, stage) : null };
  }

  private get _grants(): GrantData[] {
    return (this.item.system as { grants?: GrantData[] }).grants ?? [];
  }

  // Whether the shared pool may be Single: only a stack of a type whose
  // pool is quantity-backed has a quantity to consume.
  private get _singleUseAvailable(): boolean {
    const stacking = (this.item.system as { stacking?: { type: string } }).stacking;
    return QUANTITY_USES_ITEM_TYPES.has(this.item.type) && stacking?.type === "stack";
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const item = this.item as Dos100Item;
    // Only what this Item really owns: a stale reference to another
    // parent's child is not shown (nor, so, offered for deletion).
    const childIds = item.ownedGrantIds("childItemIds");
    const supplementIds = item.ownedGrantIds("supplementItemIds");
    const toRow = (id: string) => {
      const granted = item.actor?.items.get(id) as Dos100Item | undefined;
      return granted ? { id: granted.id, name: granted.name, img: granted.img } : null;
    };
    // A world Item has no siblings to link to, so its Links tab lists the
    // grants it will create on whichever Actor acquires it. They are stored
    // copies, not Documents, so there's nothing to open.
    const grantRows = (kind: GrantKind) =>
      item.actor
        ? null
        : this._grants
            .filter(g => g.kind === kind)
            .map(g => ({ id: g.id, name: g.name, img: g.img || "icons/svg/item-bag.svg", stored: true }));
    const grantingItem = item.grantingItem;
    const grantSource = grantingItem
      ? { name: grantingItem.name, typeLabel: game.i18n.localize(`TYPES.Item.${grantingItem.type}`) }
      : null;
    const sysWithChanges = item.system as {
      changes?: { computed: { id: string; enabled: boolean; target: string; mode: string; formula: string; source: { id: string; name: string } }[]; conditional: { id: string; enabled: boolean; target: string; value: string; modifier: number | null; source: { id: string; name: string } }[] };
    };
    const actor = item.actor as ActorContext;
    const localize = (key: string) => game.i18n.localize(key);
    const physical = physicalSidebarContext(item.system as object, item.type);
    // Stored in a Container (or installed in a Weapon that is).
    const stored = PHYSICAL_ITEM_TYPES.has(item.type) && isStored(containmentGraph(collectionItems(collectionRef(item))), item.id);
    const resolvedChanges =(sysWithChanges.changes?.computed ?? []).map(c => ({
      ...c,
      targetLabel: resolveTargetLabel(c.target, localize, actor),
    }));
    const resolvedConditionals = (sysWithChanges.changes?.conditional ?? []).map(c => ({
      ...c,
      modifierText: c.modifier === null ? "—" : signedModifier(c.modifier),
      modifierLabel: c.modifier === null ? localize("DOS100.item.conditionals.reminder") : game.i18n.format("DOS100.item.conditionals.modifier", { value: signedModifier(c.modifier) }),
      targetLabel: resolveTargetLabel(c.target, localize, actor),
    }));
    return {
      ...await super._prepareContext(options),
      item,
      sheetId: this.id,
      tabs: {
        primary: this._prepareTabs("primary"),
        links: this._prepareTabs("links"),
      },
      // Sourced from the Item's own type, not hard-coded — reuses Foundry's
      // own auto-registered TYPES.Item.<type> label (see system.json's
      // documentTypes.Item and en.json's TYPES.Item block) rather than a
      // second, duplicate DOS100.<type>.name key.
      // Physical Items aren't "depleted" by being unequipped, only by
      // being an exhausted stack. One that is on but held off reads apart.
      nameClass: item.heldOffBy && !physical.exhausted ? "suppressed" : physical.exhausted || (!PHYSICAL_ITEM_TYPES.has(item.type) && activationState(item.type, item.system as { active?: boolean }) === false) ? "depleted" : "",
      heldOffBy: item.heldOffBy?.name ?? null,
      isPhysical: PHYSICAL_ITEM_TYPES.has(item.type),
      ...physical,
      stored,
      equipUnavailable: physical.exhausted || stored,
      hasActive: "active" in (item.system as object),
      itemTypeLabel: game.i18n.localize(`TYPES.Item.${item.type}`),
      showCombatTab: this._showCombatTab,
      hasActions: this._hasActions,
      typeDetailsPartial: this._typeDetailsPartial,
      typeTabsPartial: this._typeTabsPartial,
      grantSource,
      usagePeriods: sharedUsagePeriods(this._singleUseAvailable),
      usesScope: item.usesScope,
      // A Single pool's available uses: the stack's quantity.
      singleUseAvailable: physical.quantity?.value ?? 0,
      childItems: grantRows("child") ?? childIds.flatMap(id => { const r = toRow(id); return r ? [r] : []; }),
      supplementItems: grantRows("supplement") ?? supplementIds.flatMap(id => { const r = toRow(id); return r ? [r] : []; }),
      resolvedChanges,
      resolvedConditionals,
      energyShield: this._energyShieldContext(),
      carriesSenses: "senses" in (item.system as object),
      senses: senseRows(sensesOf(item.system), localize),
      carriesDefenses: "defenses" in (item.system as object),
      defenses: defenseRows(defensesOf(item.system), localize),
      identitySummaries: (ITEM_IDENTITY_FIELDS[item.type] ?? []).map(({ field, label }) => this.#identitySummary(field, label)),
    };
  }

  #identitySummary(field: string, label: string) {
    const localize = (key: string) => game.i18n.localize(key);
    const values = (this.item.system as Record<string, string[] | undefined>)[field] ?? [];
    return identitySummary(field, localize(label), values, field === "conditions" ? { suggestions: STATUS_IDS.map((id) => localize(`DOS100.status.${id}`)) } : {});
  }

  // Edits one of the Item's own identity sets (Materials, Attack
  // Properties, conditions) in its dialog: Save writes the normalized set
  // once; Cancel writes nothing; a set changed meanwhile isn't overwritten.
  protected async _onEditIdentities(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const field = target.dataset.identityField ?? "";
    const spec = (ITEM_IDENTITY_FIELDS[this.item.type] ?? []).find((f) => f.field === field);
    if (!spec) return;
    const stored = () => (this.item.system as Record<string, string[] | undefined>)[field];
    const opened = stored();
    const next = await IdentitySetDialog.prompt(this.#identitySummary(field, spec.label));
    if (next === undefined || next === null) return;
    // The Item may have been deleted while the dialog was open.
    const collection = this.item.collection as { has?: (id: string) => boolean } | null;
    if (collection?.has && !collection.has(this.item.id)) {
      ui.notifications?.warn(game.i18n.format("DOS100.identity.gone", { name: game.i18n.localize(spec.label) }));
      return;
    }
    if (!sameStoredSet(opened, stored())) {
      ui.notifications?.warn(game.i18n.format("DOS100.identity.changed", { name: game.i18n.localize(spec.label) }));
      return;
    }
    await this.item.update({ [`system.${field}`]: next });
  }

  // Adds or edits one Defense as a whole through the Defense Builder.
  protected async _onAddDefense(): Promise<void> {
    const defense = await DefenseBuilderDialog.prompt(null);
    if (defense) await this.item.update({ "system.defenses": upsertDefense(defensesOf(this.item.system), defense) });
  }

  protected async _onEditDefense(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const existing = defensesOf(this.item.system).find((defense) => defense.id === target.dataset.defenseId);
    if (!existing) return;
    const defense = await DefenseBuilderDialog.prompt(existing);
    if (defense) await this.item.update({ "system.defenses": upsertDefense(defensesOf(this.item.system), defense) });
  }

  protected async _onDeleteDefense(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.defenseId;
    if (id) await this.item.update({ "system.defenses": removeDefense(defensesOf(this.item.system), id) });
  }

  protected async _onEditAction(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const id = target.dataset.identifier;
    if (!id) return;
    const sheet = new ActionSheet(item, id);
    await sheet.render(true);
  }

  protected async _onAddAction(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const id = foundry.utils.randomID();
    const name = game.i18n.localize("DOS100.item.actions.new");
    const critSuccess = game.settings.get(game.system.id, "criticalSuccessThreshold") as number;
    const critFailure = game.settings.get(game.system.id, "criticalFailureThreshold") as number;
    await item.update({
      [`system.actions.items.${id}`]: {
        id,
        img: "icons/svg/item-bag.svg",
        name,
        identifier: toCamelCase(name),
        description: "",
        activation: { type: "passive", cost: null },
        type: "other",
        target: "",
        range: { type: "none" },
        area: "",
        duration: { type: "na", value: "" },
        concentration: false,
        dismissible: false,
        uses: { per: "unlimited", value: 0, max: 0, formula: "", itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 0, formula: "", perAttack: false } },
        // No Characteristic: the initiating Test follows the type
        // (action-authoring.ts), with the world's critical thresholds.
        attack: { held: "default", bonus: "", critical: { success: critSuccess, failure: critFailure } },
        damage: { dice: { count: "0", die: "d10" }, base: "", pierce: "", types: ["universal"], specialDamageBonus: "" },
      },
    });
  }

  protected async _onDuplicateAction(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { actions: { items: Record<string, ActionData> } };
    const sourceId = target.dataset.identifier;
    if (!sourceId) return;
    const source = system.actions.items[sourceId];
    if (!source) return;
    const newId = foundry.utils.randomID();
    await item.update({
      [`system.actions.items.${newId}`]: { ...source, id: newId, name: `${source.name} (Copy)` },
    });
  }

  protected async _onDeleteAction(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const id = target.dataset.identifier;
    if (!id) return;
    await item.update({ [`system.actions.items`]: { [id]: new foundry.data.operators.ForcedDeletion() } });
  }

  protected async _onAddChange(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { changes: { computed: ChangeData[]; conditional: ConditionalChangeData[] } };
    const defaultData: ChangeData = {
      id: foundry.utils.randomID(),
      enabled: true,
      target: "" as ChangeTarget,
      mode: "add",
      formula: "",
      source: { id: item.id, name: item.name ?? "" },
    };
    const result = await ChangeEditorDialog.promptChange(
      defaultData,
      "DOS100.item.changeEditor.title.addChange",
      item.actor as ActorContext,
    );
    if (!result) return;
    await item.update({ "system.changes.computed": [...system.changes.computed, result] });
  }

  protected async _onEditChange(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { changes: { computed: ChangeData[]; conditional: ConditionalChangeData[] } };
    const id = target.dataset.identifier;
    const existing = system.changes.computed.find(c => c.id === id);
    if (!existing) return;
    const result = await ChangeEditorDialog.promptChange(
      existing,
      "DOS100.item.changeEditor.title.editChange",
      item.actor as ActorContext,
    );
    if (!result) return;
    await item.update({
      "system.changes.computed": system.changes.computed.map(c => (c.id === id ? result : c)),
    });
  }

  protected async _onAddConditional(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { changes: { computed: ChangeData[]; conditional: ConditionalChangeData[] } };
    const defaultData: ConditionalChangeData = {
      id: foundry.utils.randomID(),
      enabled: true,
      target: "" as ConditionalNoteTarget,
      value: "",
      modifier: null,
      source: { id: item.id, name: item.name ?? "" },
    };
    const result = await ChangeEditorDialog.promptConditional(
      defaultData,
      "DOS100.item.changeEditor.title.addConditional",
      item.actor as ActorContext,
    );
    if (!result) return;
    await item.update({ "system.changes.conditional": [...system.changes.conditional, result] });
  }

  protected async _onEditConditional(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { changes: { computed: ChangeData[]; conditional: ConditionalChangeData[] } };
    const id = target.dataset.identifier;
    const existing = system.changes.conditional.find(c => c.id === id);
    if (!existing) return;
    const result = await ChangeEditorDialog.promptConditional(
      existing,
      "DOS100.item.changeEditor.title.editConditional",
      item.actor as ActorContext,
    );
    if (!result) return;
    await item.update({
      "system.changes.conditional": system.changes.conditional.map(c => (c.id === id ? result : c)),
    });
  }

  protected async _onDuplicateChange(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { changes: { computed: ChangeData[]; conditional: ConditionalChangeData[] } };
    const sourceId = target.dataset.identifier;
    const source = system.changes.computed.find(c => c.id === sourceId);
    if (!source) return;
    const copy: ChangeData = { ...source, id: foundry.utils.randomID() };
    await item.update({ "system.changes.computed": [...system.changes.computed, copy] });
  }

  protected async _onDeleteChange(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { changes: { computed: ChangeData[]; conditional: ConditionalChangeData[] } };
    const id = target.dataset.identifier;
    await item.update({ "system.changes.computed": system.changes.computed.filter(c => c.id !== id) });
  }

  protected async _onDuplicateConditional(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { changes: { computed: ChangeData[]; conditional: ConditionalChangeData[] } };
    const sourceId = target.dataset.identifier;
    const source = system.changes.conditional.find(c => c.id === sourceId);
    if (!source) return;
    const copy: ConditionalChangeData = { ...source, id: foundry.utils.randomID() };
    await item.update({ "system.changes.conditional": [...system.changes.conditional, copy] });
  }

  protected async _onDeleteConditional(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { changes: { computed: ChangeData[]; conditional: ConditionalChangeData[] } };
    const id = target.dataset.identifier;
    await item.update({ "system.changes.conditional": system.changes.conditional.filter(c => c.id !== id) });
  }

  protected async _onAddEffectNote(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { actions: { notes: { effectNotes: string[]; footnotes: string[] } } };
    await item.update({ "system.actions.notes.effectNotes": [...system.actions.notes.effectNotes, ""] });
  }

  protected async _onDeleteEffectNote(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { actions: { notes: { effectNotes: string[]; footnotes: string[] } } };
    const index = Number(target.dataset.identifier);
    await item.update({ "system.actions.notes.effectNotes": system.actions.notes.effectNotes.filter((_, i) => i !== index) });
  }

  protected async _onAddFootnote(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { actions: { notes: { effectNotes: string[]; footnotes: string[] } } };
    await item.update({ "system.actions.notes.footnotes": [...system.actions.notes.footnotes, ""] });
  }

  protected async _onDeleteFootnote(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const system = item.system as { actions: { notes: { effectNotes: string[]; footnotes: string[] } } };
    const index = Number(target.dataset.identifier);
    await item.update({ "system.actions.notes.footnotes": system.actions.notes.footnotes.filter((_, i) => i !== index) });
  }

  protected async _onOpenLinkedItem(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const id = target.dataset.identifier;
    if (!id || !item.actor) return;
    const linked = item.actor.items.get(id) as Dos100Item | undefined;
    linked?.sheet?.render(true);
  }

  // Adds or edits one Sense as a whole through the Sense Builder.
  protected async _onAddSense(): Promise<void> {
    const sense = await SenseBuilderDialog.prompt(null, { id: this.item.id, name: this.item.name }, this.item.actor as ActorContext);
    if (sense) await this.item.update({ "system.senses": upsertSense(sensesOf(this.item.system), sense) });
  }

  protected async _onEditSense(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const existing = sensesOf(this.item.system).find((sense) => sense.id === target.dataset.senseId);
    if (!existing) return;
    const sense = await SenseBuilderDialog.prompt(existing, { id: this.item.id, name: this.item.name }, this.item.actor as ActorContext);
    // Merged with the Senses as they are now, not as they were when the
    // Builder opened.
    if (sense) await this.item.update({ "system.senses": upsertSense(sensesOf(this.item.system), sense) });
  }

  protected async _onDeleteSense(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.senseId;
    if (id) await this.item.update({ "system.senses": removeSense(sensesOf(this.item.system), id) });
  }

  // Adds or edits the Energy Shield grant as a whole; the Actor's shield
  // state follows the write (see energy-shield-reconciler.ts).
  protected async _onEditEnergyShield(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const current = (this.item.system as { energyShield: EnergyShieldGrant | null }).energyShield;
    const grant = await EnergyShieldGrantDialog.prompt(current);
    if (grant) await this.item.update({ "system.energyShield": grant });
  }

  protected async _onDeleteEnergyShield(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    await this.item.update({ "system.energyShield": null });
  }

  // Makes this owned Item's shield the Actor's primary.
  protected async _onSelectPrimaryEnergyShield(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    if (this.item.actor) reportShieldOperation(await selectPrimaryEnergyShield(this.item.actor, this.item.id));
  }

  protected async _onEditTags(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    try {
      const dialog = new TagsEditorDialog(this.item as Dos100Item);
      await dialog.render(true);
    } catch (err) {
      ui.notifications?.error(String(err));
    }
  }

  // A new shared usage period replaces the pool whole (see
  // changeSharedUsagePeriod): Single keeps no charges, and leaving it
  // starts a fresh ordinary pool. A quantity-backed pool is a
  // discriminated object, so it's written as a replacement rather than
  // merged into the old shape. Nothing is consumed or created.
  protected async _onSharedUsagePeriod(per: string): Promise<void> {
    if (!Object.hasOwn(sharedUsagePeriods(this._singleUseAvailable), per)) {
      await this.render();
      return;
    }
    const current = (this.item.system as { actions: { uses: QuantityActionsPoolUses } }).actions.uses;
    const next = changeSharedUsagePeriod(current, per as SharedUsagePeriod);
    const replace = QUANTITY_USES_ITEM_TYPES.has(this.item.type) || isSingleUsePool(current);
    await this.item.update({ "system.actions.uses": replace ? foundry.data.operators.ForcedReplacement.create(next) : next });
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    for (const select of Array.from(this.element.querySelectorAll<HTMLSelectElement>("select[data-shared-uses-per]"))) {
      select.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onSharedUsagePeriod(select.value);
      });
    }
    this.element
      .querySelectorAll<HTMLElement>("section[data-group='links'][data-tab]")
      .forEach(section => {
        section.addEventListener("dragenter", e => {
          e.preventDefault();
          section.classList.add("drop-target");
        });
        section.addEventListener("dragover", e => {
          e.preventDefault();
        });
        section.addEventListener("dragleave", e => {
          if (!section.contains(e.relatedTarget as Node)) {
            section.classList.remove("drop-target");
          }
        });
        section.addEventListener("drop", e => {
          section.classList.remove("drop-target");
          void this._onDropLink(e as DragEvent, section);
        });
      });
  }

  protected async _onDropLink(event: DragEvent, section: HTMLElement): Promise<void> {
    const raw = event.dataTransfer?.getData("text/plain");
    if (!raw) return;
    let dropData: { type?: string; uuid?: string };
    try {
      dropData = JSON.parse(raw) as { type?: string; uuid?: string };
    } catch {
      return;
    }
    if (dropData.type !== "Item" || !dropData.uuid) return;

    const item = this.item as Dos100Item;
    const source = await fromUuid<Item>(dropData.uuid);
    if (!source || !ABSTRACT_ITEM_TYPES.has(source.type)) return;
    if (source.uuid === item.uuid) return;

    const sysId = game.system.id;
    const tab = section.dataset.tab;
    if (tab !== "children" && tab !== "supplements") return;

    // A world or compendium Item stores a copy of the dropped Item; its
    // _onCreate turns each copy into a linked Item on the acquiring Actor.
    if (!item.actor) {
      const kind: GrantKind = tab === "children" ? "child" : "supplement";
      const data = source.toObject() as { name: string; type: string; img?: string; system: Record<string, unknown> };
      const grant: GrantData = {
        id: foundry.utils.randomID(),
        kind,
        type: data.type,
        name: data.name,
        img: data.img ?? "",
        system: data.system,
      };
      await item.update({ "system.grants": [...this._grants, grant] });
      return;
    }

    const isFromSameActor = source.actor?.id === item.actor.id;
    const flagKey = tab === "children" ? "childItemIds" : "supplementItemIds";
    const otherKey = tab === "children" ? "supplementItemIds" : "childItemIds";
    let grantedId: string;

    if (isFromSameActor) {
      // An Item can't be linked beneath itself: one that already grants
      // this Item, at any depth, is refused.
      const seen = new Set<string>([item.id]);
      for (let ancestor = item.grantingItem; ancestor && !seen.has(ancestor.id); ancestor = ancestor.grantingItem) {
        if (ancestor.id === source.id) {
          ui.notifications?.warn(game.i18n.format("DOS100.item.links.errors.cycle", { name: source.name }));
          return;
        }
        seen.add(ancestor.id);
      }
      // Linking an owned Item reassigns it: its previous parent (possibly
      // this Item, under the other tab) stops listing it, so no two
      // parents ever treat it as their own.
      grantedId = source.id;
      const previousId = source.getFlag(sysId, "grantedBy") as string | undefined;
      const previous = previousId && previousId !== item.id ? item.actor.items.get(previousId) : undefined;
      if (previous) {
        await previous.update({
          [`flags.${sysId}.childItemIds`]: ((previous.getFlag(sysId, "childItemIds") as string[] | undefined) ?? []).filter(i => i !== grantedId),
          [`flags.${sysId}.supplementItemIds`]: ((previous.getFlag(sysId, "supplementItemIds") as string[] | undefined) ?? []).filter(i => i !== grantedId),
        });
      }
      if (previousId !== item.id) await source.setFlag(sysId, "grantedBy", item.id);
    } else {
      // From another Actor or the world: an independent copy, which this
      // Item then owns.
      const data = independentItemCopy(source.toObject(), sysId);
      foundry.utils.setProperty(data, `flags.${sysId}.grantedBy`, item.id);
      const [created] = await item.actor.createEmbeddedDocuments("Item", [data]);
      if (!created) return;
      grantedId = created.id;
    }

    const current = (item.getFlag(sysId, flagKey) as string[] | undefined) ?? [];
    const other = (item.getFlag(sysId, otherKey) as string[] | undefined) ?? [];
    if (current.includes(grantedId) && !other.includes(grantedId)) return;
    await item.update({
      [`flags.${sysId}.${flagKey}`]: current.includes(grantedId) ? current : [...current, grantedId],
      [`flags.${sysId}.${otherKey}`]: other.filter(i => i !== grantedId),
    });
    if (tab === "children") await item.keepChildChoices(grantedId);
  }

  protected async _onDeleteLinkedItem(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = this.item as Dos100Item;
    const id = target.dataset.identifier;
    if (!id) return;
    if (!item.actor) {
      await item.update({ "system.grants": this._grants.filter(g => g.id !== id) });
      return;
    }
    const sysId = game.system.id;
    const childIds = (item.getFlag(sysId, "childItemIds") as string[] | undefined) ?? [];
    const supplementIds = (item.getFlag(sysId, "supplementItemIds") as string[] | undefined) ?? [];
    // The linked Item is deleted only if this Item really owns it; a stale
    // reference to another parent's child is just dropped.
    const owned = item.ownedGrantIds("childItemIds").includes(id) || item.ownedGrantIds("supplementItemIds").includes(id);
    await Promise.all([
      item.update({
        [`flags.${sysId}.childItemIds`]: childIds.filter(i => i !== id),
        [`flags.${sysId}.supplementItemIds`]: supplementIds.filter(i => i !== id),
      }),
      ...(owned ? [item.actor.deleteEmbeddedDocuments("Item", [id])] : []),
    ]);
  }
}
