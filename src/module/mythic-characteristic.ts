import { type Contributions } from "./contribution.js";
import { type MythicCharacteristicId } from "./base-mythic-characteristics.js";

// A prepared Mythic Characteristic (see derivation/characteristics.ts).
// The foundation comes from the composition (the selected Race, else the
// selected Soldier Type); the Actor stores only its personal advancement
// counts (`system.mythicAdvances`).
export type MythicCharacteristic = {
  // The foundational value, or null when the Characteristic exists only
  // because Changes establish it (the foundation is absent).
  base: number | null;
  // The applied personal advancement count (0–2), and where it comes from.
  advancement: number;
  advancementContributions: Contributions;
  advancesAtCap: boolean;
  value: number;
  contributions: Contributions;
};

// Per axis: null means the character doesn't have that Mythic
// Characteristic, which differs from having it at zero.
export type MythicCharacteristics = Record<MythicCharacteristicId, MythicCharacteristic | null>;
