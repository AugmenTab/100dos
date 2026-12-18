// The Token HUD's Status palette, marking a Status active whenever the
// Actor has it from any source (status-grants.ts): core marks only the
// Actor's own single-Status effects, so an Item grant or a Medical control
// would read as off, and clicking it would add a second, manual copy.
// Clicking an active Status clears it through the Actor's own toggle,
// which keeps Item grants and names them.
export function registerTokenHud(): void {
  class Dos100TokenHUD extends foundry.applications.hud.TokenHUD {
    protected override _getStatusEffectChoices(): Record<string, foundry.applications.hud.StatusEffectChoice> {
      const choices = super._getStatusEffectChoices();
      const actor = this.actor;
      if (actor?.type !== "pc") return choices;
      for (const choice of Object.values(choices)) {
        choice.isActive = actor.statuses.has(choice.id);
        choice.cssClass = [choice.isActive ? "active" : null, choice.isOverlay ? "overlay" : null].filter(Boolean).join(" ");
      }
      return choices;
    }
  }
  CONFIG.Token.hudClass = Dos100TokenHUD;
}
