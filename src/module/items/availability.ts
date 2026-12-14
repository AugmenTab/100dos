import { identityDisplay, identityKey } from "../identity.js";

// ── Faction and civilian availability ───────────────────────────────────
//
// Two authored properties every physical Item shares (physicalItemFields):
//
// - `faction`: an unrestricted, optional Faction identity. "" is no
//   declared Faction. The authored display text is kept; comparison uses
//   the open identity normalization (identity.ts), so "UNSC" and " unsc "
//   are one Faction. The system defines no Faction vocabulary: Faction
//   Training (faction-training.ts) is matched against it later.
// - `civilian`: whether an ordinary civilian without military connections
//   can readily acquire the object on the civilian market. Unchecked, that
//   acquisition isn't presumed (military connections, the black market, a
//   campaign). It's an availability classification only: not legality,
//   ownership or who may use it. Market access is a future consumer.
//
// Both are part of the authored definition: copies keep them, and an
// Ammunition snapshot carries them, so two rounds differing in either are
// different ammunition.

export type Availability = {
  faction: string;
  civilian: boolean;
};

export const NO_FACTION = "";

// The authored Faction tidied for storage and display.
export function factionDisplay(value: string | null | undefined): string {
  return identityDisplay(value ?? "");
}

// The comparison key of a Faction; "" when none is declared.
export function factionKey(value: string | null | undefined): string {
  return identityKey(value ?? "");
}

export function hasFaction(value: string | null | undefined): boolean {
  return factionKey(value) !== "";
}

// Whether two authored Factions name the same identity (two blanks do).
export function sameFaction(a: string | null | undefined, b: string | null | undefined): boolean {
  return factionKey(a) === factionKey(b);
}

// The availability as stored, with older data (no fields) at the defaults.
export function availabilityOf(system: { faction?: unknown; civilian?: unknown } | null | undefined): Availability {
  return {
    faction: typeof system?.faction === "string" ? system.faction : NO_FACTION,
    civilian: system?.civilian === true,
  };
}
