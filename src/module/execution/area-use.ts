import type { TemplateDefinition, TemplateOrigin } from "../items/action-authoring.js";
import { templateGeometry } from "../items/action-authoring.js";
import { type Area, type Candidate, type Caught, type Placement, type Point, bearing, coverage, distance, offset, resolveArea, zoneDamage } from "./area.js";
import { type ScatterBand, type ScatterMode, type ScatterResult, clampThrow, scatter, scatterBand, scatterDistance, scatters } from "./scatter.js";

// ── An Action use's areas, from aim to final landing (Phase 19.6) ───────
//
// One aim per use (shared by every projectile: the alpha's reuse of one
// intended point). Each performed projectile with an area, or a missed
// one that scatters, becomes a landing: a hit lands on the aim at once; a
// miss rolls its own Scatter, which the player confirms (or moves, or
// restores) before anything is placed. Coverage is recomputed from the
// final positions. Pure; metres throughout.

export type Aim = { point: Point; direction: number | null };

export type AreaRound = { blast: number | null; kill: number | null };

export type AreaPlan = {
  template: TemplateDefinition;
  evaluate: (formula: string) => number | null;
  spread: boolean;
  thrown: boolean;
};

// The area one projectile places, or null; "invalid" when its geometry
// can't be resolved (blocks rolling).
export function projectileArea(plan: AreaPlan, round: AreaRound): Area | null | "invalid" {
  return resolveArea(templateGeometry(plan.template, round), plan.evaluate, plan.spread);
}

export const isExplosive = (area: Area | null) => area?.kind === "radii";

// Where the shape sits and faces for an aim: a user-anchored shape at the
// shooter facing the aim; a selected-point shape on the aim, facing along
// the attack (or the chosen facing).
export function placementFor(origin: TemplateOrigin, shooter: Point | null, landing: Point, facing: number | null): Placement | null {
  if (origin === "user") {
    if (!shooter) return null;
    return { origin: shooter, direction: bearing(shooter, landing) ?? facing ?? 0 };
  }
  return { origin: landing, direction: facing ?? (shooter ? bearing(shooter, landing) : null) ?? 0 };
}

export type Projectile = {
  // The Test (1-based) and the hit within it (1-based).
  test: number;
  hit: number;
  // The Test hit: its projectile lands on the aim.
  succeeded: boolean;
  degreesOfFailure: number;
  // This hit's rolled damage total, or null when nothing was rolled.
  damage: number | null;
  area: Area | null;
};

// `face` is the GM's direction die: null while no GM has given it.
export type ScatterRoll = { face: number | null; dice: number[] };

export type Landing = {
  test: number;
  hit: number;
  succeeded: boolean;
  area: Area | null;
  damage: number | null;
  aim: Point;
  scatter: (Extract<ScatterResult, { ok: true }> & { dice: number[]; band: ScatterBand }) | null;
  // Where it lands now (the rolled point, or the player's correction).
  final: Point;
  moved: boolean;
  // A throw's legal landing area: the forward half-disc of its revised
  // reach around the thrower. Every landing of a throw stays inside it,
  // a hit, a Scatter or a correction alike; `limited` says what moved it.
  limit: { origin: Point; forward: number; reach: number } | null;
  limited: "rear" | "reach" | null;
  // A scatter waiting on the GM's direction: its distance dice, already
  // rolled. It holds the aim until the direction is given.
  awaiting?: number[] | null;
};

// A point held to a throw's limit.
function within(limit: Landing["limit"], p: Point): { point: Point; limited: "rear" | "reach" | null } {
  return limit ? clampThrow(limit.origin, p, limit.forward, limit.reach) : { point: p, limited: null };
}

// Which projectiles leave a landing: every one with an area, and every
// miss that scatters (a thrown knife records its displacement without an
// area).
export function needsLanding(p: Projectile, mode: ScatterMode, thrown: boolean): { landing: boolean; scatters: boolean } {
  const scattering = !p.succeeded && scatters(mode, { thrown, explosive: isExplosive(p.area) });
  return { landing: p.area !== null || scattering, scatters: scattering };
}

// A landing from its rolls. `maximum` is the weapon's optimal maximum;
// `reach` is a throw's revised range (its ×2 band and its limit), 0 when
// the failure left none.
export function landing(
  p: Projectile,
  aim: Aim,
  shooter: Point | null,
  roll: ScatterRoll | null,
  options: { maximum: number | null; wfm: boolean; reach: number | null },
): Landing {
  const forward = shooter ? (bearing(shooter, aim.point) ?? aim.direction) : null;
  const limit = shooter && options.reach !== null && forward !== null ? { origin: shooter, forward, reach: options.reach } : null;
  const base = { test: p.test, hit: p.hit, succeeded: p.succeeded, area: p.area, damage: p.damage, aim: aim.point, moved: false, limit };
  if (!roll || !shooter) {
    const held = within(limit, aim.point);
    return { ...base, scatter: null, final: held.point, limited: held.limited };
  }
  if (roll.face === null) {
    const held = within(limit, aim.point);
    return { ...base, scatter: null, final: held.point, limited: held.limited, awaiting: roll.dice };
  }
  const thrown = options.reach !== null;
  const band = scatterBand(distance(shooter, aim.point), thrown ? options.reach : options.maximum, { thrown });
  const metres = scatterDistance(roll.dice, { band, wfm: options.wfm });
  const result = scatter(shooter, aim.point, roll.face, metres, options.reach, aim.direction);
  if (!result.ok) {
    const held = within(limit, aim.point);
    return { ...base, scatter: null, final: held.point, limited: held.limited };
  }
  return { ...base, scatter: { ...result, dice: roll.dice, band }, final: result.landing, limited: result.limited };
}

// A correction; a throw's stays inside its legal half-disc.
export function moveLanding(l: Landing, to: Point): Landing {
  const held = within(l.limit, to);
  return { ...l, final: held.point, limited: held.limited, moved: true };
}

export function restoreLanding(l: Landing): Landing {
  if (l.scatter?.ok) return { ...l, final: l.scatter.landing, limited: l.scatter.limited, moved: false };
  const held = within(l.limit, l.aim);
  return { ...l, final: held.point, limited: held.limited, moved: false };
}

export type Recipient = Caught & { amount: number | null };

export type FinalArea = { landing: Landing; placement: Placement | null; recipients: Recipient[] };

// Who each final area catches, and what they take from that projectile's
// one damage roll (Kill doubles the total). Explosions catch the shooter
// and allies too; a user-anchored spray leaves its shooter out.
export function finalAreas(landings: readonly Landing[], plan: { origin: TemplateOrigin }, shooter: Point | null, candidates: readonly Candidate[]): FinalArea[] {
  return landings.map((l) => {
    if (!l.area) return { landing: l, placement: null, recipients: [] };
    const placement = placementFor(plan.origin, shooter, l.final, l.scatter?.ok ? l.scatter.heading : null);
    if (!placement) return { landing: l, placement: null, recipients: [] };
    const includeSelf = l.area.kind === "radii" || plan.origin !== "user";
    // Nearest first: the centre of the area outward.
    const caught = coverage(l.area, placement, candidates, { includeSelf }).sort((a, b) => a.distance - b.distance);
    return { landing: l, placement, recipients: caught.map((c) => ({ ...c, amount: l.damage === null ? null : zoneDamage(l.damage, c.zone) })) };
  });
}

// The aim from a manual entry (no canvas): metres ahead along a bearing
// from the shooter.
export function manualAim(shooter: Point, metres: number, bearingDeg: number): Aim {
  return { point: offset(shooter, bearingDeg, metres), direction: bearingDeg };
}
