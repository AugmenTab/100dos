import type { BodyLocationType } from "./body-location.js";
import type { LocationCondition } from "./body-state.js";

// ── Death ───────────────────────────────────────────────────────────────
//
// Dead is Foundry's own Dead Status (CONFIG.specialStatusEffects.DEFEATED),
// the one source of truth: the token HUD and the Combat Tracker set it as
// they do in any system, and Medical reads the Actor's effective Status.
// Nothing else records death, and changing it changes only that Status:
// Wounds, Fatigue, the controls, injuries, Effects and durations stay as
// they are, so clearing Dead restores nothing by itself.
//
// Nothing here kills a character. Medical offers to mark one dead when it
// enters a lethal condition while alive, and only then:
//
//   wounds  current Wounds at or below the effective Death Threshold (the
//           Wounds death warning, derivation/medical.ts)
//   head    at least one Head, and every Head Lost or Destroyed
//   torso   at least one Torso, and every Torso Lost or Destroyed
//
// From the resolved anatomy: no anatomy, or none of a category, is no
// cause. A mix of Lost and Destroyed is.

export type LethalCause = "wounds" | "head" | "torso";

export const LETHAL_CAUSES: readonly LethalCause[] = ["wounds", "head", "torso"];

export type LethalInput = {
  // The Wounds warning as prepared: "death" at or below the threshold.
  woundsWarning: string | null;
  // The current anatomy's locations with their conditions, or null.
  locations: readonly { type: BodyLocationType; condition: LocationCondition }[] | null;
};

const gone = (condition: LocationCondition) => condition === "lost" || condition === "destroyed";

export function lethalCauses(input: LethalInput): LethalCause[] {
  const causes: LethalCause[] = [];
  if (input.woundsWarning === "death") causes.push("wounds");
  for (const type of ["head", "torso"] as const) {
    const parts = (input.locations ?? []).filter((location) => location.type === type);
    if (parts.length > 0 && parts.every((part) => gone(part.condition))) causes.push(type);
  }
  return causes;
}

// One client's view of an Actor's prompt: the causes it last saw, and the
// ones whose entry it is still offering to act on.
export type DeathPrompt = { causes: readonly LethalCause[]; pending: readonly LethalCause[] };

// The prompt after a preparation. A cause prompts only on entry: present
// now, absent before, while the character is alive. The first preparation
// a client sees (a load, a sheet opened later) has no before, so it offers
// nothing; neither does reviving with the injuries unchanged. A cause that
// clears is forgotten, so it prompts again on its next entry. Being dead
// withdraws the prompt.
export function nextDeathPrompt(previous: DeathPrompt | undefined, causes: readonly LethalCause[], dead: boolean): DeathPrompt {
  if (!previous || dead) return { causes: [...causes], pending: [] };
  const entered = causes.filter((cause) => !previous.causes.includes(cause));
  const pending = LETHAL_CAUSES.filter((cause) => causes.includes(cause) && (previous.pending.includes(cause) || entered.includes(cause)));
  return { causes: [...causes], pending };
}

// Dismissed: nothing pending until a cause clears and enters again.
export function dismissDeathPrompt(prompt: DeathPrompt): DeathPrompt {
  return { causes: prompt.causes, pending: [] };
}
