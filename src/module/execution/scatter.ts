import { type Point, bearing, distance, offset } from "./area.js";

// ── Scatter (Phase 19.6) ────────────────────────────────────────────────
//
// A missed projectile lands away from its intended point: a 1D10 direction
// relative to the attack's bearing (attacker → intended point, never
// screen north) and (1 + DoF)D10 metres, doubled beyond the weapon's
// maximum (or a revised throw range), ×4 beyond Extreme (3× the maximum;
// never for a throw), halved for a WFM
// throw. Exact values are kept; presentation rounds. A throw never lands
// behind the thrower or beyond its revised reach: an illegal landing is
// projected onto the nearest legal point and the raw one kept. Pure.

export type ScatterMode = "automatic" | "onMiss" | "never";

// Relative direction of each 1D10 face, degrees clockwise from forward.
export const SCATTER_DIRECTIONS: Readonly<Record<number, number>> = { 1: 0, 2: 0, 3: 45, 4: 90, 5: 135, 6: 180, 7: 180, 8: 225, 9: 270, 10: 315 };

// Whether a miss scatters: Automatic for thrown objects and explosives,
// On Miss for any other applicable Attack, Never never.
export function scatters(mode: ScatterMode, kind: { thrown: boolean; explosive: boolean }): boolean {
  if (mode === "never") return false;
  if (mode === "onMiss") return true;
  return kind.thrown || kind.explosive;
}

// Distance dice: one, plus one per Degree of Failure.
export const scatterDice = (degreesOfFailure: number) => 1 + Math.max(0, degreesOfFailure);

// A mortar's own pool: 5D10 per DoF (10D10 per DoF at Long). Exposed for
// a profile that marks a mortar; nothing in the alpha's data does, so a
// mortar's Scatter is adjudicated manually.
export const mortarDice = (degreesOfFailure: number, long: boolean) => Math.max(1, degreesOfFailure) * (long ? 10 : 5);

export type ScatterBand = "normal" | "beyondMaximum" | "beyondExtreme";

export function scatterDistance(dice: readonly number[], options: { band: ScatterBand; wfm: boolean }): number {
  const sum = dice.reduce((total, d) => total + d, 0);
  const multiplier = options.band === "beyondExtreme" ? 4 : options.band === "beyondMaximum" ? 2 : 1;
  return (sum * multiplier) / (options.wfm ? 2 : 1);
}

export type ScatterResult =
  | { ok: true; face: number; relative: number; heading: number; metres: number; raw: Point; landing: Point; limited: "rear" | "reach" | null }
  | { ok: false; reason: "noBearing" };

// Where a miss lands. `reach` limits a throw (its revised range), with the
// thrower at `attacker`; null leaves it unlimited.
export function scatter(attacker: Point, intended: Point, face: number, metres: number, reach: number | null, facing: number | null = null): ScatterResult {
  const forward = bearing(attacker, intended) ?? facing;
  if (forward === null) return { ok: false, reason: "noBearing" };
  const relative = SCATTER_DIRECTIONS[face] ?? 0;
  const heading = (forward + relative) % 360;
  const raw = offset(intended, heading, metres);
  if (reach === null) return { ok: true, face, relative, heading, metres, raw, landing: raw, limited: null };
  const { point, limited } = clampThrow(attacker, raw, forward, reach);
  return { ok: true, face, relative, heading, metres, raw, landing: point, limited };
}

// The nearest point of the forward half-disc (radius `reach`) around the
// thrower, facing `forward`.
export function clampThrow(attacker: Point, p: Point, forward: number, reach: number): { point: Point; limited: "rear" | "reach" | null } {
  const rad = (forward * Math.PI) / 180;
  const fx = Math.cos(rad);
  const fy = Math.sin(rad);
  let dx = p.x - attacker.x;
  let dy = p.y - attacker.y;
  let limited: "rear" | "reach" | null = null;
  const ahead = dx * fx + dy * fy;
  if (ahead < 0) {
    // Behind: onto the line through the thrower, across the bearing.
    dx -= ahead * fx;
    dy -= ahead * fy;
    limited = "rear";
  }
  const length = Math.hypot(dx, dy);
  if (length > reach) {
    dx *= reach / length;
    dy *= reach / length;
    limited ??= "reach";
  }
  return { point: { x: attacker.x + dx, y: attacker.y + dy }, limited };
}

// The band a miss's intended point lies in, from the attack's distance:
// ×2 beyond the weapon's maximum through Extreme (3×), ×4 only beyond
// Extreme. A throw's revised range has no Extreme: beyond it is ×2.
export function scatterBand(metres: number, maximum: number | null, options: { thrown?: boolean } = {}): ScatterBand {
  if (maximum === null || maximum <= 0) return "normal";
  if (!options.thrown && metres > 3 * maximum) return "beyondExtreme";
  if (metres > maximum) return "beyondMaximum";
  return "normal";
}

export { distance };
