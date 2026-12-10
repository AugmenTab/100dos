import type { PcSource, PcSystem } from "../actors/pc.js";
import { movementModeCorrection } from "../movement.js";
import { collectableItems, gameText } from "../derivation/foundry-adapter.js";
import { type PcDerivation, preparePc, publishPc } from "../derivation/prepare-pc.js";
import { type ShieldOperationResult, reconcileCreatedActor, refreshEnergyShields, selectPrimaryEnergyShield } from "../energy-shield-reconciler.js";

export class Dos100Actor extends Actor {
  // The latest preparation's full result: indexes, resolved physical
  // figures, diagnostics and every intermediate statistic, for sheets,
  // macros and future Tests. Rebuilt on every preparation, never stored.
  // Declared without an initializer: Foundry prepares a document inside
  // its constructor, before class fields would be defined.
  declare derivation: PcDerivation | undefined;

  override prepareBaseData(): void {
    super.prepareBaseData();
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
    if (game.user?.id === userId) reconcileCreatedActor(this);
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
    const derivation = preparePc({ items: collectableItems(this.items, game.system.id), source: system, text: gameText() });
    publishPc(system, derivation);
    this.derivation = derivation;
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
