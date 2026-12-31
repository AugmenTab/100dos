import { Dos100ActorSheet } from "../actor-sheet.js";
import { type PcSystem } from "../../actors/pc.js";
import { Dos100Item } from "../../documents/item.js";
import { type Dos100Actor } from "../../documents/actor.js";
import { type PcDerivation } from "../../derivation/prepare-pc.js";
import { AbilityAcquisitionDialog } from "./ability-acquisition-dialog.js";
import { ActorSkillDialog } from "./actor-skill-dialog.js";
import { ActorEducationDialog } from "./actor-education-dialog.js";
import { EducationXpDialog } from "./education-xp-dialog.js";
import { EducationDeleteDialog } from "./education-delete-dialog.js";
import { SkillTrainingChangeDialog } from "./skill-training-change-dialog.js";
import { type MovementMode, availableMovementModes } from "../../movement.js";
import { type EncumbranceBand, encumbranceBands } from "../../encumbrance.js";
import { EXPERIENCE_TRANSACTION_TYPES, type ExperienceLedgerItem, type ExperienceTransactionType } from "../../xp.js";
import { FINANCE_TRANSACTION_TYPES, type FinanceLedgerItem, type FinanceTransactionType } from "../../finances.js";
import { LedgerTransactionDialog } from "./ledger-transaction-dialog.js";
import { LEDGER_KINDS, type LedgerKind, type LedgerOrder, isLedgerKind, ledgerOrderIndicator, nextLedgerOrder, orderedLedger } from "../../ledger-view.js";
import type { LedgerPlan } from "../../ledger-operations.js";
import { submitLedgerPlan } from "../../ledger-commit.js";
import {
  type ActorSkill,
  type ActorSkillDefinition,
  type SkillTraining,
  SKILL_TRAININGS,
  createActorSkillRecord,
} from "../../skill.js";
import { type SkillData } from "../../items/skill.js";
import { type EducationData } from "../../items/education.js";
import { CHARACTERISTIC_IDS, type CharacteristicId } from "../../characteristic.js";
import { MYTHIC_CHARACTERISTIC_IDS, type MythicCharacteristicId } from "../../base-mythic-characteristics.js";
import { STANDARD_LANGUAGE_COST } from "../../languages.js";
import { recordXp, runWeaponTrainingPurchase, runXpOperation } from "./xp-operation-flow.js";
import { isAcquisitionStampType, stampCost } from "../../items/acquisition-stamp.js";
import { isWeaponTrainingId } from "../../weapon-training.js";
import { basicsContext, basicsDefenses, basicsSenses } from "./basics-context.js";
import { ActorValidationDialog } from "./actor-validation-dialog.js";
import { MovementConfigDialog } from "./movement-config-dialog.js";
import { MOVEMENT_GROUPS, type MovementGroup, movementGroupConflict, movementGroupContext, movementGroupSnapshot } from "./movement-config-context.js";
import { settingsContext } from "./settings-context.js";
import { worldVisionAutomation } from "../../documents/token.js";
import type { StatusSource } from "../../status-grants.js";
import type { DurationReading } from "../../items/effect-duration.js";
import { deadStatusId, dismissDeath, pendingDeathCauses } from "../../death-prompts.js";
import { type ItemCardSource, isRecordKind, itemCardSourceFromItem, itemCardSourceFromRecord } from "../../chat/item-card-source.js";
import { postItemCard } from "../../chat/item-card.js";
import { TestDialog } from "./test-dialog.js";
import { quickTest, rollInitiative, testEntryFrom, testEntryKey } from "./test-flow.js";

// game.i18n.format, or localize when there's nothing to fill in.
const i18nFormat = (key: string, data?: Record<string, unknown>): string => (data ? game.i18n.format(key, data as Record<string, string>) : game.i18n.localize(key));
import { selectSense } from "../../sense-selection.js";
import { identifierProblemMessage } from "../../identifier.js";
import {
  type ActorEducation,
  type EducationDefinition,
  type EducationTarget,
  type EducationTraining,
  EDUCATION_TRAININGS,
  createActorEducationFromDefinition,
} from "../../education.js";
import { type Actions, usesMaximum } from "../../items/action.js";
import { type EffectData, isMedicalEffect } from "../../items/effect.js";
import { type MedicalContext, medicalContext } from "./medical-context.js";
import { type WriteRefusal, planBodyWrite, planFieldWrite, planStateWrite } from "./medical-writes.js";
import { type EmbeddedDraft, type EmbeddedLocation, type EmbeddedObject, type EmbeddedPlan, type EmbeddedState, draftProblems, emptyEmbedded, needleGroups } from "../../embedded-objects.js";
import { submitEmbeddedPlan } from "../../embedded-commit.js";
import { EmbeddedObjectDialog } from "./embedded-object-dialog.js";
import { INVENTORY_ERROR_LABELS } from "../../inventory/plan.js";
import { type ControlStatusId, type StatusId, STATUS_IDS, isControlStatus } from "../../status.js";
import { EXCLUSIVE_ITEM_TYPES, exclusiveActivationUpdates, selectedItemId } from "../../exclusive-activation.js";
import { type WeaponAmmunition } from "../../items/weapon-ammunition.js";
import { independentItemCopy } from "../../items/grant-relationships.js";
import { PHYSICAL_ITEM_TYPES } from "../../items/physical-item.js";
import { containerInventoryRows, rootInventoryItems } from "./container-inventory-context.js";
import { derivationNotices } from "./derivation-notices.js";
import { chooseAction } from "./action-chooser.js";
import { type RowUse, quickUseRows, rowUse } from "./quick-use-context.js";
import { duplicateTree, hasTreeToCopy, moveToContainer, placeDroppedItem } from "../../items/container-operations.js";
import { deleteItem } from "../delete-item.js";
import { shieldDashboard } from "../energy-shield-context.js";
import { adjustPrimaryIntegrity, manageEnergyShields, refreshEnergyShields, restEnergyShields } from "../../energy-shield-reconciler.js";
import { reportShieldOperation } from "../energy-shield-notifications.js";
import { EnergyShieldSourcesDialog } from "./energy-shield-sources-dialog.js";
import { RestDialog } from "./rest-dialog.js";
import { sizeTooltipRows } from "../../size.js";
import { healedWounds } from "../../rest.js";
import { unfinishedUses } from "./use-record.js";
import { ammunitionRows, armorRows, duplicateData, gearRows, magazineRows, weaponRows } from "./weapon-inventory-context.js";
import { combatContext } from "./combat-context.js";
import { type FittingContext, armorFittingContext, armorFittingUpdate } from "./armor-fitting-context.js";
import { ArmorFittingDialog } from "./armor-fitting-dialog.js";
import { localizeNumber } from "../../handlebars-helpers.js";
import { displayName } from "../../display-name.js";
import { adjustItemQuantity, runInventoryOperation } from "../../inventory/actor-inventory.js";
import { type InventoryView, planDrain, planForInstalled, planEject, planInstall, planRecharge, planSwap, planTopUp, planUnload } from "../../inventory/planners.js";
import type { PlanResult } from "../../inventory/plan.js";
import { AmmunitionWorkbench } from "../workbench/ammunition-workbench.js";
import { selectPrimaryEnergyShield } from "../../energy-shield-reconciler.js";
import type { Breakpoints } from "../../items/breakpoints.js";
import type { WeaponTrainings } from "../../weapon-training.js";
import type { FactionTrainings } from "../../faction-training.js";

export type XpLedgerRow = ExperienceLedgerItem & {
  recordedByName: string;
  realTimeDisplay: string;
};

export type FinanceLedgerRow = FinanceLedgerItem & {
  recordedByName: string;
  realTimeDisplay: string;
};

export type SkillRow = ActorSkill & {
  identifier: string;
  characteristicOptions: { value: CharacteristicId; label: string }[];
};

export type EducationRow = ActorEducation & {
  identifier: string;
  targetOptions: { value: EducationTarget; label: string }[];
};

// One Status palette button — one per STATUS_IDS entry, in that fixed
// order. img comes from CONFIG.statusEffects (see status.ts) so the
// palette and the Token HUD always agree on artwork.
type StatusButtonRow = {
  id: StatusId;
  label: string;
  img: string;
  active: boolean;
};

// One source of an active Status on the Dashboard: what supplies it and
// what remains of that source (status-grants.ts).
type ActiveStatusSourceRow = {
  kind: StatusSource["kind"];
  label: string;
  itemId: string | null;
  remaining: DurationReading | null;
};

type ActiveStatusRow = { id: StatusId; label: string; img: string; sources: ActiveStatusSourceRow[] };

// One row in any Actions-bearing Item table — Effects' Linked/Permanent/
// Temporary tables, the Dashboard's Active Effect Items list, and
// Features' Templates/Abilities/Traits tables all share this shape. use is
// the Actions column's one control (rowUse), null with nothing to use.
// uses is null unless the Item has Actions AND a non-unlimited shared Uses
// pool. Left as {value, max}
// rather than a pre-formatted string so the template can format both
// through localizeNumber, matching every other numeric display (Skills,
// Educations, ledgers).
type ItemActionsRow = {
  item: Dos100Item;
  use: RowUse | null;
  uses: { value: number; max: number | null } | null;
  // Whether it counts now: on, and not held off by an inactive granting
  // Item, which is named when it is.
  effective: boolean;
  heldOffBy: string | null;
  // A temporary Effect: switching it off ends and removes it.
  ends?: boolean;
};

// The Dashboard's independent, exclusive selectors, in display order.
const COMPOSITION_SELECTOR_TYPES = ["race", "soldierType"] as const;
type CompositionSelectorType = (typeof COMPOSITION_SELECTOR_TYPES)[number];

// One Dashboard selector: the owned Items of one exclusive type as options,
// with the active one (if any) selected. selectedId is "" for None.
export type CompositionSelector = {
  type: CompositionSelectorType;
  label: string;
  noneLabel: string;
  addLabel: string;
  options: { value: string; label: string }[];
  selectedId: string;
  selectedImg: string | null;
  selectedName: string | null;
};

// Item types the sheet can create blank (and open for editing) from an Add
// control, and the localized default name each gets.
const CREATABLE_ITEM_NAMES: Record<string, string> = {
  ability: "DOS100.features.abilities.newName",
  trait: "DOS100.features.traits.newName",
  template: "DOS100.features.templates.newName",
  race: "DOS100.pc.dashboard.identity.race.newName",
  soldierType: "DOS100.pc.dashboard.identity.soldierType.newName",
  weapon: "DOS100.inventory.weapons.newName",
  ammunition: "DOS100.inventory.ammunition.newName",
  magazine: "DOS100.inventory.magazines.newName",
  armor: "DOS100.inventory.armor.newName",
  gear: "DOS100.inventory.gear.newName",
  container: "DOS100.inventory.containers.newName",
};

// Item types acquired through the XP acquisition dialog when dropped onto
// the sheet: each carries its own system.xpCost.
const XP_ACQUIRED_ITEM_TYPES = new Set(["ability", "race", "soldierType"]);

const PRIMARY_TABS: ApplicationTabConfig[] = [
  { id: "dashboard", label: "DOS100.pc.nav.primary.dashboard" },
  { id: "record", label: "DOS100.pc.nav.primary.record" },
  { id: "combat", label: "DOS100.pc.nav.primary.combat" },
  { id: "medical", label: "DOS100.pc.nav.primary.medical" },
  { id: "inventory", label: "DOS100.pc.nav.primary.inventory" },
  { id: "features", label: "DOS100.pc.nav.primary.features" },
  { id: "skills", label: "DOS100.pc.nav.primary.skills" },
  { id: "spells", label: "DOS100.pc.nav.primary.spells" },
  { id: "effects", label: "DOS100.pc.nav.primary.effects" },
  { id: "settings", label: "DOS100.pc.nav.primary.settings" },
];

const RECORD_TABS: ApplicationTabConfig[] = [
  { id: "basics", label: "DOS100.pc.nav.record.basics" },
  { id: "xp", label: "DOS100.pc.nav.record.xp" },
  { id: "finances", label: "DOS100.pc.nav.record.finances" },
  { id: "biography", label: "DOS100.pc.nav.record.biography" },
  { id: "notes", label: "DOS100.pc.nav.record.notes" },
];

// The controls that only change what the sheet shows, or open something to
// read: all a user who may view but not edit the Actor can use.
const VIEW_ACTIONS: ReadonlySet<string> = new Set([
  "tab",
  "toggleCombatExpanded",
  "toggleContainerExpanded",
  "toggleEmbeddedExpanded",
  "focusEmbedded",
  "toggleLedgerOrder",
  "editItem",
  "validateActor",
]);

export class PcActorSheet extends Dos100ActorSheet {
  // Every pin/toggle/select change re-renders the whole body part, so the
  // tab content containers' scroll positions must be carried across it.
  static override PARTS = {
    body: {
      template: "systems/100dos/templates/actors/pc.hbs",
      scrollable: [".primary-tab-content", ".record-tab-content"],
    },
  };

  static override DEFAULT_OPTIONS = {
    actions: {
      useQuickItem: PcActorSheet.prototype.onUseQuickItem,
      rollAttack: PcActorSheet.prototype.onUseItemAction,
      useItemAction: PcActorSheet.prototype.onUseItemAction,
      togglePinnedSkill: PcActorSheet.prototype.onTogglePinnedSkill,
      createSkill: PcActorSheet.prototype.onCreateSkill,
      editSkill: PcActorSheet.prototype.onEditSkill,
      togglePinnedEducation: PcActorSheet.prototype.onTogglePinnedEducation,
      createEducation: PcActorSheet.prototype.onCreateEducation,
      editEducation: PcActorSheet.prototype.onEditEducation,
      deleteEducation: PcActorSheet.prototype.onDeleteEducation,
      toggleStatus: PcActorSheet.prototype.onToggleStatus,
      toggleItemPinned: PcActorSheet.prototype.onToggleItemPinned,
      toggleEffectActive: PcActorSheet.prototype.onToggleItemActive,
      createOwnedItem: PcActorSheet.prototype.onCreateOwnedItem,
      toggleItemCarried: PcActorSheet.prototype.onToggleItemCarried,
      toggleItemEquipped: PcActorSheet.prototype.onToggleItemEquipped,
      editItem: PcActorSheet.prototype.onEditItem,
      duplicateItem: PcActorSheet.prototype.onDuplicateItem,
      deleteItem: PcActorSheet.prototype.onDeleteItem,
      toggleContainerExpanded: PcActorSheet.prototype.onToggleContainerExpanded,
      createEffect: PcActorSheet.prototype.onCreateEffect,
      adjustQuantity: PcActorSheet.prototype.onAdjustQuantity,
      addLedgerTransaction: PcActorSheet.prototype.onAddLedgerTransaction,
      deleteLedgerTransaction: PcActorSheet.prototype.onDeleteLedgerTransaction,
      toggleLedgerOrder: PcActorSheet.prototype.onToggleLedgerOrder,
      rest: PcActorSheet.prototype.onRest,
      refreshEnergyShields: PcActorSheet.prototype.onRefreshEnergyShields,
      manageEnergyShields: PcActorSheet.prototype.onManageEnergyShields,
      xpOperation: PcActorSheet.prototype.onXpOperation,
      acquireLanguage: PcActorSheet.prototype.onAcquireLanguage,
      removeLanguage: PcActorSheet.prototype.onRemoveLanguage,
      purchaseWeaponTraining: PcActorSheet.prototype.onPurchaseWeaponTraining,
      refundWeaponTraining: PcActorSheet.prototype.onRefundWeaponTraining,
      purchaseFactionTraining: PcActorSheet.prototype.onPurchaseFactionTraining,
      refundFactionTraining: PcActorSheet.prototype.onRefundFactionTraining,
      validateActor: PcActorSheet.prototype.onValidateActor,
      configureMovement: PcActorSheet.prototype.onConfigureMovement,
      toggleCombatExpanded: PcActorSheet.prototype.onToggleCombatExpanded,
      equipWeapon: PcActorSheet.prototype.onEquipWeapon,
      unequipWeapon: PcActorSheet.prototype.onUnequipWeapon,
      openWorkbench: PcActorSheet.prototype.onOpenWorkbench,
      ejectMagazine: PcActorSheet.prototype.onEjectMagazine,
      installMagazine: PcActorSheet.prototype.onInstallMagazine,
      swapMagazine: PcActorSheet.prototype.onSwapMagazine,
      topUpMagazine: PcActorSheet.prototype.onTopUpMagazine,
      unloadMagazine: PcActorSheet.prototype.onUnloadMagazine,
      drainMagazine: PcActorSheet.prototype.onDrainMagazine,
      rechargeMagazine: PcActorSheet.prototype.onRechargeMagazine,
      fitArmor: PcActorSheet.prototype.onFitArmor,
      selectPrimaryShield: PcActorSheet.prototype.onSelectPrimaryShield,
      markDead: PcActorSheet.prototype.onMarkDead,
      reviveActor: PcActorSheet.prototype.onReviveActor,
      dismissDeathPrompt: PcActorSheet.prototype.onDismissDeathPrompt,
      postItemDescription: PcActorSheet.prototype.onPostItemDescription,
      postRecordDescription: PcActorSheet.prototype.onPostRecordDescription,
      rollTest: PcActorSheet.prototype.onRollTest,
      rollInitiative: PcActorSheet.prototype.onRollInitiative,
      addEmbedded: PcActorSheet.prototype.onAddEmbedded,
      editEmbedded: PcActorSheet.prototype.onEditEmbedded,
      removeEmbedded: PcActorSheet.prototype.onRemoveEmbedded,
      clearEmbeddedGroup: PcActorSheet.prototype.onClearEmbeddedGroup,
      toggleEmbeddedExpanded: PcActorSheet.prototype.onToggleEmbeddedExpanded,
      focusEmbedded: PcActorSheet.prototype.onFocusEmbedded,
    },
  };

  // ── Tests ─────────────────────────────────────────────────────────────

  // Quick rolls in progress from this sheet, by entry: a second Shift +
  // Click while the first is still posting rolls nothing.
  private readonly quickTesting = new Set<string>();

  // A Characteristic, Skill or Education value (and the Dashboard's pinned
  // Skills and Educations): Click opens the Test dialog, Shift + Click
  // rolls one Test at once with fresh defaults. One delegated action, so a
  // rerender never adds a second handler.
  private async onRollTest(event: PointerEvent, target: HTMLElement): Promise<void> {
    const entry = testEntryFrom(target.dataset);
    if (!entry) return;
    const speaker = { actor: this.actor, token: this.token };
    if (!event.shiftKey) {
      void TestDialog.open(speaker, entry);
      return;
    }
    const key = testEntryKey(entry);
    if (this.quickTesting.has(key)) return;
    this.quickTesting.add(key);
    try {
      await quickTest(speaker, entry);
    } finally {
      this.quickTesting.delete(key);
    }
  }

  // The Dashboard's Initiative: one roll at once, straight to chat. A second
  // click while the first is still posting rolls nothing.
  private async onRollInitiative(): Promise<void> {
    if (this.quickTesting.has("initiative")) return;
    this.quickTesting.add("initiative");
    try {
      await rollInitiative({ actor: this.actor, token: this.token });
    } finally {
      this.quickTesting.delete("initiative");
    }
  }

  // ── Sharing descriptions in chat ──────────────────────────────────────

  // Posts in progress from this sheet, by source, so a second activation
  // while the first is still being written can't post the same thing twice.
  private readonly posting = new Set<string>();

  private async postDescription(key: string, source: ItemCardSource | null, relativeTo: object | null): Promise<void> {
    if (!source || this.posting.has(key)) return;
    this.posting.add(key);
    try {
      await postItemCard(source, { actor: this.actor, token: this.token }, relativeTo);
    } finally {
      this.posting.delete(key);
    }
  }

  // An Item's image, wherever the sheet shows one: the Item as it is now,
  // whatever its state (inactive, unequipped, stored, granted, depleted).
  private async onPostItemDescription(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = target.dataset.itemId ? this.actor.items.get(target.dataset.itemId) : undefined;
    if (item) await this.postDescription(`item:${item.id}`, itemCardSourceFromItem(item), item);
  }

  // A Skill's or Education's book button: the Actor's own record, which
  // needs no Item behind it.
  private async onPostRecordDescription(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const { recordKind: kind, identifier } = target.dataset;
    if (!isRecordKind(kind) || !identifier) return;
    const records = kind === "skill" ? this.system.skills : this.system.educations;
    await this.postDescription(`${kind}:${identifier}`, itemCardSourceFromRecord(kind, identifier, records), null);
  }

  // ── Combat ────────────────────────────────────────────────────────────

  // Which Weapons, Body Locations and lists Combat shows expanded: view
  // state of this open sheet, not stored, so it survives re-renders.
  private readonly combatExpanded = new Set<string>();

  private async onToggleCombatExpanded(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const key = target.dataset.expandKey;
    if (!key) return;
    if (!this.combatExpanded.delete(key)) this.combatExpanded.add(key);
    await this.render();
  }

  // Equipping from Combat is the Inventory's own toggle: the same field and
  // rules, no Combat-only state. A stored Weapon's control is disabled.
  private async onEquipWeapon(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.setEquipped(target.dataset.itemId, true);
  }

  private async onUnequipWeapon(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.setEquipped(target.dataset.itemId, false);
  }

  private async setEquipped(itemId: string | undefined, equipped: boolean): Promise<void> {
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (!item || item.type !== "weapon") return;
    if ((item.system as { equipped: boolean }).equipped !== equipped) await item.update({ "system.equipped": equipped });
  }

  private onOpenWorkbench(_event: PointerEvent, target: HTMLElement): void {
    const item = target.dataset.itemId ? this.actor.items.get(target.dataset.itemId) : undefined;
    if (item) void AmmunitionWorkbench.open(item as Dos100Item);
  }

  // Magazine operations, planned against the live inventory when they run,
  // through the same executor (and undo) as the Workbench. Two kinds:
  //
  // Installation (Install, Swap, Eject) carries the Magazine the Weapon
  // showed installed (data-installed-id, empty for none): if the Weapon
  // holds another when it's planned or committed, the operation is refused
  // as stale and the sheet re-renders, rather than acting on a Magazine the
  // user didn't see (planForInstalled).
  private async installationOperation(target: HTMLElement, key: string, planner: (view: InventoryView, weaponId: string, magazineId: string) => PlanResult): Promise<void> {
    const { weaponId, magazineId, installedId } = target.dataset;
    const weapon = weaponId ? this.actor.items.get(weaponId) : undefined;
    if (!weapon || !magazineId || installedId === undefined) return;
    const shown = installedId === "" ? null : installedId;
    const result = await runInventoryOperation(this.actor, `${game.i18n.localize(key)}: ${displayName(weapon)}`, (view) =>
      planForInstalled(view, weapon.id, shown, () => planner(view, weapon.id, magazineId)),
    );
    if (!result.ok && result.error.reason === "stale") void this.render();
  }

  // Contents (Top-Up, Unload, Drain, Recharge) name the Magazine alone: no
  // Weapon's link is consulted, so a change to what a Weapon holds can't
  // retarget it. The planner refuses an installed Magazine's rounds, and a
  // spare's plan expects it still a spare at commit (contentsBlocker).
  private async contentsOperation(target: HTMLElement, key: string, planner: (view: InventoryView, magazineId: string) => PlanResult): Promise<void> {
    const magazine = target.dataset.magazineId ? this.actor.items.get(target.dataset.magazineId) : undefined;
    if (!magazine || magazine.type !== "magazine") return;
    const result = await runInventoryOperation(this.actor, `${game.i18n.localize(key)}: ${displayName(magazine)}`, (view) => planner(view, magazine.id));
    if (!result.ok && (result.error.reason === "stale" || result.error.reason === "contentsInstalled")) void this.render();
  }

  private async onEjectMagazine(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.installationOperation(target, "DOS100.workbench.eject", (view, weaponId) => planEject(view, weaponId));
  }

  private async onInstallMagazine(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.installationOperation(target, "DOS100.workbench.install", (view, weaponId, magazineId) => planInstall(view, weaponId, magazineId));
  }

  // One plan, never an eject and an install submitted separately.
  private async onSwapMagazine(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.installationOperation(target, "DOS100.workbench.swap", (view, weaponId, magazineId) => planSwap(view, weaponId, magazineId));
  }

  private async onTopUpMagazine(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.contentsOperation(target, "DOS100.workbench.topUp", planTopUp);
  }

  private async onUnloadMagazine(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.contentsOperation(target, "DOS100.workbench.unload", planUnload);
  }

  private async onDrainMagazine(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.contentsOperation(target, "DOS100.workbench.drain", planDrain);
  }

  private async onRechargeMagazine(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.contentsOperation(target, "DOS100.workbench.recharge", (view, magazineId) => planRecharge(view, magazineId));
  }

  // Armor Fitting, written only if nothing it changes changed meanwhile
  // (armorFittingUpdate, against the live Actor); automatic removes the
  // explicit assignment. One object per Armor, so several of its regions
  // set or removed together all land.
  private fittingContext(): FittingContext {
    const derivation = this.derivation;
    return armorFittingContext(derivation.composition.anatomy, derivation.collection.equippedArmor, this.system.armorAssignments, derivation.damageResistance, i18nFormat);
  }

  private async onFitArmor(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const result = await ArmorFittingDialog.prompt(this.fittingContext());
    if (!result || result.changes.length === 0) return;
    const update = armorFittingUpdate(result.openedFor, this.fittingContext(), result.changes);
    if (!update) {
      ui.notifications?.warn(game.i18n.localize("DOS100.combat.fitting.stale"));
      return;
    }
    const data: Record<string, unknown> = {};
    for (const [armorId, regions] of Object.entries(update)) {
      data[`system.armorAssignments.${result.openedFor}.${armorId}`] = Object.fromEntries(
        Object.entries(regions).map(([regionId, locationId]) => [regionId, locationId ?? new foundry.data.operators.ForcedDeletion()]),
      );
    }
    await this.actor.update(data);
  }

  private async onSelectPrimaryShield(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const itemId = target.dataset.itemId;
    if (itemId) reportShieldOperation(await selectPrimaryEnergyShield(this.actor, itemId));
  }

  // Combat's Integrity and Delay: one field of one source, expecting the
  // primary and the value shown (the coordinated shield write).
  private async _onCombatShieldChange(input: HTMLInputElement): Promise<void> {
    const itemId = input.dataset.itemId;
    const field = input.dataset.combatShield;
    if (!itemId || (field !== "integrity" && field !== "remainingDelay")) return;
    const shownPrimary = input.closest<HTMLElement>("[data-shown-primary]")?.dataset.shownPrimary || null;
    const to = input.value.trim() === "" ? Number.NaN : Number(input.value);
    const result = await manageEnergyShields(this.actor, { shownPrimary, primary: null, edits: [{ itemId, field, from: Number(input.dataset.shown), to }] });
    reportShieldOperation(result);
    if (result !== "applied") void this.render();
  }

  // A Weapon's current Breakpoints, within 0 and its maximum.
  private async _onBreakpointsChange(input: HTMLInputElement): Promise<void> {
    const item = input.dataset.weaponBreakpoints ? this.actor.items.get(input.dataset.weaponBreakpoints) : undefined;
    const breakpoints = (item?.system as { breakpoints?: Breakpoints } | undefined)?.breakpoints;
    const value = Number(input.value);
    if (!item || !breakpoints || input.value.trim() === "" || !Number.isInteger(value)) {
      void this.render();
      return;
    }
    await item.update({ "system.breakpoints.value": Math.min(breakpoints.max, Math.max(0, value)) });
  }

  // The Movement Mode, from the Dashboard's or Combat's selector.
  private async _onMovementModeChange(select: HTMLSelectElement): Promise<void> {
    if (select.value !== this.system.movement.mode) await this.actor.update({ "system.movement.mode": select.value });
  }

  // Settings: the read-only diagnostics view (actor-validation-dialog.ts).
  private onValidateActor(_event: PointerEvent, _target: HTMLElement): void {
    void ActorValidationDialog.open(this.actor as Dos100Actor);
  }

  // Settings: one movement group's formulas and availability, in one
  // update (the Actor corrects a current mode it removes). The update is
  // planned against the group as the dialog opened it: if the group
  // changed since in a way the save would undo, nothing is written and the
  // user reopens it. Two saves landing at the very same moment aren't
  // serialized (an accepted alpha limit).
  private async onConfigureMovement(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const group = target.dataset.movementGroup as MovementGroup | undefined;
    if (!group || !MOVEMENT_GROUPS.includes(group)) return;
    const opened = movementGroupSnapshot(movementGroupContext(this.system.movement, group));
    const update = await MovementConfigDialog.prompt(this.system.movement, group, this.actor.name ?? "");
    if (!update || Object.keys(update).length === 0) return;
    const current = movementGroupSnapshot(movementGroupContext(this.system.movement, group));
    if (movementGroupConflict(opened, current, update, group)) {
      ui.notifications?.warn(game.i18n.localize("DOS100.pc.settings.movement.stale"));
      return;
    }
    await this.actor.update(update);
  }

  // An advancement or upgrade purchase or refund from Basics (see
  // xp-operation-flow.ts): the count and its ledger entry in one update.
  private async onXpOperation(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const { xpKind: kind, xpId: id, xpDirection: direction } = target.dataset;
    if (direction !== "purchase" && direction !== "refund") return;
    if (kind === "characteristic" && CHARACTERISTIC_IDS.includes(id as CharacteristicId)) {
      await runXpOperation(this.actor, { kind, id: id as CharacteristicId, direction });
    } else if (kind === "mythic" && MYTHIC_CHARACTERISTIC_IDS.includes(id as MythicCharacteristicId)) {
      await runXpOperation(this.actor, { kind, id: id as MythicCharacteristicId, direction });
    } else if (kind === "wounds" || kind === "luck") {
      await runXpOperation(this.actor, { kind, direction });
    }
  }

  // A new Language under a fresh stable key; its name and the amount paid
  // are asked in the dialog.
  private async onAcquireLanguage(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    await runXpOperation(this.actor, { kind: "language", direction: "purchase", key: foundry.utils.randomID(), language: { name: "", xpCost: STANDARD_LANGUAGE_COST } });
  }

  private async onRemoveLanguage(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const key = target.dataset.languageKey;
    if (key) await runXpOperation(this.actor, { kind: "language", direction: "refund", key });
  }

  // Combat's Training sections: purchases and refunds through the same
  // coordinated operation as Languages.
  private async onPurchaseWeaponTraining(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    await runWeaponTrainingPurchase(this.actor);
  }

  private async onRefundWeaponTraining(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.trainingId;
    if (isWeaponTrainingId(id)) await runXpOperation(this.actor, { kind: "weaponTraining", direction: "refund", id });
  }

  // A new Faction Training under a fresh stable key; its name and cost
  // are asked in the dialog, with no standard price.
  private async onPurchaseFactionTraining(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    await runXpOperation(this.actor, { kind: "factionTraining", direction: "purchase", key: foundry.utils.randomID(), training: { name: "", xpCost: 0 } });
  }

  private async onRefundFactionTraining(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const key = target.dataset.trainingKey;
    if (key) await runXpOperation(this.actor, { kind: "factionTraining", direction: "refund", key });
  }

  // The Dashboard's Rest (rest.ts): one day's recovery, chosen in a
  // dialog and applied once on confirmation; Cancel writes nothing. The
  // amounts and sources are read again after the dialog closes, so the
  // recovery follows the Actor as it is then.
  private async onRest(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const amounts = () => {
      const statistics = this.derivation.medical.statistics;
      return { natural: statistics.naturalHealing.value, assisted: statistics.assistedHealing.value };
    };
    const choice = await RestDialog.prompt(amounts(), this.actor.name ?? "");
    if (!choice) return;
    const wounds = this.system.wounds;
    const healed = healedWounds(wounds.value, wounds.max, amounts()[choice.healing]);
    if (healed !== wounds.value) await this.actor.update({ "system.wounds.value": healed });
    if (choice.restoreActions) {
      const updates = Array.from(this.actor.items).flatMap((item) => {
        const changes = (item as Dos100Item).rechargeUpdates("day");
        return changes === null ? [] : [{ _id: item.id, ...changes }];
      });
      if (updates.length > 0) await this.actor.updateEmbeddedDocuments("Item", updates);
    }
    // Which sources recharge (a positive Rate) is decided in the shield
    // lane, from the Actor as it is at its turn.
    if (choice.rechargeShields) reportShieldOperation(await restEnergyShields(this.actor));
  }

  // The manual Energy Shield refresh: one Actor update; nothing else.
  private async onRefreshEnergyShields(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    reportShieldOperation(await refreshEnergyShields(this.actor));
  }

  // Adjusts the sources the user edited and the primary, if they changed
  // it, in one update checked against what the dialog showed.
  private async onManageEnergyShields(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const request = await EnergyShieldSourcesDialog.prompt(this.derivation.energyShields);
    if (request) reportShieldOperation(await manageEnergyShields(this.actor, request));
  }

  // The primary's Integrity on the Dashboard: this field alone, expecting
  // the source to still be the primary and to hold the value shown.
  private async _onShieldIntegrityChange(input: HTMLInputElement): Promise<void> {
    const itemId = input.dataset.shieldIntegrity;
    const from = Number(input.dataset.shown);
    const to = input.value.trim() === "" ? Number.NaN : Number(input.value);
    if (!itemId) return;
    const result = await adjustPrimaryIntegrity(this.actor, itemId, from, to);
    reportShieldOperation(result);
    // Show the stored value again after anything but a write (which
    // re-renders the sheet anyway).
    if (result !== "applied") void this.render();
  }

  // TODO: `spellSources` has no tabs yet. It is an extension point for a
  // future dynamic secondary group (one tab per spell grant source),
  // populated later by overriding `_getTabsConfig` for that group. No tabs
  // or content exist for it yet.
  static override TABS = {
    primary: { initial: "dashboard", tabs: PRIMARY_TABS },
    record: { initial: "basics", tabs: RECORD_TABS },
    spellSources: { tabs: [] },
  };

  // Which Containers the Inventory shows expanded: view state of this open
  // sheet, not stored.
  private readonly expandedContainers = new Set<string>();

  // Expands or collapses a Container in the Inventory.
  private async onToggleContainerExpanded(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.itemId;
    if (!id) return;
    if (!this.expandedContainers.delete(id)) this.expandedContainers.add(id);
    await this.render();
  }

  // Only ever registered for "pc" Actors (see index.ts), so the PC schema's
  // shape is guaranteed.
  private get system(): PcSystem {
    return this.actor.system as PcSystem;
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const movementModeOptions = this.movementModeOptions();
    const pinnedSkills = this.pinnedSkills();
    const pinnedEducations = this.pinnedEducations();
    // Every per-type table reads from the preparation's one alphabetized
    // bucketing of the owned Items (actor.derivation), and every status
    // list from this one palette, rather than each re-scanning the Actor
    // on every render.
    const derivation = this.derivation;
    const items = this.itemsByType(derivation);
    const effects = this.effectRowsByGroup(items.get("effect") ?? []);
    const statuses = this.statusButtonRows();
    const physical = derivation.collection.physical;
    const rootItems = rootInventoryItems(physical, derivation.collection.graph);
    return {
      ...(await super._prepareContext(options)),
      sheetId: this.id,
      tabs: {
        primary: this._prepareTabs("primary"),
        record: this._prepareTabs("record"),
      },
      hasSpells: this.hasSpells(),
      compositionSelectors: COMPOSITION_SELECTOR_TYPES.map((type) => this.compositionSelector(items, type)),
      // An Effect's click behavior differs from an ordinary Item's (toggles
      // `active` rather than invoking an Action) — see onUseQuickItem below.
      quickUseItems: quickUseRows(derivation.collection, (key, data) => game.i18n.format(key, data)),
      // What the preparation couldn't use or decide, as one compact line on
      // the Dashboard with the details in its tooltip.
      derivationNotices: derivationNotices(
        derivation.diagnostics,
        (id) => derivation.collection.itemsById.get(id)?.name,
        (key, data) => game.i18n.format(key, data),
      ),
      pinnedSkills,
      pinnedEducations,
      hasNoPinnedSkillsOrEducations: pinnedSkills.length === 0 && pinnedEducations.length === 0,
      statuses,
      activeStatuses: this.activeStatusRows(statuses),
      linkedEffects: effects.linked,
      permanentEffects: effects.permanent,
      temporaryEffects: effects.temporary,
      activeEffects: effects.active,
      templateItems: this.itemActionsRows(items, "template"),
      abilityItems: this.itemActionsRows(items, "ability"),
      traitItems: this.itemActionsRows(items, "trait"),
      // Inventory's type tables list only what isn't stored in a Container;
      // stored Items are reached through the Containers section's hierarchy.
      armorItems: armorRows(rootItems),
      gearItems: gearRows(rootItems),
      weaponItems: weaponRows(rootItems),
      ammunitionItems: ammunitionRows(rootItems),
      magazineItems: magazineRows(rootItems),
      containerItems: containerInventoryRows(physical, this.expandedContainers, derivation.containment),
      encumbranceBands: this.encumbranceBands(),
      // Render context, not persisted data: which movement modes this Actor
      // currently has available. "land" (system.movement.base) is always
      // available; the alternate modes are only offered when their schema
      // field is populated rather than null.
      movementModeOptions,
      hasAlternateMovementModes: movementModeOptions.length > 1,
      hasMythicCharacteristics: this.hasMythicCharacteristics(),
      // Null while nothing protects the Actor (the table isn't shown).
      energyShields: shieldDashboard(derivation.energyShields),
      combat: combatContext(
        {
          collection: derivation.collection,
          attacks: derivation.attacks,
          weapons: derivation.weapons,
          damageResistance: derivation.damageResistance,
          energyShields: derivation.energyShields,
          weaponTrainings: this.system.weaponTrainings as WeaponTrainings,
          factionTrainings: this.system.factionTrainings as FactionTrainings,
          unfinished: unfinishedUses(this.actor),
          expanded: this.combatExpanded,
        },
        { format: i18nFormat, number: localizeNumber },
      ),
      medical: this.medicalContext(derivation, items.get("effect") ?? []),
      basics: basicsContext(this.system, {
        races: this.ownedComposition(items, "race"),
        soldierTypes: this.ownedComposition(items, "soldierType"),
      }),
      basicsSenses: basicsSenses(derivation.senses, derivation.collection.selectedSense, i18nFormat),
      basicsDefenses: basicsDefenses(derivation.defenses, i18nFormat),
      // Basics' and Combat's Size breakdown: the base and its source, then signed steps.
      sizeTooltipRows: sizeTooltipRows(this.system.size, {
        localize: (key) => game.i18n.localize(key),
        format: (key, data) => game.i18n.format(key, data),
        signed: (value) => (value > 0 ? `+${localizeNumber(value)}` : localizeNumber(value)),
      }),
      xpLedger: orderedLedger(this.xpLedger(), this.ledgerOrder.xp),
      financesLedger: orderedLedger(this.financesLedger(), this.ledgerOrder.finances),
      ledgerOrder: Object.fromEntries(
        LEDGER_KINDS.map((kind) => {
          const order = this.ledgerOrder[kind];
          return [kind, { order, ...ledgerOrderIndicator(order), tooltip: game.i18n.localize(`DOS100.ledger.order.${order}`) }];
        }),
      ),
      skillRows: this.skillRows(),
      skillTrainingOptions: this.skillTrainingOptions(),
      educationRows: this.educationRows(),
      educationTrainingOptions: this.educationTrainingOptions(),
      settings: settingsContext(this.system, derivation.diagnostics, {
        worldVisionAutomation: worldVisionAutomation(),
        problem: (detail) => game.i18n.format("DOS100.pc.settings.formulas.problem", { detail }),
      }),
    };
  }

  // Render context, not persisted data: each row's stored recordedBy User ID
  // resolves to that User's current display name (never persisting the name
  // itself — a renamed User must not require rewriting every row it
  // recorded), and realTime formats to a display string for the
  // Game Date hover tooltip. worldTime needs no equivalent resolution here —
  // it's rendered directly via the existing localizeNumber helper, the
  // simplest available representation until a calendar system exists.
  private xpLedger(): XpLedgerRow[] {
    const xp = this.system.xp;
    return xp.ledger.map((item) => ({
      ...item,
      recordedByName:
        (item.recordedBy !== null ? game.users.get(item.recordedBy)?.name : undefined) ??
        game.i18n.localize("DOS100.xp.ledger.unknownRecorder"),
      realTimeDisplay: new Date(item.realTime).toLocaleString(game.i18n.lang),
    }));
  }

  // Render context, not persisted data — see xpLedger() above for the same
  // recordedBy/realTime resolution rationale. Finances stays its own
  // standalone concept rather than an alias of the XP ledger, so this is a
  // separate method with the same shape rather than a shared abstraction
  // over two schema types that happen to currently look alike.
  private financesLedger(): FinanceLedgerRow[] {
    const finances = this.system.finances;
    return finances.ledger.map((item) => ({
      ...item,
      recordedByName:
        (item.recordedBy !== null ? game.users.get(item.recordedBy)?.name : undefined) ??
        game.i18n.localize("DOS100.finances.ledger.unknownRecorder"),
      realTimeDisplay: new Date(item.realTime).toLocaleString(game.i18n.lang),
    }));
  }

  // Render context, not persisted data: whether the Mythic Characteristics
  // table should be shown at all: whenever the character has any Mythic
  // Characteristic, even at 0 (a real value). Absent axes (null) read as a
  // dash in the table, never as a phantom +0.
  private hasMythicCharacteristics(): boolean {
    return Object.values(this.system.mythicCharacteristics).some((axis) => axis !== null);
  }

  // Render context, not persisted data: pinned Actor Skills, alphabetized —
  // rendered as their own stacked cluster in the Dashboard's "Pinned Skills
  // & Educations" section, not merged/interleaved with pinnedEducations()
  // below (see dashboard.hbs). Derived from system.skills (see skill.ts)
  // rather than embedded Items.
  private pinnedSkills(): { identifier: string; name: string }[] {
    return Object.entries(this.system.skills)
      .filter(([, skill]) => skill.pinned)
      .map(([identifier, skill]) => ({ identifier, name: skill.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // Render context, not persisted data — see pinnedSkills() above for the
  // same rationale (own alphabetized cluster, not merged with Skills).
  // Derived from system.educations (see education.ts) rather than embedded
  // Items.
  private pinnedEducations(): { identifier: string; name: string }[] {
    return Object.entries(this.system.educations)
      .filter(([, education]) => education.pinned)
      .map(([identifier, education]) => ({ identifier, name: education.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // Render context, not persisted data: each row's Characteristic <select>
  // options are built from that Skill's own `characteristics` list only
  // (never all ten), and rows are sorted alphabetically by name — Array#sort
  // is stable, so same-named rows keep their original system.skills
  // iteration order. No persisted ordering exists yet.
  private skillRows(): SkillRow[] {
    const skills = this.system.skills;
    return Object.entries(skills)
      .map(([identifier, skill]) => ({
        ...skill,
        identifier,
        characteristicOptions: skill.characteristics.map((id) => ({
          value: id,
          label: game.i18n.localize(`DOS100.characteristic.${id}.abbr`),
        })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // Render context, not persisted data: the fixed Training enum's options
  // are the same for every row, unlike each Skill's own characteristicOptions
  // — computed once here rather than per row.
  private skillTrainingOptions(): { value: SkillTraining; label: string }[] {
    return SKILL_TRAININGS.map((training) => ({
      value: training,
      label: game.i18n.localize(`DOS100.skills.training.${training}`),
    }));
  }

  // Render context, not persisted data: each row's Characteristic/Skill
  // <select> options are derived from the Education's own stored
  // characteristics and skills snapshot, never from actor.system.skills —
  // so the selector displays correctly even for Skills the Actor doesn't
  // possess. Rows are sorted alphabetically by name.
  private educationRows(): EducationRow[] {
    const educations = this.system.educations;
    return Object.entries(educations)
      .map(([identifier, education]) => ({
        ...education,
        identifier,
        targetOptions: [
          ...education.characteristics.map((id) => ({
            value: id as EducationTarget,
            label: game.i18n.localize(`DOS100.characteristic.${id}.abbr`),
          })),
          ...education.skills.map((skill) => ({
            value: skill.identifier as EducationTarget,
            label: skill.name,
          })),
        ],
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // Render context, not persisted data: the fixed Training enum's options
  // are the same for every row — computed once here rather than per row.
  private educationTrainingOptions(): { value: EducationTraining; label: string }[] {
    return EDUCATION_TRAININGS.map((training) => ({
      value: training,
      label: game.i18n.localize(`DOS100.educations.training.${training}`),
    }));
  }

  // The full sheet-facing status palette, in STATUS_IDS order, each
  // flagged active via Actor#statuses — a live Set Foundry derives from
  // this Actor's embedded ActiveEffects. CONFIG.statusEffects (built from
  // the same STATUS_IDS list, see status.ts) is the img source, so the
  // palette and Token HUD never disagree. Core's Dead, kept in that
  // registry, isn't ours: Medical shows it (death.ts).
  private statusButtonRows(): StatusButtonRow[] {
    const imgById = new Map(CONFIG.statusEffects.map((status) => [status.id, status.img]));
    return STATUS_IDS.map((id) => ({
      id,
      label: game.i18n.localize(`DOS100.status.${id}`),
      img: imgById.get(id) ?? "",
      active: this.actor.statuses.has(id),
    }));
  }

  // The Dashboard's informational subset of the status palette: the
  // statuses the Actor has, each with every source supplying it (a manual
  // toggle, a Medical control, each granting Effect) and that source's own
  // remaining time, so two Effects granting one Status show both.
  private activeStatusRows(statuses: StatusButtonRow[]): ActiveStatusRow[] {
    const sources = (this.actor as Dos100Actor).statusSources();
    return statuses
      .filter((status) => status.active)
      .map(({ id, label, img }) => ({ id, label, img, sources: (sources.get(id) ?? []).map((source) => this.statusSourceRow(source)) }));
  }

  private statusSourceRow(source: StatusSource): ActiveStatusSourceRow {
    const label =
      source.kind === "control"
        ? game.i18n.localize(`DOS100.medical.${source.control}.state.${source.state}`)
        : source.kind === "manual"
          ? game.i18n.localize("DOS100.status.source.manual")
          : source.label;
    return { kind: source.kind, label, itemId: source.kind === "item" ? source.itemId : null, remaining: source.remaining };
  }

  // The (already alphabetized) Effect Items split into their lifecycle
  // groups, plus the Dashboard's currently-active subset across all groups
  // — one pass over the Effects rather than one scan per table.
  // `active` lists the Effects that are effectively active: on, and not
  // held off by an inactive granting Item.
  private effectRowsByGroup(effects: Dos100Item[]): Record<
    "linked" | "permanent" | "temporary" | "active",
    ItemActionsRow[]
  > {
    const rows: Record<"linked" | "permanent" | "temporary" | "active", ItemActionsRow[]> = {
      linked: [],
      permanent: [],
      temporary: [],
      active: [],
    };
    for (const item of effects) {
      const ownership = item.effectOwnership ?? "permanent";
      const row = { ...this.itemActionsRow(item), ends: ownership === "temporary" };
      rows[ownership].push(row);
      if (row.effective) rows.active.push(row);
    }
    return rows;
  }

  // The preparation that this render presents. A PC is always prepared
  // before its sheet renders.
  private get derivation(): PcDerivation {
    const derivation = (this.actor as Dos100Actor).derivation;
    if (!derivation) throw new Error(`${this.actor.name} has not been prepared.`);
    return derivation;
  }

  // The documents of the preparation's alphabetized type buckets, shared
  // by every page that groups owned Items into per-type tables (Features,
  // Effects). Each is a lookup by id, not a scan.
  private itemsByType(derivation: PcDerivation): Map<string, Dos100Item[]> {
    const buckets = new Map<string, Dos100Item[]>();
    for (const [type, views] of derivation.collection.itemsByType) {
      buckets.set(type, views.flatMap((view) => (this.actor.items.get(view.id) as Dos100Item | undefined) ?? []));
    }
    return buckets;
  }

  // Render context, not persisted data: one Dashboard selector for an
  // exclusive composition type. Its options are the Actor's owned Items of
  // that type (already alphabetized), and its selection is whichever of
  // them is active — there is no separate selected-Item reference.
  private compositionSelector(items: Map<string, Dos100Item[]>, type: CompositionSelectorType): CompositionSelector {
    const owned = items.get(type) ?? [];
    const selectedId = selectedItemId(
      owned.map((item) => ({ id: item.id, type: item.type, active: (item.system as { active?: boolean }).active === true })),
      type,
    );
    const selected = owned.find((item) => item.id === selectedId) ?? null;
    return {
      type,
      label: game.i18n.localize(`DOS100.pc.dashboard.identity.${type}.label`),
      noneLabel: game.i18n.localize(`DOS100.pc.dashboard.identity.${type}.none`),
      addLabel: game.i18n.localize(`DOS100.pc.dashboard.identity.${type}.add`),
      options: owned.map((item) => ({ value: item.id, label: item.name })),
      selectedId: selectedId ?? "",
      selectedImg: selected?.img ?? null,
      selectedName: selected?.name ?? null,
    };
  }

  // The owned Items of a composition type, alphabetized, for Basics.
  private ownedComposition(items: Map<string, Dos100Item[]>, type: CompositionSelectorType) {
    return (items.get(type) ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      img: item.img,
      active: (item.system as { active?: boolean }).active === true,
    }));
  }

  // Alphabetized rows for an Actions-bearing Item type — the Features
  // page's Template/Ability/Trait tables.
  private itemActionsRows(items: Map<string, Dos100Item[]>, type: string): ItemActionsRow[] {
    return (items.get(type) ?? []).map((item) => this.itemActionsRow(item));
  }

  // Reduces one Item's Actions structure to what an Actions-bearing table
  // row needs to display — shared by Effects' tables, the Dashboard's
  // Active Effect Items list, and Features' tables. Template rows go
  // through here too, but Templates carry no
  // Actions of their own (their linked children do), so they read as none.
  private itemActionsRow(item: Dos100Item): ItemActionsRow {
    const actions = (item.system as { actions?: Actions }).actions;
    const state = { effective: this.derivation.collection.contributing.has(item.id), heldOffBy: item.heldOffBy?.name ?? null };
    if (!actions) return { item, use: null, uses: null, ...state };
    const hasActions = Object.keys(actions.items).length > 0;
    const uses =
      hasActions && actions.uses.per !== "unlimited"
        ? { value: actions.uses.value, max: usesMaximum(actions.uses, item.usesScope) }
        : null;
    return { item, use: rowUse(actions.items), uses, ...state };
  }

  // Render context, not persisted data: whether a spellcasting subsystem
  // has been populated onto this Actor. TODO: system.spells stays null for
  // the entire MVP (see pc.ts) — there is no spellcasting subsystem to gate
  // yet, only the field this check reads. Also drives _getTabsConfig()
  // below, so the Spells tab and its panel are consistently absent
  // together.
  private hasSpells(): boolean {
    return this.system.spells !== null;
  }

  override _getTabsConfig(group: string): ApplicationTabsConfiguration | null {
    const config = super._getTabsConfig(group);
    if (group !== "primary" || config === null || this.hasSpells()) return config;
    return { ...config, tabs: config.tabs.filter((tab) => tab.id !== "spells") };
  }

  // Render context, not persisted data: each sequential load bar's fill
  // percentage for the Actor's currently active movement track (base for
  // land/climb/burrow, swim, or fly) — see encumbranceBands() in
  // encumbrance.ts for the calculation itself.
  private encumbranceBands(): EncumbranceBand[] {
    return encumbranceBands(this.system.encumbrance, this.system.movement.effectiveMode);
  }

  private movementModeOptions(): { value: MovementMode; label: string }[] {
    return availableMovementModes(this.system.movement).map((mode) => ({ value: mode, label: game.i18n.localize(`DOS100.movement.modes.${mode}`) }));
  }

  // The core tab-click handler toggles the "active" CSS class on tab
  // controls and panels directly, without a full re-render, but it only
  // maintains `aria-pressed` on <button> elements rather than the
  // `aria-selected`/`tabindex` pair the tab pattern needs. Keep relying on
  // the core mechanism for state and DOM updates, and layer the missing
  // accessibility bookkeeping on top of it.
  override _onClickTab(event: PointerEvent): void {
    super._onClickTab(event);
    const group = (event.target as HTMLElement).dataset.group;
    if (group) this.syncTabAccessibility(group);
  }

  override async _onFirstRender(context: Record<string, unknown>, options: Record<string, unknown>): Promise<void> {
    await super._onFirstRender(context, options);
    this.element.addEventListener("keydown", (event) => this.onTabListKeyDown(event));
  }

  private syncTabAccessibility(group: string): void {
    const controls = Array.from(this.element.querySelectorAll<HTMLElement>(`[role="tab"][data-group="${group}"]`));
    for (const control of controls) {
      const active = control.classList.contains("active");
      control.setAttribute("aria-selected", String(active));
      control.tabIndex = active ? 0 : -1;
    }
  }

  // The core tab action only handles activation clicks; it does not provide
  // the Arrow/Home/End roving-focus behavior the tab pattern expects, so
  // that gap is filled here. Activation itself needs no separate handling:
  // Enter/Space on a focused <button> already dispatches a native click,
  // which the existing "tab" action handler picks up.
  private onTabListKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const control = target?.closest<HTMLElement>('[role="tab"]');
    if (!control) return;
    const tabList = control.closest<HTMLElement>('[role="tablist"]');
    if (!tabList) return;

    const controls = Array.from(tabList.querySelectorAll<HTMLElement>('[role="tab"]'));
    const index = controls.indexOf(control);
    let next: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowRight":
        next = controls[(index + 1) % controls.length];
        break;
      case "ArrowLeft":
        next = controls[(index - 1 + controls.length) % controls.length];
        break;
      case "Home":
        next = controls[0];
        break;
      case "End":
        next = controls[controls.length - 1];
        break;
      default:
        return;
    }
    event.preventDefault();
    next?.focus();
  }

  // One named Action, from a Combat Attack row or an Item row's Use
  // Actions control: the same Action use as every other entry point.
  private async onUseItemAction(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = target.dataset.itemId ? this.actor.items.get(target.dataset.itemId) : undefined;
    const actionId = target.dataset.actionId ?? (item ? await chooseAction(item) : null);
    if (item && actionId) await (item as Dos100Item).useAction(actionId);
  }

  // A pinned Effect's quick-use click toggles `active` rather than
  // invoking an Action. Any other Item uses its one usable Action, or the
  // one chosen among several.
  private async onUseQuickItem(event: PointerEvent, target: HTMLElement): Promise<void> {
    const itemId = target.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (!item) return;

    if (item.type === "effect") {
      // On, but shown as unavailable: a click must not switch it off unseen.
      const holder = (item as Dos100Item).heldOffBy;
      if (holder) {
        ui.notifications?.warn(`${item.name}: ${game.i18n.format("DOS100.item.heldOff", { name: holder.name })}`);
        return;
      }
      const active = (item.system as EffectData).active;
      await item.update({ "system.active": !active });
      return;
    }

    const actionId = await chooseAction(item);
    if (!actionId) return;
    await (item as Dos100Item).useAction(actionId);
  }

  // Core disables every button of a sheet its user may only view, the tabs
  // among them. Those that write nothing stay usable: without them a viewer
  // never leaves the Dashboard. Basics' selection radios belong to no form,
  // so core misses them.
  override _toggleDisabled(disabled: boolean): void {
    super._toggleDisabled(disabled);
    for (const radio of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[type=radio][data-composition-select]"))) radio.disabled = disabled;
    for (const button of Array.from(this.element.querySelectorAll<HTMLButtonElement>(".window-content button[data-action]"))) {
      if (VIEW_ACTIONS.has(button.dataset.action!)) button.disabled = false;
    }
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    // An icon says nothing to someone who doesn't know it: every icon
    // button's own name is its tooltip, unless it has more to say (core
    // shows aria-label for an empty data-tooltip).
    for (const button of Array.from(this.element.querySelectorAll<HTMLElement>(".icon-button[aria-label]:not([data-tooltip], [data-tooltip-html])"))) button.dataset.tooltip = "";
    // A followed concern lands on its group or record.
    if (this.embeddedFocus) {
      const row = this.element.querySelector<HTMLElement>(`#${CSS.escape(`${this.id}-embedded-${this.embeddedFocus}`)}`);
      this.embeddedFocus = null;
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    }
    // Medical's controls (and the resources it shares with the Dashboard)
    // write one value each, never through the sheet's form.
    for (const control of Array.from(this.element.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-medical-field]"))) {
      control.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onMedicalFieldChange(control);
      });
    }
    for (const select of Array.from(this.element.querySelectorAll<HTMLSelectElement>("select[data-medical-control]"))) {
      select.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onMedicalControlChange(select);
      });
    }
    for (const control of Array.from(this.element.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-body-field]"))) {
      control.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onBodyFieldChange(control);
      });
    }
    for (const input of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[data-shield-integrity]"))) {
      input.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onShieldIntegrityChange(input);
      });
    }
    for (const input of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[data-combat-shield]"))) {
      input.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onCombatShieldChange(input);
      });
    }
    for (const input of Array.from(this.element.querySelectorAll<HTMLInputElement>("input[data-weapon-breakpoints]"))) {
      input.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onBreakpointsChange(input);
      });
    }
    for (const select of Array.from(this.element.querySelectorAll<HTMLSelectElement>("select[data-movement-mode]"))) {
      select.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onMovementModeChange(select);
      });
    }
    // The sensory mode: one selectable Sense, or ordinary vision.
    for (const select of Array.from(this.element.querySelectorAll<HTMLSelectElement>("select[data-sense-select]"))) {
      select.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        const [itemId, senseId] = select.value.split(".");
        void selectSense(this.actor, itemId && senseId ? { itemId, senseId } : null).then((applied) => {
          if (!applied) {
            ui.notifications?.warn(game.i18n.localize("DOS100.sense.basics.selectionStale"));
            void this.render();
          }
        });
      });
    }
    // The Dashboard's selectors and Basics' radios set the same selection.
    for (const control of Array.from(this.element.querySelectorAll<HTMLSelectElement | HTMLInputElement>("[data-composition-select]"))) {
      control.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        if (control instanceof HTMLInputElement && !control.checked) return;
        void this._onCompositionSelect(control);
      });
    }
    for (const select of Array.from(
      this.element.querySelectorAll<HTMLSelectElement>("select[name^='system.skills.'][name$='.training']"),
    )) {
      select.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onSkillTrainingChange(select);
      });
    }
    for (const select of Array.from(
      this.element.querySelectorAll<HTMLSelectElement>("select[name^='system.educations.'][name$='.training']"),
    )) {
      select.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void this._onEducationTrainingChange(select);
      });
    }
  }

  private async _onSkillTrainingChange(select: HTMLSelectElement): Promise<void> {
    const match = /^system\.skills\.(.+)\.training$/.exec(select.name);
    if (!match) return;
    const identifier = match[1];
    const skills = this.system.skills;
    const skill = skills[identifier];
    if (!skill) return;
    const previous = skill.training;
    const next = select.value as SkillTraining;
    if (previous === next) return;

    const result = await SkillTrainingChangeDialog.prompt({
      skillName: skill.name,
      previous,
      next,
      cost: skill.cost,
    });

    if (result.action === "cancel") {
      select.value = previous;
      return;
    }

    if (result.action === "record") {
      const prevLabel = game.i18n.localize(`DOS100.skills.training.${previous}`);
      const nextLabel = game.i18n.localize(`DOS100.skills.training.${next}`);
      const isRefund = SKILL_TRAININGS.indexOf(next) < SKILL_TRAININGS.indexOf(previous);
      // The training and its entry in one write, on the executor, if the
      // training is still the one the user changed from.
      const path = `skills.${identifier}.training`;
      const landed = await recordXp(
        this.actor,
        { type: isRefund ? "refund" : "purchase", description: `${skill.name}: ${prevLabel} → ${nextLabel}`, value: result.xpAmount },
        { set: { [path]: next }, expect: [{ on: "source", path, value: previous }] },
      );
      if (!landed) await this.render();
      return;
    }
    await this.actor.update({ [`system.skills.${identifier}.training`]: next });
  }

  private async _onEducationTrainingChange(select: HTMLSelectElement): Promise<void> {
    const match = /^system\.educations\.(.+)\.training$/.exec(select.name);
    if (!match) return;
    const identifier = match[1];
    const educations = this.system.educations;
    const education = educations[identifier];
    if (!education) return;
    const previous = education.training;
    const next = select.value as EducationTraining;
    if (previous === next) return;

    const result = await EducationXpDialog.promptTrainingChange(
      education.name,
      previous,
      next,
      education.cost,
    );

    if (result.action === "cancel") {
      select.value = previous;
      return;
    }

    if (result.action === "record") {
      const isRefund = previous === "plus10" && next === "plus5";
      const prevLabel = game.i18n.localize(`DOS100.educations.training.${previous}`);
      const nextLabel = game.i18n.localize(`DOS100.educations.training.${next}`);
      const path = `educations.${identifier}.training`;
      const landed = await recordXp(
        this.actor,
        { type: isRefund ? "refund" : "purchase", description: `${education.name}: ${prevLabel} → ${nextLabel}`, value: result.xpAmount },
        { set: { [path]: next }, expect: [{ on: "source", path, value: previous }] },
      );
      if (!landed) await this.render();
      return;
    }
    await this.actor.update({ [`system.educations.${identifier}.training`]: next });
  }

  // Each ledger's display order (ledger-view.ts): view state of this open
  // sheet, oldest first (as recorded) until toggled.
  private readonly ledgerOrder: Record<LedgerKind, LedgerOrder> = { xp: "oldest", finances: "oldest" };

  private async onToggleLedgerOrder(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const kind = target.dataset.ledger;
    if (!isLedgerKind(kind)) return;
    this.ledgerOrder[kind] = nextLedgerOrder(this.ledgerOrder[kind]);
    await this.render();
  }

  // A ledger plan through the executor (ledger-commit.ts), reporting a
  // refusal; the summary follows on the next preparation.
  private async submitLedger(plan: LedgerPlan): Promise<void> {
    const outcome = await submitLedgerPlan(this.actor, plan);
    if (!outcome.ok) ui.notifications?.error(game.i18n.format("DOS100.ledger.failed", { detail: outcome.error.detail ?? outcome.error.reason }));
  }

  // A row's Delete: the transaction with that id (never a displayed
  // position), removed from the ledger as stored at the executor's turn,
  // in the Actor's queue with every XP append. An id already gone is a
  // no-op.
  private async onDeleteLedgerTransaction(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const kind = target.dataset.ledger;
    const id = target.dataset.entryId;
    if (!isLedgerKind(kind) || !id) return;
    await this.submitLedger({ op: "delete", kind, id });
  }

  // A manual ledger entry (an XP reward, a purchase made outside the
  // sheet's own prompts, income): recorded with its recorder and time.
  // The summary fields follow on the next preparation.
  private async onAddLedgerTransaction(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const kind = target.dataset.ledger;
    if (kind !== "xp" && kind !== "finances") return;
    const types = kind === "xp" ? EXPERIENCE_TRANSACTION_TYPES : FINANCE_TRANSACTION_TYPES;
    const result = await LedgerTransactionDialog.prompt(kind, types);
    if (result.action === "cancel") return;
    const { type, description, value } = result.transaction;
    if (kind === "xp") {
      // Through the executor, so it never races a purchase's append.
      await recordXp(this.actor, { type: type as ExperienceTransactionType, description, value });
      return;
    }
    const entry: FinanceLedgerItem = {
      id: foundry.utils.randomID(),
      type: type as FinanceTransactionType,
      description,
      value,
      recordedBy: game.user?.id ?? null,
      worldTime: null,
      realTime: Date.now(),
    };
    // Also through the executor, so it never races a deletion.
    await this.submitLedger({ op: "append", kind: "finances", entry });
  }

  private async onTogglePinnedSkill(event: PointerEvent, target: HTMLElement): Promise<void> {
    const identifier = target.dataset.identifier;
    if (!identifier) return;
    const skill = this.system.skills[identifier];
    if (!skill) return;
    await this.actor.update({ [`system.skills.${identifier}.pinned`]: !skill.pinned });
  }

  private async onCreateSkill(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const result = await ActorSkillDialog.promptCreate();
    if (result.action === "cancel") return;
    const { definition } = result;
    const skills = this.system.skills;
    if (definition.identifier in skills) {
      ui.notifications?.warn(
        game.i18n.format("DOS100.actorSkill.notification.identifierCollision", { identifier: definition.identifier }),
      );
      return;
    }
    await this.actor.update({ [`system.skills.${definition.identifier}`]: createActorSkillRecord(definition) });
  }

  private async onEditSkill(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const identifier = target.dataset.identifier;
    if (!identifier) return;
    const skills = this.system.skills;
    const skill = skills[identifier];
    if (!skill) return;

    const result = await ActorSkillDialog.promptEdit(identifier, {
      name: skill.name,
      difficulty: skill.difficulty,
      type: skill.type,
      characteristics: skill.characteristics,
      description: skill.description,
      cost: skill.cost,
    });
    if (result.action === "cancel") return;

    const { definition } = result;

    if (definition.identifier === identifier) {
      await this.actor.update({
        [`system.skills.${identifier}.name`]: definition.name,
        [`system.skills.${identifier}.difficulty`]: definition.difficulty,
        [`system.skills.${identifier}.type`]: definition.type,
        [`system.skills.${identifier}.characteristics`]: definition.characteristics,
        [`system.skills.${identifier}.cost`]: definition.cost,
      });
    } else {
      if (definition.identifier in skills) {
        ui.notifications?.warn(
          game.i18n.format("DOS100.actorSkill.notification.identifierCollision", { identifier: definition.identifier }),
        );
        return;
      }
      const updatedSkill: ActorSkill = {
        ...skill,
        name: definition.name,
        difficulty: definition.difficulty,
        type: [...definition.type],
        characteristics: [...definition.characteristics],
        cost: { ...definition.cost },
      };
      await this.actor.update({
        [`system.skills.${definition.identifier}`]: updatedSkill,
        [`system.skills.${identifier}`]: new foundry.data.operators.ForcedDeletion(),
      });
    }
  }

  private async onToggleStatus(event: PointerEvent, target: HTMLElement): Promise<void> {
    const statusId = target.dataset.statusId;
    if (!statusId) return;
    // The button's pressed state is the Status's effective membership:
    // pressing a pressed one clears its manual sources (Item grants stay).
    await this.actor.toggleStatusEffect(statusId, { active: target.getAttribute("aria-pressed") !== "true" });
  }

  // Shared by any Item-type row with an Actions.pinned control — currently
  // just Effect rows. Binds to `system.actions.pinned`, not a new
  // Effect-specific `pinned` field.
  private async onToggleItemPinned(event: PointerEvent, target: HTMLElement): Promise<void> {
    const itemId = target.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (!item) return;
    const pinned = (item.system as { actions?: Actions }).actions?.pinned;
    if (pinned === undefined) return;
    await item.update({ "system.actions.pinned": !pinned });
  }

  // The Effects rows' Active toggle (Medical and Effects tabs). Toggling
  // a Race or Soldier Type on still deactivates its siblings — that is
  // enforced by the Item itself (Dos100Item#_enforceExclusiveActivation).
  private async onToggleItemActive(event: PointerEvent, target: HTMLElement): Promise<void> {
    const itemId = target.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (!item) return;
    const active = (item.system as { active?: boolean }).active;
    if (active === undefined) return;
    await item.update({ "system.active": !active });
  }

  // An Add control for a composition Item type: creates a blank Item of
  // that type on this Actor (no XP — nothing is being acquired from a
  // source with a cost) and opens its sheet for authoring. A new Race or
  // Soldier Type starts active, so it also becomes the selection.
  private async onCreateOwnedItem(event: PointerEvent, target: HTMLElement): Promise<void> {
    const type = target.dataset.type;
    const nameKey = type ? CREATABLE_ITEM_NAMES[type] : undefined;
    if (!type || !nameKey) return;
    const [created] = await this.actor.createEmbeddedDocuments("Item", [
      { name: game.i18n.localize(nameKey), type },
    ]);
    created?.sheet?.render(true);
  }

  // A Dashboard selector or Basics radio change: one batched update that
  // leaves the chosen Item as the only active one of its type ("" = None
  // deactivates all). Nothing is created, deleted, or charged — switching
  // between owned Items is never a new acquisition.
  private async _onCompositionSelect(select: HTMLSelectElement | HTMLInputElement): Promise<void> {
    const type = select.dataset.compositionSelect;
    if (!type || !EXCLUSIVE_ITEM_TYPES.has(type)) return;
    const candidates = Array.from(this.actor.items).map((item) => ({
      id: item.id,
      type: item.type,
      active: (item.system as { active?: boolean }).active === true,
    }));
    const updates = exclusiveActivationUpdates(candidates, type, select.value || null);
    if (updates.length) await this.actor.updateEmbeddedDocuments("Item", updates);
  }

  // Shared by any inventory Item's Carried/Equipped checkbox — Armor, Gear,
  // and Ammunition all carry these two booleans identically.
  private async onToggleItemCarried(event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.toggleItemBoolean(target.dataset.itemId, "carried");
  }

  private async onToggleItemEquipped(event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.toggleItemBoolean(target.dataset.itemId, "equipped");
  }

  private async toggleItemBoolean(itemId: string | undefined, field: "carried" | "equipped"): Promise<void> {
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (!item) return;
    const value = (item.system as Record<string, unknown>)[field];
    if (typeof value !== "boolean") return;
    await item.update({ [`system.${field}`]: !value });
  }

  // Shared by any Item-type row's Edit/Duplicate/Delete controls — Effects
  // and Features both use these, and nothing here is specific to either.
  private onEditItem(event: PointerEvent, target: HTMLElement): void {
    const itemId = target.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    item?.sheet?.render(true);
  }

  // A duplicate never duplicates owned ammunition: a Magazine copy starts
  // empty, and a Weapon copy reconciles its own Magazine link (a copied
  // internal-storage Weapon gets a fresh, empty internal Magazine). Nor
  // does it share the original's children or parent: it is independent.
  private async onDuplicateItem(event: PointerEvent, target: HTMLElement): Promise<void> {
    const itemId = target.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (!item) return;
    // A populated Container duplicates whole, contents and all, as
    // independent copies beside the original (see duplicateTree).
    if (item.type === "container" && hasTreeToCopy(item)) {
      await duplicateTree(item);
      return;
    }
    const copyName = game.i18n.format("DOCUMENT.CopyOf", { name: item.name });
    await this.actor.createEmbeddedDocuments("Item", [duplicateData(item.type, item.toObject() as Record<string, unknown>, copyName, item.uuid, game.system.id)]);
  }

  // Says first what else a deletion takes with it (see deleteItem).
  private async onDeleteItem(event: PointerEvent, target: HTMLElement): Promise<void> {
    const itemId = target.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (item) await deleteItem(item);
  }

  // Ammunition's quantity, or a stack's (see adjustItemQuantity).
  private async onAdjustQuantity(event: PointerEvent, target: HTMLElement): Promise<void> {
    const itemId = target.dataset.itemId;
    const delta = Number(target.dataset.delta);
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (item) await adjustItemQuantity(this.actor, item.id, delta, `${game.i18n.localize("DOS100.physical.quantity")}: ${displayName(item)}`);
  }

  // The Container a drop is aimed at: a Container row (or a row inside
  // one) names its Container, the rest of the Inventory names the root
  // (""). Undefined outside the Inventory.
  private dropContainerId(event: DragEvent): string | null | undefined {
    const zone = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-drop-container]");
    if (!zone) return undefined;
    return zone.dataset.dropContainer || null;
  }

  // A physical Item dropped on the sheet. From this Actor: dropped into a
  // Container (or onto the Inventory, out of one) it moves there, keeping
  // everything about it; otherwise core sorts it. From anywhere else
  // (another Actor, the world, a compendium): it is copied with everything
  // stored or installed in it, as new independent Items with fresh ids and
  // remapped links (see copyTree), at the Container it was dropped on. A
  // locked internal Magazine can't be dropped on its own.
  private async _onDropPhysical(event: DragEvent, item: Item): Promise<Item | null> {
    const containerId = this.dropContainerId(event);
    if (item.parent?.uuid === this.actor.uuid) {
      const current = (item.system as { containerId?: string | null }).containerId ?? null;
      if (containerId === undefined || containerId === current) return super._onDropItem(event, item);
      await moveToContainer(item, containerId);
      return null;
    }
    const holder = item.type === "magazine" ? (item as Dos100Item).holdingWeapon : null;
    if (holder && (holder.system as { ammunition: WeaponAmmunition }).ammunition.type === "internal") {
      ui.notifications?.warn(game.i18n.localize("DOS100.magazine.errors.copyInternal"));
      return null;
    }
    return placeDroppedItem(item, { kind: "actor", actor: this.actor }, containerId ?? null);
  }

  // Hooks in below core's _onDrop, so its dropActorSheetData hook still
  // fires. XP-costed Items (Abilities, Races, Soldier Types), Skills, and
  // Educations get their own acquisition flows; everything else — and any
  // drop the core path must own (a non-owner's drop, or an Item already on
  // this Actor, which core treats as a sort rather than a copy, so
  // re-dropping an owned Race never charges XP again) — goes through super.
  override async _onDropItem(event: DragEvent, item: Item): Promise<Item | null> {
    if (this.actor.isOwner && PHYSICAL_ITEM_TYPES.has(item.type)) return this._onDropPhysical(event, item);
    if (!this.actor.isOwner || item.parent?.uuid === this.actor.uuid) return super._onDropItem(event, item);
    if (XP_ACQUIRED_ITEM_TYPES.has(item.type)) {
      await this._onDropXpItem(item as Dos100Item);
      return null;
    }
    switch (item.type) {
      case "skill":
        await this._onDropSkill(item);
        return null;
      case "education":
        await this._onDropEducation(item);
        return null;
      case "language":
      case "factionTraining":
        await this._onDropAcquisitionStamp(item);
        return null;
      default:
        return super._onDropItem(event, item);
    }
  }

  // A Language or Faction Training Stamp acquires its record immediately
  // (see acquisition-stamp.ts): the Stamp's name, its cost as the editable
  // default, and no embedded Item. The same operation as acquiring one by
  // hand, so the record is the same.
  private async _onDropAcquisitionStamp(source: Item): Promise<void> {
    if (!isAcquisitionStampType(source.type)) return;
    const name = source.name ?? "";
    const xpCost = stampCost(source.type, source.system);
    const key = foundry.utils.randomID();
    await runXpOperation(
      this.actor,
      source.type === "language"
        ? { kind: "language", direction: "purchase", key, language: { name, xpCost } }
        : { kind: "factionTraining", direction: "purchase", key, training: { name, xpCost } },
    );
  }

  // The acquisition flow for any XP-costed Item: the dialog is answered
  // before anything is written, so Cancel leaves no Item, no child
  // documents, and no ledger entry behind. An acquired Race or Soldier
  // Type is created active — acquiring one is choosing it — and the Item
  // deactivates any previously active one of its type on creation. Its
  // grants (child Traits) are created by the Item's own _onCreate; one
  // acquired from another Actor brings none of that Actor's links.
  private async _onDropXpItem(source: Dos100Item): Promise<void> {
    const result = await AbilityAcquisitionDialog.prompt(source);
    if (result.action === "cancel") return;
    const data = independentItemCopy(source.toObject(), game.system.id);
    if (EXCLUSIVE_ITEM_TYPES.has(source.type)) foundry.utils.setProperty(data, "system.active", true);
    const [created] = await this.actor.createEmbeddedDocuments("Item", [data]);
    if (!created || result.action === "skip") return;
    // The Item is its own document; its entry is appended on the executor.
    await recordXp(this.actor, {
      type: "purchase",
      description: `${source.name} (${game.i18n.localize(`TYPES.Item.${source.type}`)})`,
      value: result.xpCost,
    });
  }

  private async _onDropSkill(source: Item): Promise<void> {
    const sys = source.system as SkillData;
    const identifier = sys.identifier;
    if (!identifier) {
      ui.notifications?.warn(game.i18n.localize("DOS100.actorSkill.notification.noIdentifier"));
      return;
    }
    const identifierProblem = identifierProblemMessage(identifier);
    if (identifierProblem !== null) {
      ui.notifications?.warn(identifierProblem);
      return;
    }
    const skills = this.system.skills;
    if (identifier in skills) {
      ui.notifications?.warn(
        game.i18n.format("DOS100.actorSkill.notification.identifierCollision", { identifier }),
      );
      return;
    }
    const definition: ActorSkillDefinition = {
      name: source.name ?? "",
      difficulty: sys.difficulty,
      type: [...sys.kinds],
      characteristics: [...sys.characteristics],
      description: sys.description,
      cost: { ...sys.cost },
      identifier,
    };
    await this.actor.update({ [`system.skills.${identifier}`]: createActorSkillRecord(definition) });
  }

  private async _onDropEducation(source: Item): Promise<void> {
    const sys = source.system as EducationData;
    const identifier = sys.identifier;
    if (!identifier) {
      ui.notifications?.warn(game.i18n.localize("DOS100.actorEducation.notification.noIdentifier"));
      return;
    }
    const identifierProblem = identifierProblemMessage(identifier);
    if (identifierProblem !== null) {
      ui.notifications?.warn(identifierProblem);
      return;
    }
    const educations = this.system.educations;
    if (identifier in educations) {
      ui.notifications?.warn(
        game.i18n.format("DOS100.actorEducation.notification.identifierCollision", { identifier }),
      );
      return;
    }

    const xpResult = await EducationXpDialog.promptAcquire(source.name ?? "", sys.cost);
    if (xpResult.action === "cancel") return;

    const definition: EducationDefinition = {
      name: source.name ?? "",
      identifier,
      difficulty: sys.difficulty,
      characteristics: [...sys.characteristics],
      skills: sys.skills.map(s => ({ identifier: s.identifier, name: s.name })),
      description: sys.description,
      cost: { plus5: sys.cost.plus5, plus10: sys.cost.plus10 },
    };
    const record = createActorEducationFromDefinition(definition);
    if (xpResult.action === "record") {
      const plus5Label = game.i18n.localize("DOS100.educations.training.plus5");
      const path = `educations.${identifier}`;
      await recordXp(
        this.actor,
        { type: "purchase", description: `${source.name ?? ""}: ${plus5Label}`, value: xpResult.xpAmount },
        { set: { [path]: record as unknown as Record<string, unknown> }, expect: [{ on: "source", path, value: undefined }] },
      );
      return;
    }
    await this.actor.update({ [`system.educations.${identifier}`]: record });
  }

  private async onTogglePinnedEducation(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const identifier = target.dataset.identifier;
    if (!identifier) return;
    const education = this.system.educations[identifier];
    if (!education) return;
    await this.actor.update({ [`system.educations.${identifier}.pinned`]: !education.pinned });
  }

  private async onCreateEducation(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const result = await ActorEducationDialog.promptCreate();
    if (result.action === "cancel") return;
    const { definition } = result;
    const educations = this.system.educations;
    if (definition.identifier in educations) {
      ui.notifications?.warn(
        game.i18n.format("DOS100.actorEducation.notification.identifierCollision", { identifier: definition.identifier }),
      );
      return;
    }
    await this.actor.update({
      [`system.educations.${definition.identifier}`]: createActorEducationFromDefinition(definition),
    });
  }

  private async onEditEducation(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const identifier = target.dataset.identifier;
    if (!identifier) return;
    const educations = this.system.educations;
    const education = educations[identifier];
    if (!education) return;

    const result = await ActorEducationDialog.promptEdit(identifier, {
      name: education.name,
      difficulty: education.difficulty,
      characteristics: education.characteristics,
      skills: education.skills,
      description: education.description,
      cost: education.cost,
    });
    if (result.action === "cancel") return;

    const { definition } = result;

    if (definition.identifier === identifier) {
      await this.actor.update({
        [`system.educations.${identifier}.name`]: definition.name,
        [`system.educations.${identifier}.difficulty`]: definition.difficulty,
        [`system.educations.${identifier}.characteristics`]: definition.characteristics,
        [`system.educations.${identifier}.skills`]: definition.skills,
        [`system.educations.${identifier}.cost`]: definition.cost,
      });
    } else {
      if (definition.identifier in educations) {
        ui.notifications?.warn(
          game.i18n.format("DOS100.actorEducation.notification.identifierCollision", { identifier: definition.identifier }),
        );
        return;
      }
      const updatedEducation: ActorEducation = {
        ...education,
        name: definition.name,
        difficulty: definition.difficulty,
        characteristics: [...definition.characteristics],
        skills: definition.skills.map(s => ({ identifier: s.identifier, name: s.name })),
        cost: { plus5: definition.cost.plus5, plus10: definition.cost.plus10 },
      };
      await this.actor.update({
        [`system.educations.${definition.identifier}`]: updatedEducation,
        [`system.educations.${identifier}`]: new foundry.data.operators.ForcedDeletion(),
      });
    }
  }

  private async onDeleteEducation(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const identifier = target.dataset.identifier;
    if (!identifier) return;
    const education = this.system.educations[identifier];
    if (!education) return;

    const result = await EducationDeleteDialog.prompt({
      educationName: education.name,
      training: education.training,
      cost: education.cost,
    });
    if (result.action === "cancel") return;

    if (result.action === "refundAndDelete") {
      const trainingLabel = game.i18n.localize(`DOS100.educations.training.${education.training}`);
      // Refunded only if it's still there at the training the refund was
      // decided on.
      await recordXp(
        this.actor,
        {
          type: "refund",
          description: game.i18n.format("DOS100.educations.ledger.removed", { name: education.name, training: trainingLabel }),
          value: result.xpAmount,
        },
        { remove: [`educations.${identifier}`], expect: [{ on: "source", path: `educations.${identifier}.training`, value: education.training }] },
      );
      return;
    }
    await this.actor.update({ [`system.educations.${identifier}`]: new foundry.data.operators.ForcedDeletion() });
  }

  // Permanent/Temporary Effects each get their own manual Add control —
  // the group determines the created Effect's initial deleteOnExpire,
  // which is what actually drives its table placement on the next render
  // (effect-ownership.ts). Medical's Add makes a medical Effect (a
  // permanent one, like any other until authored otherwise), active, since
  // it records something happening, and opens it for authoring.
  private async onCreateEffect(event: PointerEvent, target: HTMLElement): Promise<void> {
    const group = target.dataset.group;
    if (group === "medical") {
      const [created] = await this.actor.createEmbeddedDocuments("Item", [
        { name: game.i18n.localize("DOS100.medical.effects.newName"), type: "effect", system: { active: true, medical: { enabled: true } } },
      ]);
      created?.sheet?.render(true);
      return;
    }
    if (group !== "permanent" && group !== "temporary") return;
    await this.actor.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize("DOS100.effects.table.newEffectName"),
        type: "effect",
        system: { deleteOnExpire: group === "temporary" },
      },
    ]);
  }

  // ── Medical ───────────────────────────────────────────────────────────

  private medicalContext(derivation: PcDerivation, effects: Dos100Item[]): MedicalContext {
    const system = this.system;
    const grants: Record<ControlStatusId, string[]> = { bleedingOut: [], unconscious: [], choking: [] };
    for (const [status, sources] of (this.actor as Dos100Actor).statusSources()) {
      if (!isControlStatus(status)) continue;
      grants[status] = sources.flatMap((source) => (source.kind === "item" ? [source.label] : []));
    }
    const contributing = derivation.collection.contributing;
    return medicalContext(
      {
        medical: system.medical,
        stage: derivation.medical,
        wounds: system.wounds,
        fatigue: system.fatigue,
        bodyState: system.bodyState,
        anatomy: derivation.composition.anatomy,
        effects: effects
          .filter((item) => isMedicalEffect(item.system as EffectData))
          .map((item) => {
            const data = item.system as EffectData;
            return {
              id: item.id,
              name: item.name,
              img: item.img,
              active: data.active,
              ends: item.effectOwnership === "temporary",
              effective: contributing.has(item.id),
              urgent: data.medical.urgent,
              treatment: data.medical.treatment,
              location: data.medical.location,
              duration: data.duration,
              scope: item.usesScope,
            };
          }),
        grants,
        death: {
          dead: this.actor.statuses.has(deadStatusId()),
          pending: this.isEditable ? pendingDeathCauses(this.actor.uuid) : [],
          editable: this.isEditable,
        },
        embedded: system.embedded,
        embeddedExpanded: this.embeddedExpanded,
      },
      { format: i18nFormat, number: localizeNumber },
    );
  }

  // Dead is the native Status and nothing more (death.ts): marking or
  // reviving changes only that, and the prompt is this client's alone.
  private async onMarkDead(): Promise<void> {
    if (this.isEditable) await (this.actor as Dos100Actor).setDead(true);
  }

  private async onReviveActor(): Promise<void> {
    if (this.isEditable) await (this.actor as Dos100Actor).setDead(false);
  }

  private onDismissDeathPrompt(): void {
    dismissDeath(this.actor.uuid);
    void this.render();
  }

  // A refused Medical edit says why and shows what is stored again.
  private refuseMedicalWrite(reason: WriteRefusal): void {
    if (reason === "invalid") ui.notifications?.warn(game.i18n.localize("DOS100.medical.errors.invalid"));
    if (reason === "stale") ui.notifications?.warn(game.i18n.localize("DOS100.medical.errors.stale"));
    void this.render();
  }

  // One resource or control field (medical-writes.ts), against the stored
  // source, so a value another window wrote since is never overwritten.
  private async _onMedicalFieldChange(control: HTMLInputElement | HTMLSelectElement): Promise<void> {
    if (!this.isEditable) return;
    const path = control.dataset.medicalField ?? "";
    const stored = foundry.utils.getProperty(this.actor.toObject(), path);
    const plan = planFieldWrite(path, control.value, control.dataset.shown ?? "", stored);
    if (!plan.ok) {
      if (plan.reason !== "unchanged") this.refuseMedicalWrite(plan.reason);
      return;
    }
    await this.actor.update(plan.update);
  }

  // A control's state, with its episode rules (Dos100Actor.setMedicalState).
  private async _onMedicalControlChange(select: HTMLSelectElement): Promise<void> {
    if (!this.isEditable) return;
    const control = select.dataset.medicalControl as "bleedout" | "consciousness" | "respiration" | undefined;
    if (control !== "bleedout" && control !== "consciousness" && control !== "respiration") return;
    const plan = planStateWrite(select.dataset.shown ?? "", this.system.medical[control].state, select.value);
    if (!plan.ok) {
      if (plan.reason !== "unchanged") this.refuseMedicalWrite(plan.reason);
      return;
    }
    await (this.actor as Dos100Actor).setMedicalState(control, select.value);
  }

  // ── Embedded objects ──────────────────────────────────────────────────

  // Which Needle groups and objects are expanded: view state of this
  // sheet, kept across re-renders.
  private readonly embeddedExpanded = new Set<string>();
  // A row to focus once the next render lands (a concern was followed).
  private embeddedFocus: string | null = null;
  // One embedded edit at a time from this sheet (a double click).
  private embeddedBusy = false;

  private get embeddedState(): EmbeddedState {
    return (this.actor.toObject().system as { embedded?: EmbeddedState }).embedded ?? emptyEmbedded();
  }

  // The current anatomy's locations, by both keys, with their labels.
  private embeddedLocations(): EmbeddedLocation[] {
    return this.medicalContext(this.derivation, []).locations.map((row) => ({ sourceItemId: row.sourceItemId, locationId: row.locationId, label: row.label }));
  }

  private async runEmbedded(plan: EmbeddedPlan): Promise<void> {
    if (this.embeddedBusy) return;
    this.embeddedBusy = true;
    try {
      const result = await submitEmbeddedPlan(this.actor, plan);
      if (!result.ok) {
        ui.notifications?.warn(game.i18n.format("DOS100.embedded.refused", { reason: game.i18n.localize(INVENTORY_ERROR_LABELS[result.error.reason]) }));
        void this.render();
      }
    } finally {
      this.embeddedBusy = false;
    }
  }

  private async embeddedDialog(editing: EmbeddedObject | null, group: string | null): Promise<EmbeddedDraft | null> {
    const state = this.embeddedState;
    const groups = needleGroups(state).map((g, index) => ({
      group: g.group,
      weapon: g.weapon,
      shooter: g.shooters.filter(Boolean).join(" / "),
      threshold: g.threshold,
      label: game.i18n.format("DOS100.embedded.groupOption", { n: localizeNumber(index + 1), weapon: g.weapon, shooters: g.shooters.map((s) => s || game.i18n.localize("DOS100.embedded.unknownSource")).join(" / "), count: localizeNumber(g.count), threshold: localizeNumber(g.threshold) }),
    }));
    const result = await EmbeddedObjectDialog.prompt({ editing, group, locations: this.embeddedLocations(), groups, validate: (draft) => draftProblems(this.embeddedState, editing ? { ...draft, group: null } : draft) });
    return result.action === "save" ? result.draft : null;
  }

  private async onAddEmbedded(_event: PointerEvent, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const draft = await this.embeddedDialog(null, target.dataset.embeddedGroup ?? null);
    if (!draft) return;
    await this.runEmbedded({ kind: "add", id: foundry.utils.randomID(), draft });
  }

  private async onEditEmbedded(_event: PointerEvent, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const id = target.dataset.embeddedId ?? "";
    const expected = this.embeddedState.objects[id];
    if (!expected) return void this.render();
    const draft = await this.embeddedDialog(expected, null);
    if (!draft) return;
    // Checked against the record as the dialog opened on it.
    await this.runEmbedded({ kind: "edit", id, expected, draft });
  }

  private async onRemoveEmbedded(_event: PointerEvent, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const id = target.dataset.embeddedId ?? "";
    const expected = this.embeddedState.objects[id];
    if (!expected) return void this.render();
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.format("DOS100.embedded.removeTitle", { name: expected.source.label }) },
      content: `<p>${foundry.utils.escapeHTML(game.i18n.localize("DOS100.embedded.removeText"))}</p>`,
      rejectClose: false,
    });
    if (confirmed) await this.runEmbedded({ kind: "remove", id, expected });
  }

  private async onClearEmbeddedGroup(_event: PointerEvent, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const group = target.dataset.embeddedGroup ?? "";
    const expectedIds = (target.dataset.embeddedIds ?? "").split(" ").filter(Boolean);
    const shown = needleGroups(this.embeddedState).find((g) => g.group === group);
    if (!shown) return void this.render();
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.format("DOS100.embedded.clearTitle", { name: shown.weapon }) },
      content: `<p>${foundry.utils.escapeHTML(game.i18n.format("DOS100.embedded.clearText", { count: localizeNumber(shown.count) }))}</p>`,
      rejectClose: false,
    });
    if (confirmed) await this.runEmbedded({ kind: "clearGroup", group, expectedIds });
  }

  private onToggleEmbeddedExpanded(_event: PointerEvent, target: HTMLElement): void {
    const key = target.dataset.embeddedKey;
    if (!key) return;
    if (this.embeddedExpanded.has(key)) this.embeddedExpanded.delete(key);
    else this.embeddedExpanded.add(key);
    void this.render();
  }

  // A concern or a location's summary opens the group or record it names
  // and moves focus to it.
  private onFocusEmbedded(_event: PointerEvent, target: HTMLElement): void {
    const key = target.dataset.embeddedKey;
    if (!key) return;
    this.embeddedExpanded.add(key);
    this.embeddedFocus = key;
    void this.render();
  }

  // One field of one Body Location, against the current anatomy.
  private async _onBodyFieldChange(control: HTMLInputElement | HTMLSelectElement): Promise<void> {
    if (!this.isEditable) return;
    const anatomy = this.derivation.composition.anatomy;
    const plan = planBodyWrite(
      { sourceItemId: anatomy?.source.itemId ?? null, locations: new Map(Object.entries(anatomy?.locations ?? {}).map(([id, location]) => [id, location.type])) },
      this.system.bodyState,
      {
        sourceItemId: control.dataset.sourceItemId ?? "",
        locationId: control.dataset.locationId ?? "",
        field: control.dataset.bodyField ?? "",
        raw: control instanceof HTMLInputElement && control.type === "checkbox" ? control.checked : control.value,
        shown: control.dataset.shown ?? "",
      },
    );
    if (!plan.ok) {
      if (plan.reason !== "unchanged") this.refuseMedicalWrite(plan.reason);
      return;
    }
    await this.actor.update(plan.update);
  }
}
