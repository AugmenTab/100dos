import { type Contributions } from "./contribution.js";
import { type MythicCharacteristicId } from "./base-mythic-characteristics.js";

// A prepared Mythic Characteristic. Nothing is stored on the Actor: each
// axis comes from the selected Race, else Soldier Type (see
// derivation/composition.ts).
export type MythicCharacteristic = {
  value: number;
  contributions: Contributions;
};

// Per axis: null means the character doesn't have that Mythic
// Characteristic, which differs from having it at zero.
export type MythicCharacteristics = Record<MythicCharacteristicId, MythicCharacteristic | null>;
