// ── Throw distance (Phase 19.5) ─────────────────────────────────────────
//
// Distance in metres = (STR modifier + Mythic STR) × (15 − weight steps +
// grip adjustment − DoF), then halved for a Sloppy grip and for one hand
// without [DW]/[OH]. A multiplier below zero but above −10 throws half the
// STR modifier in metres; at −10 or lower, above Carry Weight or below
// 0.5 m nothing can be thrown. The final range rounds down. Weight steps
// count whole increments of the table's band, in grams, so 0.4 kg never
// drifts.

export type Grip = "solid" | "slight" | "partial" | "sloppy" | "aerodynamic";

export const GRIPS: readonly Grip[] = ["solid", "slight", "partial", "sloppy", "aerodynamic"];

export const GRIP_TO_HIT: Record<Grip, number> = { solid: 0, slight: -20, partial: -20, sloppy: -30, aerodynamic: 0 };
const GRIP_MULTIPLIER: Record<Grip, number> = { solid: 0, slight: 0, partial: -2, sloppy: -2, aerodynamic: 4 };

// [STR modifier ceiling, reduction, per grams]
const BANDS: readonly [number, number, number][] = [
  [2, 2, 100],
  [4, 1, 100],
  [6, 1, 200],
  [9, 1, 500],
  [12, 1, 1000],
  [18, 1, 5000],
  [25, 1, 10000],
];

// Weight reduction steps, or null where the table has no band (an
// unsupported STR modifier is never extrapolated).
export function weightSteps(strengthModifier: number, kilograms: number): number | null {
  if (strengthModifier < 1) return null;
  const band = BANDS.find(([ceiling]) => strengthModifier <= ceiling);
  if (!band) return null;
  const grams = Math.round(kilograms * 1000);
  return Math.floor(grams / band[2]) * band[1];
}

export type ThrowInput = {
  strengthModifier: number;
  mythicStrength: number;
  kilograms: number;
  grip: Grip;
  // One hand on a weapon that isn't [DW]/[OH].
  oneHandHeavy: boolean;
  degreesOfFailure: number;
  carryWeight: number | null;
};

export type ThrowResult =
  | { ok: true; metres: number; multiplier: number; steps: number }
  | { ok: false; reason: "unsupported" | "tooHeavy" | "tooShort"; multiplier: number | null };

export function throwDistance(input: ThrowInput): ThrowResult {
  const steps = weightSteps(input.strengthModifier, input.kilograms);
  if (steps === null) return { ok: false, reason: "unsupported", multiplier: null };
  const multiplier = 15 - steps + GRIP_MULTIPLIER[input.grip] - Math.max(0, input.degreesOfFailure);
  if (multiplier <= -10) return { ok: false, reason: "tooHeavy", multiplier };
  if (input.carryWeight !== null && input.kilograms > input.carryWeight) return { ok: false, reason: "tooHeavy", multiplier };
  const strength = input.strengthModifier + input.mythicStrength;
  let metres = multiplier < 0 ? input.strengthModifier / 2 : strength * multiplier;
  if (input.grip === "sloppy") metres /= 2;
  if (input.oneHandHeavy) metres /= 2;
  if (metres < 0.5) return { ok: false, reason: "tooShort", multiplier };
  return { ok: true, metres: Math.floor(metres), multiplier, steps };
}
