import type { EffectDuration } from "./items/effect-duration.js";

// ── Whose an owned Effect is, and what ending it means ──────────────────
//
//   linked      granted by an Item the Actor owns; follows that Item.
//   permanent   added to the Actor on purpose (a stance, a condition kept
//               at hand): turned on and off, never removed by ending.
//   temporary   delivered by play (an Action, a round, an attack), however
//               long it lasts, or added by hand as temporary: once it ends
//               it is deleted, not kept switched off.
//
// Derived, never a stored category: a grant is the existing parent link,
// and a delivery its provenance flag (run-action.ts), so an Effect
// delivered before it was marked for deletion reads as temporary too.
// Nothing here watches turns or combat: an Effect ends when it is switched
// off (treated, saved against, ended by the GM) or its remaining count
// reaches 0. Pure.

export type EffectOwnership = "linked" | "permanent" | "temporary";

export function effectOwnership(effect: { linked: boolean; deleteOnExpire: boolean; delivered: boolean }): EffectOwnership {
  if (effect.linked) return "linked";
  return effect.deleteOnExpire || effect.delivered ? "temporary" : "permanent";
}

// Whether an update just ended the Effect: `active` and `remaining` are
// what the update wrote, undefined when it didn't touch them.
export function effectEnded(ownership: EffectOwnership, written: { active?: boolean; remaining?: number | null }, duration: Pick<EffectDuration, "kind">): boolean {
  if (ownership !== "temporary") return false;
  return written.active === false || (duration.kind === "counted" && written.remaining === 0);
}
