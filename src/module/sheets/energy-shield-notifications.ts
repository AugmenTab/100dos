import type { ShieldOperationResult } from "../energy-shield-reconciler.js";

// Tells the user why a manual Energy Shield operation wrote nothing.
// Applied and unchanged need no message.
export function reportShieldOperation(result: ShieldOperationResult): void {
  switch (result) {
    case "conflict":
      ui.notifications?.warn(game.i18n.localize("DOS100.energyShield.errors.conflict"));
      return;
    case "invalid":
      ui.notifications?.warn(game.i18n.localize("DOS100.energyShield.sources.invalid"));
      return;
    case "failed":
      ui.notifications?.error(game.i18n.localize("DOS100.energyShield.errors.failed"));
      return;
  }
}
