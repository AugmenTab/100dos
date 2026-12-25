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

export type Reapplication = { type: "create" } | { type: "update"; duration: EffectDuration };

// Extend adds counts, a formula's being the one it has on this recipient.
// What an occurrence's own formula says stays its formula: the time added
// goes to what remains.
export function reapplication(existing: EffectDuration | null, incoming: EffectDuration, rule: StackingRule, recipient?: FormulaScope): Reapplication {
  if (!existing) return { type: "create" };
  const added = durationCount(incoming, recipient);
  if (rule === "extend" && existing.kind === "counted" && incoming.kind === "counted" && existing.unit === incoming.unit && added !== null) {
    const authored = durationCount(existing, recipient);
    const value = existing.value === null && authored !== null ? null : (existing.value ?? 0) + added;
    return { type: "update", duration: { ...existing, value, remaining: (existing.remaining ?? authored ?? 0) + added } };
  }
  return { type: "update", duration: incoming };
}
