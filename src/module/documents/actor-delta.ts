import { migrateBodyStateSource } from "../body-state.js";

// A synthetic token Actor is its base Actor's source, already migrated,
// with the token's own delta merged over it. Foundry migrates the delta as
// a document but never its `system`, which is a plain object, so a delta
// written by an older build would merge its legacy body state over a
// migrated base, and the two could no longer be told apart. Migrating the
// delta's own body state first makes each layer current on its own: the
// delta's condition then simply overrides the base's, as any delta does.
export class Dos100ActorDelta extends foundry.documents.ActorDelta {
  static override migrateData(source: Record<string, unknown>, options?: object): Record<string, unknown> {
    const system = source["system"];
    if (system && typeof system === "object" && "bodyState" in system) migrateBodyStateSource((system as Record<string, unknown>)["bodyState"]);
    return super.migrateData(source, options);
  }
}
