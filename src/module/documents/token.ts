import type { PcDerivation } from "../derivation/prepare-pc.js";
import { applyCanvasSenses, canvasSenses } from "../sense-canvas.js";
import { VISION_FLAG, VISION_SETTING, systemManagedVision, tokenVisionOverride } from "../vision-automation.js";

// A token's prepared sight and detection follow its Actor's effective
// Senses (sense-canvas.ts) while system-managed vision is enabled for it
// (vision-automation.ts). Only prepared data changes: the stored token
// keeps its own configuration, so a token whose automation is disabled, or
// whose Actor has no effective Senses, keeps its ordinary Foundry vision
// and detection.
export class Dos100TokenDocument extends foundry.documents.TokenDocument {
  protected override _prepareDetectionModes(): void {
    const actor = this.actor as (Actor & { derivation?: PcDerivation }) | null;
    const derivation = actor?.derivation;
    if (derivation && derivation.senses.senses.some((sense) => sense.effective) && tokenVisionManaged(this)) {
      applyCanvasSenses(this, canvasSenses(derivation.senses.senses));
    }
    super._prepareDetectionModes();
  }
}

// The world setting; on by default, and read as on before it's registered.
export function worldVisionAutomation(): boolean {
  try {
    return game.settings.get(game.system.id, VISION_SETTING) !== false;
  } catch {
    return true;
  }
}

// Whether system-managed vision applies to a token (or a token's data):
// the world setting, then the token's own override, then its Actor's
// preference.
export function tokenVisionManaged(token: { actor?: Actor | null; flags?: unknown }): boolean {
  const flags = token.flags as Record<string, Record<string, unknown> | undefined> | undefined;
  const override = tokenVisionOverride(flags?.[game.system.id]?.[VISION_FLAG]);
  const automation = (token.actor?.system as { automation?: { tokenVision?: boolean } } | undefined)?.automation;
  return systemManagedVision(worldVisionAutomation(), automation?.tokenVision !== false, override);
}

// Re-prepares one placed token and, if rendered, its vision sources.
function refreshToken(token: foundry.documents.TokenDocument): void {
  token.reset();
  token.object?.initializeSources();
}

// Re-prepares the Actor's placed tokens, in every Scene, and the vision
// sources of those rendered, after a change that can change its Senses
// (an Item operation, the selection) or its vision automation.
// getDependentTokens, unlike getActiveTokens, doesn't need a ready canvas:
// a token in a Scene no one is viewing is kept current too.
export function refreshSenseTokens(actor: Actor): void {
  const dependent = actor as Actor & { getDependentTokens?: (options?: { concreteOnly?: boolean }) => foundry.documents.TokenDocument[] };
  for (const token of dependent.getDependentTokens?.({ concreteOnly: true }) ?? []) refreshToken(token);
}

declare global {
  interface Game {
    // The world's Scenes, each with its placed tokens.
    scenes?: Iterable<{ tokens: Iterable<foundry.documents.TokenDocument> }>;
  }
}

// Every placed PC token in every Scene: after the world setting changes.
export function refreshAllSenseTokens(): void {
  for (const scene of game.scenes ?? []) {
    for (const token of scene.tokens) {
      if (token.actor?.type === "pc") refreshToken(token);
    }
  }
}

export function registerVisionAutomationSetting(): void {
  game.settings.register(game.system.id, VISION_SETTING, {
    name: "DOS100.setting.tokenVisionAutomation.name",
    hint: "DOS100.setting.tokenVisionAutomation.hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => refreshAllSenseTokens(),
  });
}

export function registerSenseTokenRefresh(): void {
  const refresh = (actor: unknown) => {
    if (actor instanceof Actor && actor.type === "pc") refreshSenseTokens(actor);
  };
  Hooks.on("updateActor", (actor) => refresh(actor));
  for (const hook of ["createItem", "updateItem", "deleteItem"]) Hooks.on(hook, (item) => refresh((item as Item).parent));
  // A token's own override: its flag isn't part of what Foundry re-reads
  // into the vision sources, so they're re-initialized here.
  Hooks.on("updateToken", (token, changes) => {
    const flags = (changes as { flags?: Record<string, Record<string, unknown> | undefined> }).flags;
    const scope = flags?.[game.system.id];
    if (scope && (VISION_FLAG in scope || `-=${VISION_FLAG}` in scope)) refreshToken(token as foundry.documents.TokenDocument);
  });
}
