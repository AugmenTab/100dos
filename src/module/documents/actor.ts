import type { PcSystem } from "../actors/pc.js";
import { collectableItems, gameText } from "../derivation/foundry-adapter.js";
import { type PcDerivation, preparePc, publishPc } from "../derivation/prepare-pc.js";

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

  protected _prepareNpcData(): void {}
  protected _prepareVehicleData(): void {}
}
