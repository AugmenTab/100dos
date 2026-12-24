import type { FormulaScope } from "../derivation/formula.js";
import type { DeliveryDuration } from "../items/action-authoring.js";
import { type EffectDuration, durationCount } from "../items/effect-duration.js";
import type { StackingRule } from "../items/effect.js";

// ── Applying a delivered Effect (Phase 19.5) ────────────────────────────
//
// A delivery creates its Effect Item on the recipient, active, with the
// delivery's duration override (or the Effect's own), and records where
// it came from. Delivering the same Effect to the same recipient again,
// from the same source or another, follows the Effect's own stacking rule:
// Replace restarts its duration; Extend adds to a counted duration of the
// same unit (and replaces otherwise). Either way there is one of it.
// Pure: the Foundry write is in run-action.ts.

export function overrideDuration(own: EffectDuration, override: DeliveryDuration): EffectDuration {
  switch (override.choice) {
    case "default":
      return { ...own };
    case "indefinite":
      return { ...own, kind: "indefinite", value: null, remaining: null, expiration: null, event: null, formula: "" };
    case "endOfCombat":
      return { ...own, kind: "event", event: "endOfCombat", value: null, remaining: null, expiration: null, formula: "" };
    default: {
      const amount = override.amount.trim();
      const value = /^\d+$/.test(amount) ? Number(amount) : null;
      return { ...own, kind: "counted", unit: override.choice, formula: value === null ? amount : "", value, remaining: value, expiration: override.expiration, event: null };
    }
  }
}

// A delivered duration as its recipient receives it: a formula is worked
// out from the recipient's Characteristics then, as this occurrence's
// remaining time, and stays authored. One that doesn't resolve is left as
// written.
export function resolvedDuration(duration: EffectDuration, recipient: FormulaScope | undefined): EffectDuration {
  if (duration.kind !== "counted" || duration.value !== null) return duration;
  const count = durationCount(duration, recipient);
  return count === null ? duration : { ...duration, remaining: count };
}

export type Reapplication = { type: "create" } | { type: "update"; duration: EffectDuration };

export function reapplication(existing: EffectDuration | null, incoming: EffectDuration, rule: StackingRule): Reapplication {
  if (!existing) return { type: "create" };
  if (rule === "extend" && existing.kind === "counted" && incoming.kind === "counted" && existing.unit === incoming.unit) {
    // A formula's count is the one worked out for this delivery.
    const added = incoming.value ?? incoming.remaining;
    if (added !== null) {
      const remaining = (existing.remaining ?? existing.value ?? 0) + added;
      return { type: "update", duration: { ...existing, value: existing.value === null ? null : existing.value + added, remaining } };
    }
  }
  return { type: "update", duration: incoming };
}
