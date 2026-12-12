import type { PcDerivation } from "../derivation/prepare-pc.js";
import { applyCanvasSenses, canvasSenses } from "../sense-canvas.js";

// A token's prepared sight and detection follow its Actor's effective
// Senses (sense-canvas.ts). Only prepared data changes: the stored token
// keeps its own configuration, and a token whose Actor has no effective
// Senses is untouched.
export class Dos100TokenDocument extends foundry.documents.TokenDocument {
  protected override _prepareDetectionModes(): void {
    const derivation = (this.actor as (Actor & { derivation?: PcDerivation }) | null)?.derivation;
    if (derivation && derivation.senses.senses.some((sense) => sense.effective)) applyCanvasSenses(this, canvasSenses(derivation.senses.senses));
    super._prepareDetectionModes();
  }
}

// Re-prepares the Actor's placed tokens, in every Scene, and the vision
// sources of those rendered, after a change that can change its Senses
// (an Item operation, the selection). getDependentTokens, unlike
// getActiveTokens, doesn't need a ready canvas: a token in a Scene no one
// is viewing is kept current too.
export function refreshSenseTokens(actor: Actor): void {
  const dependent = actor as Actor & { getDependentTokens?: (options?: { concreteOnly?: boolean }) => foundry.documents.TokenDocument[] };
  for (const token of dependent.getDependentTokens?.({ concreteOnly: true }) ?? []) {
    token.reset();
    token.object?.initializeSources();
  }
}

export function registerSenseTokenRefresh(): void {
  const refresh = (actor: unknown) => {
    if (actor instanceof Actor && actor.type === "pc") refreshSenseTokens(actor);
  };
  Hooks.on("updateActor", (actor) => refresh(actor));
  for (const hook of ["createItem", "updateItem", "deleteItem"]) Hooks.on(hook, (item) => refresh((item as Item).parent));
}
