import type { TemplateDefinition, TemplateOrigin, TestOption } from "../items/action-authoring.js";
import type { ActionTest } from "./test-choice.js";
import { type TestEvent, attackEvent } from "./deliveries.js";
import { templateGeometry } from "../items/action-authoring.js";
import { type Area, type Candidate, type Caught, type Placement, type Point, bearing, coverage, distance, offset, resolveArea, zoneDamage } from "./area.js";
import { type ScatterBand, type ScatterMode, type ScatterResult, clampThrow, scatter, scatterBand, scatterDistance, scatters } from "./scatter.js";

// ── An Action use's areas, from aim to final landing (Phase 19.6) ───────
//
// One intended point shared by every area of a use, unless an area is
// given its own aim. Each performed projectile with an area places the
// template's count of areas, each its own landing; a missed one that
// scatters without an area still records its displacement. A hit lands on
// its aim at once; a miss rolls its own Scatter, which the player confirms
// (or moves, or restores) before anything is placed. Coverage is
// recomputed from the final positions. Pure; metres throughout.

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

// The template's count of areas per applicable payload: a positive whole
// number, 1 when unset; null when it doesn't resolve (blocks rolling).
export function templateCount(plan: AreaPlan): number | null {
  const formula = plan.template.count.trim();
  if (formula === "") return 1;
  const value = plan.evaluate(formula);
  return value !== null && Number.isInteger(value) && value >= 1 ? value : null;
}

// One planned child of the use: its Test, its place in the Test (1-based)
// and the area its round places, if any.
export type PlannedChild = { test: number; hit: number; area: Area | null | "invalid" };

// Every area a use may place, before rolling: the count of areas for each
// planned child that has one, in firing order. The slot key names a
// child's area ("test.hit" or, past the first of a count, "test.hit.part").
export type AreaSlot = { key: string; test: number; hit: number; part: number; area: Area };

export const slotKey = (test: number, hit: number, part: number) => (part > 1 ? `${test}.${hit}.${part}` : `${test}.${hit}`);

export function areaSlots(children: readonly PlannedChild[], count: number): AreaSlot[] {
  return children.flatMap((c) =>
    c.area === null || c.area === "invalid" ? [] : Array.from({ length: count }, (_, i) => ({ key: slotKey(c.test, c.hit, i + 1), test: c.test, hit: c.hit, part: i + 1, area: c.area as Area })),
  );
}

// Where each Test's range comes from, for an aim at a point: the distance
// to its first area's own aim, "shared" for the shared aim, or null when
// the Test places no area (a standard round in a mixed sequence keeps its
// target's range). A use that places no area at all (a thrown object that
// only scatters) aims every Test at the shared point.
export function testRanges(tests: number, slots: readonly AreaSlot[], own: ReadonlyMap<string, Aim>, shooter: Point | null): ("shared" | number | null)[] {
  return Array.from({ length: tests }, (_, i) => {
    if (slots.length === 0) return "shared";
    const slot = slots.find((s) => s.test === i + 1);
    if (!slot) return null;
    const mine = own.get(slot.key);
    return mine && shooter ? distance(shooter, mine.point) : "shared";
  });
}

// Each row's distance against the range its aim gives now (`ranges`, ""
// for a row without one), with `given` holding the range the aim last gave
// each row (updated here). A row's distance follows its own aim when that
// aim's range changes; while it doesn't, the row stays as it is, so a
// distance typed over it (a correction) survives another row's or the
// shared aim moving. Cleared, it takes the aim's range again; unaimed, a
// range the aim gave goes back to the target's ("").
export function aimedDistances<R extends { distance: string }>(rows: readonly R[], ranges: readonly string[], given: Map<number, string>): R[] {
  return rows.map((row, i) => {
    const range = ranges[i] ?? "";
    const was = given.get(i);
    if (range === "") {
      given.delete(i);
      return was !== undefined && row.distance === was ? { ...row, distance: "" } : row;
    }
    if (was === range && row.distance !== "") return row;
    given.set(i, range);
    return { ...row, distance: range };
  });
}

// The first area any planned child places (the preview's shape), "invalid"
// when any child's can't resolve, or null when none places one.
export function plannedArea(children: readonly PlannedChild[]): Area | null | "invalid" {
  if (children.some((c) => c.area === "invalid")) return "invalid";
  return children.find((c) => c.area !== null)?.area ?? null;
}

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
  // Which of the template's count of areas (1-based); absent for the first.
  part?: number;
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
  part?: number;
  succeeded: boolean;
  area: Area | null;
  damage: number | null;
  aim: Point;
  // The facing chosen with the aim (the preview's): a directional shape
  // keeps it wherever the landing moves. Scatter's heading describes the
  // displacement, never the shape's facing.
  facing: number | null;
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
  // The facing the preview showed for this aim (placementFor's rule).
  const facing = aim.direction ?? (shooter ? bearing(shooter, aim.point) : null);
  const base = { test: p.test, hit: p.hit, ...(p.part && p.part > 1 ? { part: p.part } : {}), succeeded: p.succeeded, area: p.area, damage: p.damage, aim: aim.point, facing, moved: false, limit };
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
    // A selected-point shape faces as it was aimed, wherever it landed.
    const placement = placementFor(plan.origin, shooter, l.final, l.facing ?? null);
    if (!placement) return { landing: l, placement: null, recipients: [] };
    const includeSelf = l.area.kind === "radii" || plan.origin !== "user";
    // Nearest first: the centre of the area outward.
    const caught = coverage(l.area, placement, candidates, { includeSelf }).sort((a, b) => a.distance - b.distance);
    return { landing: l, placement, recipients: caught.map((c) => ({ ...c, amount: l.damage === null ? null : zoneDamage(l.damage, c.zone) })) };
  });
}

// Who each hit of an Attack reaches when it has no area: its Test's target.
export type HitPlan = { test: number; outcome: TestEvent["outcome"]; critical: boolean; hits: { round: number | null; target: string | null }[] };

// Each Test's event from what its hits reached. A hit with an area (its
// "test.hit" in `areaHits`) reaches the final coverage of its placed
// areas; one with none placed (no aim, no Scene) is left for manual
// resolution (null). Any other hit reaches its Test's target.
export function attackEvents(reach: readonly HitPlan[], areaHits: readonly string[], areas: readonly FinalArea[] | null): TestEvent[] {
  const covered = new Map<string, FinalArea[]>();
  for (const a of areas ?? []) {
    const key = `${a.landing.test}.${a.landing.hit}`;
    covered.set(key, [...(covered.get(key) ?? []), a]);
  }
  const withArea = new Set(areaHits);
  return reach.map((t) =>
    attackEvent(t.test, t.outcome, t.critical, t.hits.map((h, j) => {
      const key = `${t.test}.${j + 1}`;
      const placed = (covered.get(key) ?? []).filter((a) => a.placement);
      const recipients = placed.length ? [...new Set(placed.flatMap((a) => a.recipients.map((r) => r.id)))] : withArea.has(key) ? [null] : [h.target];
      return { round: h.round, recipients };
    })),
  );
}

// Whether a use's Scatter halves for Warfare Melee (WFM): the
// Characteristic the Test is actually made with, through the 19.2
// resolver, whether the option names it or a Skill is tested with it.
export function wfmScatter(option: TestOption, test: Pick<ActionTest, "characteristic"> | null): boolean {
  const used = test?.characteristic ?? (option.basis.type === "characteristic" ? option.basis.characteristic : null);
  return used === "wfm";
}

// The aim from a manual entry (no canvas): metres ahead along a bearing
// from the shooter.
export function manualAim(shooter: Point, metres: number, bearingDeg: number): Aim {
  return { point: offset(shooter, bearingDeg, metres), direction: bearingDeg };
}
