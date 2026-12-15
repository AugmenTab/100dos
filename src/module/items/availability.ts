import { identityDisplay, identityKey } from "../identity.js";

// ── Faction ──────────────────────────────────────────────────────────────
//
// Every physical Item authors `faction` (physicalItemFields): an
// unrestricted, optional Faction identity. "" is no declared Faction. The
// authored display text is kept; comparison uses the open identity
// normalization (identity.ts), so "UNSC" and " unsc " are one Faction.
// The system defines no Faction vocabulary: Faction Training
// (faction-training.ts) is matched against it later.
//
// Faction is part of the authored definition: copies keep it, and an
// Ammunition snapshot carries it, so two rounds of different Factions are
// different ammunition. Anything else about where an object can be had
// (civilian markets, say) is ordinary authored Tags.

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

// The Faction as stored, with older data (no field) as none.
export function factionOf(system: { faction?: unknown } | null | undefined): string {
  return typeof system?.faction === "string" ? system.faction : NO_FACTION;
}
