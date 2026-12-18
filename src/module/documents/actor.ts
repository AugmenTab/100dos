import type { PcSource, PcSystem } from "../actors/pc.js";
import { movementModeCorrection } from "../movement.js";
import { collectableItems, gameText } from "../derivation/foundry-adapter.js";
import { type PcDerivation, preparePc, publishPc } from "../derivation/prepare-pc.js";
import { type ShieldOperationResult, reconcileCreatedActor, refreshEnergyShields, selectPrimaryEnergyShield } from "../energy-shield-reconciler.js";
import { type ActorCollection, type CollectableItem, collectActorItems } from "../derivation/collect.js";
import type { Diagnostics } from "../derivation/diagnostics.js";
import { type StatusId, isStatusId } from "../status.js";
import type { StatusSource } from "../status-grants.js";
import { ensureControlTrackers, setMedicalState, statusSources, toggleStatus } from "../actor-statuses.js";
import { locationState } from "../body-state.js";
import { deadStatusId, observeDeath } from "../death-prompts.js";

export class Dos100Actor extends Actor {
  // The latest preparation's full result: indexes, resolved physical
  // figures, diagnostics and every intermediate statistic, for sheets,
  // macros and future Tests. Rebuilt on every preparation, never stored.
  // Declared without an initializer: Foundry prepares a document inside
  // its constructor, before class fields would be defined.
  declare derivation: PcDerivation | undefined;

  // The Items that contribute this preparation, known before native
  // effects apply so a Status tracker can tell whether its Effect Item
  // contributes (documents/active-effect.ts). Collected once: the
  // derivation reuses the same collection.
  declare statusContributing: ReadonlySet<string> | undefined;
  declare _collected: { items: CollectableItem[]; collection: ActorCollection; diagnostics: Diagnostics } | undefined;

  override prepareBaseData(): void {
    super.prepareBaseData();
  }

  override applyActiveEffects(phase: string): void {
    if (phase === "initial" && this.type === "pc") {
      const diagnostics: Diagnostics = [];
      const items = Array.from(collectableItems(this.items, game.system.id));
      const system = this.system as PcSystem;
      const collection = collectActorItems(items, diagnostics, system.senses?.selected ?? null);
      this._collected = { items, collection, diagnostics };
      this.statusContributing = collection.contributing;
    }
    super.applyActiveEffects(phase);
  }

  // Status toggles from the palette and the Token HUD: a Status's
  // membership is the union of its sources (actor-statuses.ts).
  override async toggleStatusEffect(statusId: string, options: { active?: boolean; overlay?: boolean } = {}): Promise<unknown> {
    if (this.type !== "pc" || !isStatusId(statusId)) return super.toggleStatusEffect(statusId, options);
    return toggleStatus(this, statusId, options, (id, opts) => super.toggleStatusEffect(id, opts));
  }

  // The sources of every Status the Actor has (the Dashboard, the HUD).
  statusSources(): Map<StatusId, StatusSource[]> {
    return statusSources(this);
  }

  // Records a Medical control's state with its episode rules (medical.ts).
  setMedicalState(control: "bleedout" | "consciousness" | "respiration", state: string): Promise<boolean> {
    return setMedicalState(this, control, state);
  }

  // A control moved into a Status-supplying state by any path (a macro
  // included) gets its tracker, made by the client that wrote it.
  protected override _onUpdate(changed: object, options: object, userId: string): void {
    super._onUpdate(changed, options, userId);
    if (game.user?.id !== userId || this.type !== "pc") return;
    if (foundry.utils.hasProperty(changed, "system.medical")) void ensureControlTrackers(this);
  }

  // A PC's current movement mode stays one it has, however the update
  // arrives (the Dashboard selector, removing a capability, a macro):
  // the write that would strand it also returns it to land. `changes` is
  // already expanded and not yet validated, so the added mode is validated
  // with the rest. Preparation itself never writes (see effectiveMode).
  protected override async _preUpdate(changes: Record<string, unknown>, options: object, user: unknown): Promise<boolean | void> {
    if ((await super._preUpdate(changes, options, user)) === false) return false;
    if (this.type !== "pc") return;
    const stored = (this.toObject().system as PcSource).movement;
    const mode = movementModeCorrection(stored, foundry.utils.getProperty(changes, "system.movement"));
    if (mode) foundry.utils.setProperty(changes, "system.movement.mode", mode);
  }

  protected override async _preCreate(data: Record<string, unknown>, options: object, user: unknown): Promise<boolean | void> {
    if ((await super._preCreate(data, options, user)) === false) return false;
    if (this.type !== "pc") return;
    const stored = (this.toObject().system as PcSource).movement;
    const mode = movementModeCorrection(stored, { mode: stored.mode });
    if (mode) this.updateSource({ "system.movement.mode": mode });
  }

  // An Actor created already holding Items (from its creation data, a
  // compendium, a duplicate) had no Item write to start its shield state.
  protected override _onCreate(data: object, options: object, userId: string): void {
    super._onCreate(data, options, userId);
    if (game.user?.id !== userId) return;
    reconcileCreatedActor(this);
    // An Actor created with a control already in a Status-supplying state
    // (creation data, a compendium) gets that control's tracker.
    if (this.type === "pc") void ensureControlTrackers(this);
  }

  override prepareDerivedData(): void {
    super.prepareDerivedData();
    switch (this.type) {
      case "pc":
        this._preparePcData();
        break;
      case "npc":
        this._prepareNpcData();
        break;
      case "vehicle":
        this._prepareVehicleData();
        break;
    }
  }

  // Runs after every owned Item has prepared (Foundry prepares embedded
  // documents between base and derived data), so Item totals are current.
  protected _preparePcData(): void {
    const system = this.system as PcSystem;
    const collected = this._collected;
    this._collected = undefined;
    const derivation = collected
      ? preparePc({ items: collected.items, source: system, text: gameText(), collected })
      : preparePc({ items: collectableItems(this.items, game.system.id), source: system, text: gameText() });
    publishPc(system, derivation);
    this.derivation = derivation;
    // The lethal causes this client sees, for Medical's death prompt
    // (death.ts). Statuses are known by now (the "initial" effect phase).
    if (this.id && !this.pack) {
      const anatomy = derivation.composition.anatomy;
      const locations = anatomy
        ? Object.entries(anatomy.locations).map(([id, location]) => ({ type: location.type, condition: locationState(system.bodyState, anatomy.source.itemId, id).condition }))
        : null;
      observeDeath(this.uuid, { woundsWarning: derivation.medical.warnings.wounds, locations }, this.statuses.has(deadStatusId()));
    }
  }

  // Marks the character dead or alive: Foundry's Dead Status and nothing
  // else (death.ts), as the token HUD and the Combat Tracker set it.
  setDead(dead: boolean): Promise<unknown> {
    return this.toggleStatusEffect(deadStatusId(), { active: dead, overlay: true });
  }

  // The manual Energy Shield refresh, for the sheet's control and macros
  // (see refreshEnergyShields); itemIds limits it to those sources.
  refreshEnergyShields(itemIds?: readonly string[]): Promise<ShieldOperationResult> {
    return refreshEnergyShields(this, itemIds);
  }

  // Makes an eligible source the primary Energy Shield (see
  // selectPrimaryEnergyShield).
  selectPrimaryEnergyShield(itemId: string): Promise<ShieldOperationResult> {
    return selectPrimaryEnergyShield(this, itemId);
  }

  protected _prepareNpcData(): void {}
  protected _prepareVehicleData(): void {}
}
