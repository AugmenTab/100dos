import { type DeathPrompt, type LethalCause, type LethalInput, dismissDeathPrompt, lethalCauses, nextDeathPrompt } from "./death.js";

// The Foundry side of the death prompt (death.ts): which lethal causes this
// client has seen each Actor enter. Kept in this client's memory, by Actor
// UUID, never in a document: a prompt is an offer to the user in front of
// the sheet, and Dead itself is the native Status. Preparation updates it
// (Dos100Actor); it writes nothing.

const prompts = new Map<string, DeathPrompt>();

export function deadStatusId(): string {
  return CONFIG.specialStatusEffects.DEFEATED;
}

// After a preparation of a persisted world or token Actor.
export function observeDeath(uuid: string, input: LethalInput, dead: boolean): void {
  prompts.set(uuid, nextDeathPrompt(prompts.get(uuid), lethalCauses(input), dead));
}

export function pendingDeathCauses(uuid: string): readonly LethalCause[] {
  return prompts.get(uuid)?.pending ?? [];
}

export function dismissDeath(uuid: string): void {
  const prompt = prompts.get(uuid);
  if (prompt) prompts.set(uuid, dismissDeathPrompt(prompt));
}
