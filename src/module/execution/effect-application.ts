import type { DeliveryDuration } from "../items/action-authoring.js";
import type { EffectDuration, StackingRule } from "../items/effect.js";

// ── Applying a delivered Effect (Phase 19.5) ────────────────────────────
//
// A delivery creates its Effect Item on the recipient, active, with the
// delivery's duration override (or the Effect's own), and records where
// it came from. Reapplying the same delivered Effect to the same
// recipient follows the Effect's own stacking rule: Replace restarts its
// duration; Extend adds to a counted duration of the same unit (and
// replaces otherwise). Pure: the Foundry write is in run-action.ts.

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

// What a delivered Effect records of where it came from: the delivery that
// made it (its Item, Action and delivery ids) and the Effect Item copied.
export type DeliveredMark = { key?: string; effect?: string; applied?: unknown };

// Whether an Effect on the recipient is the occurrence a delivery reapplies:
// the same delivery, or the same Effect delivered by another source.
export function sameDelivery(mark: DeliveredMark | undefined, key: string, effectUuid: string): boolean {
  return !!mark && (mark.key === key || (mark.effect !== undefined && mark.effect === effectUuid));
}

export type Reapplication = { type: "create" } | { type: "update"; duration: EffectDuration };

export function reapplication(existing: EffectDuration | null, incoming: EffectDuration, rule: StackingRule): Reapplication {
  if (!existing) return { type: "create" };
  if (rule === "extend" && existing.kind === "counted" && incoming.kind === "counted" && existing.unit === incoming.unit && incoming.value !== null) {
    const remaining = (existing.remaining ?? existing.value ?? 0) + incoming.value;
    return { type: "update", duration: { ...existing, value: (existing.value ?? 0) + incoming.value, remaining } };
  }
  return { type: "update", duration: incoming };
}
