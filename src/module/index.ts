import { debug } from "./logger.js";
import { registerHandlebarsHelpers } from "./handlebars-helpers.js";
import { manageEnergyShields, registerShieldDecisionPrompt, restEnergyShields, shieldReconciliationSettled } from "./energy-shield-reconciler.js";
import { setShieldCommitBarrier } from "./energy-shield-commit.js";
import { setXpOperationBarrier, submitXpOperation } from "./xp-operation-commit.js";
import { setLedgerBarrier, submitLedgerPlan } from "./ledger-commit.js";
import { planXpOperation } from "./sheets/actors/xp-operation-flow.js";
import { Dos100ActiveEffect } from "./documents/active-effect.js";
import { registerTokenHud } from "./token-hud.js";
import { Dos100TokenDocument, registerSenseTokenRefresh, registerVisionAutomationSetting } from "./documents/token.js";
import { registerTokenVisionConfig } from "./token-vision-config.js";
// Registers the stale Sense selection's cleanup at operation end.
import { setSubmitObserver as setSenseSubmitObserver } from "./sense-selection.js";
import { EnergyShieldDecisionDialog } from "./sheets/actors/energy-shield-decision-dialog.js";
import { PcDataModel } from "./actors/pc.js";
import { Dos100Actor } from "./documents/actor.js";
import { Dos100Item } from "./documents/item.js";
import { PcActorSheet } from "./sheets/actors/pc-sheet.js";
import { NpcActorSheet } from "./sheets/actors/npc-sheet.js";
import { VehicleActorSheet } from "./sheets/actors/vehicle-sheet.js";
import { AbilityItemSheet } from "./sheets/items/ability-sheet.js";
import { EffectItemSheet } from "./sheets/items/effect-sheet.js";
import { TraitItemSheet } from "./sheets/items/trait-sheet.js";
import { ArmorItemSheet } from "./sheets/items/armor-sheet.js";
import { GearItemSheet } from "./sheets/items/gear-sheet.js";
import { AmmunitionItemSheet } from "./sheets/items/ammunition-sheet.js";
import { SkillItemSheet } from "./sheets/items/skill-sheet.js";
import { EducationItemSheet } from "./sheets/items/education-sheet.js";
import { AcquisitionStampSheet } from "./sheets/items/acquisition-stamp-sheet.js";
import { FactionTrainingStampDataModel, LanguageStampDataModel } from "./items/acquisition-stamp-models.js";
import { TemplateItemSheet } from "./sheets/items/template-sheet.js";
import { RaceItemSheet } from "./sheets/items/race-sheet.js";
import { SoldierTypeItemSheet } from "./sheets/items/soldier-type-sheet.js";
import { AbilityDataModel } from "./items/ability.js";
import { EffectDataModel } from "./items/effect.js";
import { TraitDataModel } from "./items/trait.js";
import { ArmorDataModel } from "./items/armor.js";
import { GearDataModel } from "./items/gear.js";
import { AmmunitionDataModel } from "./items/ammunition.js";
import { WeaponDataModel } from "./items/weapon.js";
import { MagazineDataModel } from "./items/magazine.js";
import { ContainerDataModel } from "./items/container.js";
import { ContainerItemSheet } from "./sheets/items/container-sheet.js";
import { registerContainmentIndexFields } from "./items/item-collection.js";
import { registerContainerHooks } from "./items/container-hooks.js";
import { registerContainerCompendiums, registerContainerDirectory } from "./items/container-directory.js";
import { WeaponItemSheet } from "./sheets/items/weapon-sheet.js";
import { MagazineItemSheet } from "./sheets/items/magazine-sheet.js";
import { SkillDataModel } from "./items/skill.js";
import { EducationDataModel } from "./items/education.js";
import { TemplateDataModel } from "./items/template.js";
import { RaceDataModel } from "./items/race.js";
import { SoldierTypeDataModel } from "./items/soldier-type.js";
import { registerStatusEffects } from "./status.js";
import { inventoryView } from "./inventory/actor-inventory.js";
import { setCommitBarrier } from "./inventory/commit.js";
import {
  clearHistory,
  operationHistory,
  registerInventoryExecutor,
  setExecutorMode,
  setExecutorUser,
  submitPlan,
  undoLast,
} from "./inventory/executor.js";
import * as planners from "./inventory/planners.js";
import { snapshotAmmunition } from "./items/ammunition-snapshot.js";
import { copyTree, deleteContainer, duplicateTree, moveToContainer } from "./items/container-operations.js";
import { bindFocusTooltips } from "./tooltip-focus.js";
import { addCardControls, addNamedResponseControls, addResponseControls, addSupercombines, refreshOrphanedResponses, refreshSupercombines } from "./chat/card-controls.js";
import { ingestEmbeddedConsequences, submitEmbeddedPlan } from "./embedded-commit.js";

const containerOperations = { copyTree, deleteContainer, duplicateTree, moveToContainer };

// The system's public surface on `game.dos100`, for macros and tests.
// Future registries: setting profiles, change targets, formula helpers, etc.
interface Dos100System {
  inventory: {
    view: typeof inventoryView;
    submit: typeof submitPlan;
    undoLast: typeof undoLast;
    history: typeof operationHistory;
    planners: typeof planners;
    snapshot: typeof snapshotAmmunition;
    // Seams for reproducing concurrency under test; not for play.
    testing: { setExecutorMode: typeof setExecutorMode; setExecutorUser: typeof setExecutorUser; setCommitBarrier: typeof setCommitBarrier };
  };
  // Container operations, as the sheets run them (see container-operations.ts).
  containers: typeof containerOperations;
  energyShields: {
    // Resolves when this client's shield work on the Actor is done.
    settled: typeof shieldReconciliationSettled;
    // A manual adjustment, checked against what the user was shown.
    manage: typeof manageEnergyShields;
    // A Rest's recharge: positive-Rate sources only, read at its turn.
    rest: typeof restEnergyShields;
    // Seams for reproducing concurrency under test; not for play.
    testing: { setCommitBarrier: typeof setShieldCommitBarrier };
  };
  // Coordinated XP purchases and refunds (see xp-operations.ts).
  xp: {
    plan: typeof planXpOperation;
    submit: typeof submitXpOperation;
    // Seams for reproducing concurrency under test; not for play.
    testing: { setCommitBarrier: typeof setXpOperationBarrier };
  };
  // Ledger row deletion and Finance appends (see ledger-operations.ts).
  ledger: {
    submit: typeof submitLedgerPlan;
    // Seams for reproducing concurrency under test; not for play.
    testing: { setCommitBarrier: typeof setLedgerBarrier };
  };
  // The sensory mode (see sense-selection.ts).
  senses: {
    // Seams for reproducing concurrency under test; not for play.
    testing: { setSubmitObserver: typeof setSenseSubmitObserver };
  };
  // Embedded objects (see embedded-objects.ts): manual plans, and the
  // shared ingestion of confirmed Attack consequences.
  embedded: {
    submit: typeof submitEmbeddedPlan;
    ingest: typeof ingestEmbeddedConsequences;
  };
}

declare global {
  interface Game {
    dos100: Dos100System;
  }
}

Hooks.once("init", (): void => {
  registerHandlebarsHelpers();
  registerStatusEffects();

  void foundry.applications.handlebars.loadTemplates([
    "systems/100dos/templates/actors/pc/dashboard.hbs",
    "systems/100dos/templates/actors/pc/record.hbs",
    "systems/100dos/templates/actors/pc/record/basics.hbs",
    "systems/100dos/templates/actors/pc/record/xp.hbs",
    "systems/100dos/templates/actors/pc/record/advance-control.hbs",
    "systems/100dos/templates/actors/pc/record/composition-table.hbs",
    "systems/100dos/templates/actors/pc/record/finances.hbs",
    "systems/100dos/templates/actors/pc/record/biography.hbs",
    "systems/100dos/templates/actors/pc/record/notes.hbs",
    "systems/100dos/templates/actors/pc/combat.hbs",
    "systems/100dos/templates/actors/pc/combat/attack-table.hbs",
    "systems/100dos/templates/actors/pc/combat/weapon-detail.hbs",
    "systems/100dos/templates/actors/pc/combat/loaded-sequence.hbs",
    "systems/100dos/templates/shared/pill.hbs",
    "systems/100dos/templates/shared/list-editor.hbs",
    "systems/100dos/templates/shared/item-image-button.hbs",
    "systems/100dos/templates/shared/use-action-button.hbs",
    "systems/100dos/templates/shared/test-notes.hbs",
    "systems/100dos/templates/actors/pc/shared/movement.hbs",
    "systems/100dos/templates/actors/pc/shared/resources.hbs",
    "systems/100dos/templates/actors/dialogs/armor-fitting.hbs",
    "systems/100dos/templates/actors/pc/medical.hbs",
    "systems/100dos/templates/actors/pc/inventory.hbs",
    "systems/100dos/templates/actors/pc/inventory/table-simple.hbs",
    "systems/100dos/templates/actors/pc/inventory/row-simple.hbs",
    "systems/100dos/templates/actors/pc/features.hbs",
    "systems/100dos/templates/actors/pc/features/row.hbs",
    "systems/100dos/templates/actors/pc/skills.hbs",
    "systems/100dos/templates/actors/pc/spells.hbs",
    "systems/100dos/templates/actors/pc/effects.hbs",
    "systems/100dos/templates/actors/pc/effects/row.hbs",
    "systems/100dos/templates/actors/pc/settings.hbs",
    "systems/100dos/templates/items/item-header.hbs",
    "systems/100dos/templates/items/shell/description-tab.hbs",
    "systems/100dos/templates/items/shell/details-tab.hbs",
    "systems/100dos/templates/items/ability-details-fields.hbs",
    "systems/100dos/templates/items/effect-details-fields.hbs",
    "systems/100dos/templates/items/composition-details-fields.hbs",
    "systems/100dos/templates/items/shell/changes-tab.hbs",
    "systems/100dos/templates/items/shell/links-tab.hbs",
    "systems/100dos/templates/items/dialogs/tags-editor.hbs",
    "systems/100dos/templates/items/dialogs/change-editor.hbs",
    "systems/100dos/templates/items/dialogs/change-target-picker.hbs",
    "systems/100dos/templates/items/dialogs/choice-set-dialog.hbs",
    "systems/100dos/templates/items/dialogs/base-characteristics.hbs",
    "systems/100dos/templates/items/dialogs/base-mythic-characteristics.hbs",
    "systems/100dos/templates/items/dialogs/body-location.hbs",
    "systems/100dos/templates/items/dialogs/body-location-fields.hbs",
    "systems/100dos/templates/items/dialogs/armor-protection.hbs",
    "systems/100dos/templates/items/dialogs/energy-shield-grant.hbs",
    "systems/100dos/templates/items/shell/energy-shield.hbs",
    "systems/100dos/templates/items/shell/senses.hbs",
    "systems/100dos/templates/items/shell/defenses.hbs",
    "systems/100dos/templates/items/shell/identity-editor.hbs",
    "systems/100dos/templates/shared/delivery-table.hbs",
    "systems/100dos/templates/items/dialogs/defense-builder.hbs",
    "systems/100dos/templates/items/dialogs/sense-builder.hbs",
    "systems/100dos/templates/items/dialogs/sense-change-row.hbs",
    "systems/100dos/templates/actors/dialogs/energy-shield-decision.hbs",
    "systems/100dos/templates/actors/dialogs/energy-shield-sources.hbs",
    "systems/100dos/templates/actors/dialogs/ability-acquisition.hbs",
    "systems/100dos/templates/actors/dialogs/actor-skill.hbs",
    "systems/100dos/templates/actors/dialogs/actor-education.hbs",
    "systems/100dos/templates/actors/dialogs/education-xp.hbs",
    "systems/100dos/templates/actors/dialogs/education-delete.hbs",
    "systems/100dos/templates/actors/dialogs/skill-training-change.hbs",
    "systems/100dos/templates/actors/dialogs/xp-operation.hbs",
    "systems/100dos/templates/actors/dialogs/actor-validation.hbs",
    "systems/100dos/templates/actors/dialogs/movement-config.hbs",
    "systems/100dos/templates/actors/dialogs/rest.hbs",
    "systems/100dos/templates/items/education-shell.hbs",
    "systems/100dos/templates/items/shell/physical-sidebar.hbs",
    "systems/100dos/templates/items/shell/availability.hbs",
    "systems/100dos/templates/items/overrides-summary.hbs",
    "systems/100dos/templates/items/weapon-details-fields.hbs",
    "systems/100dos/templates/items/ammunition-details-fields.hbs",
    "systems/100dos/templates/items/magazine-details-fields.hbs",
    "systems/100dos/templates/items/armor-details-fields.hbs",
    "systems/100dos/templates/items/armor-protection-tab.hbs",
    "systems/100dos/templates/items/gear-details-fields.hbs",
    "systems/100dos/templates/items/container-details-fields.hbs",
    "systems/100dos/templates/items/container-contents-tab.hbs",
    "systems/100dos/templates/actors/pc/inventory/table-physical.hbs",
    "systems/100dos/templates/actors/pc/inventory/table-ammunition.hbs",
    "systems/100dos/templates/actors/pc/inventory/table-magazines.hbs",
    "systems/100dos/templates/actors/pc/inventory/table-containers.hbs",
    "systems/100dos/templates/actors/pc/inventory/physical-cells.hbs",
    "systems/100dos/templates/actors/pc/inventory/row-controls.hbs",
    "systems/100dos/templates/chat/item-card.hbs",
    "systems/100dos/templates/chat/test-card.hbs",
    "systems/100dos/templates/actors/dialogs/test.hbs",
    "systems/100dos/templates/chat/action-card.hbs",
    "systems/100dos/templates/actors/dialogs/action-use.hbs",
    "systems/100dos/templates/actors/dialogs/response.hbs",
    "systems/100dos/templates/chat/response-card.hbs",
    "systems/100dos/templates/actors/dialogs/apply-damage.hbs",
    "systems/100dos/templates/actors/dialogs/apply-healing.hbs",
    "systems/100dos/templates/actors/dialogs/named-response.hbs",
    "systems/100dos/templates/chat/named-response-card.hbs",
    "systems/100dos/templates/actors/dialogs/apply-payload-damage.hbs",
  ]);

  // A Test card's Roll and Target explain themselves on focus and tap as
  // well as hover, wherever core renders the message (log, popout,
  // notification). An Attack card gains its recipients' controls and any
  // Supercombine recorded against its Tests, a response card its
  // defender's Apply Damage.
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!(html instanceof HTMLElement) || !html.querySelector("[data-test-card]")) return;
    addCardControls(message as ChatMessage, html);
    addSupercombines(message as ChatMessage, html);
    addResponseControls(message as ChatMessage, html);
    addNamedResponseControls(message as ChatMessage, html);
    bindFocusTooltips(html);
  });
  Hooks.on("updateActor", (actor, changes) => refreshSupercombines(actor as Actor, changes as Record<string, unknown>));
  Hooks.on("deleteChatMessage", (message) => refreshOrphanedResponses(message as ChatMessage));

  game.settings.register(game.system.id, "debugMode", {
    name: "DOS100.setting.debugMode.name",
    hint: "DOS100.setting.debugMode.hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });

  game.settings.register(game.system.id, "criticalSuccessThreshold", {
    name: "DOS100.setting.criticalSuccessThreshold.name",
    hint: "DOS100.setting.criticalSuccessThreshold.hint",
    scope: "world",
    config: true,
    type: Number,
    // @ts-expect-error SettingConfig types lack the range property
    range: { min: 1, max: 10, step: 1 },
    default: 1,
  });

  game.settings.register(game.system.id, "criticalFailureThreshold", {
    name: "DOS100.setting.criticalFailureThreshold.name",
    hint: "DOS100.setting.criticalFailureThreshold.hint",
    scope: "world",
    config: true,
    type: Number,
    // @ts-expect-error SettingConfig types lack the range property
    range: { min: 90, max: 100, step: 1 },
    default: 100,
  });

  CONFIG.Actor.documentClass = Dos100Actor;
  CONFIG.Actor.dataModels["pc"] = PcDataModel;
  // Status trackers (status-grants.ts) and the HUD that reads every source.
  CONFIG.ActiveEffect.documentClass = Dos100ActiveEffect;
  registerTokenHud();
  foundry.documents.collections.Actors.registerSheet(game.system.id, PcActorSheet, {
    types: ["pc"],
    makeDefault: true,
  });
  foundry.documents.collections.Actors.registerSheet(game.system.id, NpcActorSheet, {
    types: ["npc"],
    makeDefault: true,
  });
  foundry.documents.collections.Actors.registerSheet(game.system.id, VehicleActorSheet, {
    types: ["vehicle"],
    makeDefault: true,
  });

  // Tokens follow their Actor's effective Senses (sense-canvas.ts) while
  // system-managed vision applies to them (vision-automation.ts).
  registerVisionAutomationSetting();
  CONFIG.Token.documentClass = Dos100TokenDocument;
  registerSenseTokenRefresh();
  registerTokenVisionConfig();

  CONFIG.Item.documentClass = Dos100Item;
  CONFIG.Item.dataModels["ability"] = AbilityDataModel;
  CONFIG.Item.dataModels["effect"] = EffectDataModel;
  CONFIG.Item.dataModels["trait"] = TraitDataModel;
  CONFIG.Item.dataModels["armor"] = ArmorDataModel;
  CONFIG.Item.dataModels["gear"] = GearDataModel;
  CONFIG.Item.dataModels["ammunition"] = AmmunitionDataModel;
  CONFIG.Item.dataModels["weapon"] = WeaponDataModel;
  CONFIG.Item.dataModels["magazine"] = MagazineDataModel;
  CONFIG.Item.dataModels["container"] = ContainerDataModel;
  registerContainmentIndexFields();
  registerContainerHooks();
  registerContainerDirectory();
  CONFIG.Item.dataModels["skill"] = SkillDataModel;
  CONFIG.Item.dataModels["education"] = EducationDataModel;
  CONFIG.Item.dataModels["language"] = LanguageStampDataModel;
  CONFIG.Item.dataModels["factionTraining"] = FactionTrainingStampDataModel;
  CONFIG.Item.dataModels["template"] = TemplateDataModel;
  CONFIG.Item.dataModels["race"] = RaceDataModel;
  CONFIG.Item.dataModels["soldierType"] = SoldierTypeDataModel;
  foundry.documents.collections.Items.registerSheet(game.system.id, AbilityItemSheet, {
    types: ["ability"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, EffectItemSheet, {
    types: ["effect"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, TraitItemSheet, {
    types: ["trait"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, ArmorItemSheet, {
    types: ["armor"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, GearItemSheet, {
    types: ["gear"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, AmmunitionItemSheet, {
    types: ["ammunition"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, WeaponItemSheet, {
    types: ["weapon"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, MagazineItemSheet, {
    types: ["magazine"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, ContainerItemSheet, {
    types: ["container"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, SkillItemSheet, {
    types: ["skill"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, EducationItemSheet, {
    types: ["education"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, AcquisitionStampSheet, {
    types: ["language", "factionTraining"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, TemplateItemSheet, {
    types: ["template"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, RaceItemSheet, {
    types: ["race"],
    makeDefault: true,
  });
  foundry.documents.collections.Items.registerSheet(game.system.id, SoldierTypeItemSheet, {
    types: ["soldierType"],
    makeDefault: true,
  });

  registerInventoryExecutor();
  registerShieldDecisionPrompt((actor, decision, input, options) => EnergyShieldDecisionDialog.prompt(actor, decision, input, options));

  debug("Initializing");
  game.dos100 = {
    inventory: {
      view: inventoryView,
      submit: submitPlan,
      undoLast,
      history: operationHistory,
      planners,
      snapshot: snapshotAmmunition,
      testing: { setExecutorMode, setExecutorUser, setCommitBarrier },
    },
    containers: containerOperations,
    energyShields: {
      settled: shieldReconciliationSettled,
      manage: manageEnergyShields,
      rest: restEnergyShields,
      testing: { setCommitBarrier: setShieldCommitBarrier },
    },
    xp: {
      plan: planXpOperation,
      submit: submitXpOperation,
      testing: { setCommitBarrier: setXpOperationBarrier },
    },
    ledger: {
      submit: submitLedgerPlan,
      testing: { setCommitBarrier: setLedgerBarrier },
    },
    senses: {
      testing: { setSubmitObserver: setSenseSubmitObserver },
    },
    embedded: {
      submit: submitEmbeddedPlan,
      ingest: ingestEmbeddedConsequences,
    },
  };
});

Hooks.once("setup", (): void => {
  registerContainerCompendiums();
  debug("Setup complete");
});

Hooks.once("ready", (): void => {
  debug("Ready");
});

// Recharge per-encounter Action uses at both combat start and combat end,
// so they're always fresh entering a fight and restored after one ends.
// GM-only to avoid simultaneous updates from multiple connected clients.
// One updateEmbeddedDocuments per Actor rather than one update per Item, with
// the Actors themselves updated in parallel. Deduplicated by uuid, since a
// linked Actor with several tokens in the combat appears once per combatant.
async function rechargeEncounterUses(combat: Combat): Promise<void> {
  if (!game.user?.isGM) return;
  const actors = new Map<string, Actor>();
  for (const combatant of combat.combatants) {
    if (combatant.actor) actors.set(combatant.actor.uuid, combatant.actor);
  }
  await Promise.all(
    Array.from(actors.values()).map(async (actor) => {
      const updates = Array.from(actor.items).flatMap((item) => {
        const update = (item as Dos100Item).rechargeUpdates("encounter");
        return update === null ? [] : [{ _id: item.id, ...update }];
      });
      if (updates.length > 0) await actor.updateEmbeddedDocuments("Item", updates);
    }),
  );
}

Hooks.on("combatStart", (combat: unknown): void => {
  void rechargeEncounterUses(combat as Combat);
});

Hooks.on("deleteCombat", (combat: unknown): void => {
  void rechargeEncounterUses(combat as Combat);
});

// An Actor's inventory operations can't be undone once it's gone; drop
// this client's record of them.
Hooks.on("deleteActor", (actor: unknown): void => {
  clearHistory((actor as Actor).id);
});
