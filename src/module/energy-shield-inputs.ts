import type { PcDerivation } from "./derivation/prepare-pc.js";
import { prospectivePrimaryStatistics } from "./derivation/energy-shields.js";
import { derivationLabels } from "./derivation/labels.js";
import { gameText } from "./derivation/foundry-adapter.js";
import type { EnergyShieldStacking } from "./energy-shield.js";
import type { ShieldInputBasis, ShieldInputs } from "./energy-shield-plan.js";
import { shieldActor } from "./energy-shield-operations.js";

// ── The derived inputs of shield plans, as prepared now ─────────────────
//
// Computed the same way on the requesting client (when planning) and on
// the executor (when the plan's turn comes), from the Actor as each has
// it prepared; see ShieldInputs in energy-shield-plan.ts.

export function shieldDerivationContext(derivation: PcDerivation) {
  return { changes: derivation.collection.changes, scope: derivation.characteristics.scope, labels: derivationLabels(gameText()) };
}

// The eligible sources and their policies; null if the Actor isn't a
// prepared PC.
export function eligibleShieldStackings(actor: Actor): Record<string, EnergyShieldStacking> | null {
  const derivation = shieldActor(actor)?.derivation;
  if (!derivation) return null;
  return Object.fromEntries(derivation.collection.energyShields.map((source) => [source.itemId, source.grant.stacking]));
}

export function currentShieldInputs(actor: Actor, basis: ShieldInputBasis): ShieldInputs | null {
  const derivation = shieldActor(actor)?.derivation;
  if (!derivation) return null;
  const eligible = derivation.collection.energyShields;
  const figures: Record<string, number[]> = {};
  if (basis === "baseline") {
    const context = shieldDerivationContext(derivation);
    for (const source of eligible) {
      const statistics = prospectivePrimaryStatistics(source, context);
      figures[source.itemId] = [statistics.integrity.value, statistics.rechargeDelay.value, statistics.rechargeRate.value, source.grant.integrity];
    }
  } else {
    const stage = derivation.energyShields;
    for (const source of [...(stage.primary ? [stage.primary] : []), ...stage.overshields]) figures[source.itemId] = [source.maximum.value, source.rechargeRate.value];
  }
  return { basis, eligible: Object.fromEntries(eligible.map((source) => [source.itemId, source.grant.stacking])), figures };
}
