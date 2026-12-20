import type { TemplateGeometry } from "../items/action-authoring.js";

// ── Areas and who they catch (Phase 19.6) ───────────────────────────────
//
// Everything here is in metres on the Scene's plane, with bearings in
// degrees measured as the canvas measures them (0° along +x, clockwise on
// screen because y grows downward). The preview and the final evaluation
// use these same functions. A token is caught when its centre lies in the
// shape, boundary included within a small tolerance; its footprint never
// widens the area. Pure.

export type Point = { x: number; y: number };

export type Area =
  // Blast and Kill rings under one placement; an optional sector (full
  // angle, degrees) constrains both to the same direction.
  | { kind: "radii"; blast: number | null; kill: number | null; sector: number | null }
  | { kind: "circle"; radius: number }
  | { kind: "cone"; length: number; angle: number }
  | { kind: "ray"; length: number; width: number }
  | { kind: "rectangle"; length: number; width: number };

export type Placement = {
  // Where the shape is anchored: the intended point for a Blast or a
  // selected-point shape, the user's token for a user-anchored one.
  origin: Point;
  // The shape's facing, degrees.
  direction: number;
};

export type Zone = "kill" | "blast" | "area";

export const TOLERANCE = 1e-6;

// The default full angle of a Spread: a half-width of 1 m per 20 m ahead.
export const SPREAD_ANGLE = (2 * Math.atan(1 / 20) * 180) / Math.PI;

const radians = (deg: number) => (deg * Math.PI) / 180;

// The bearing from one point to another, degrees in [0, 360); null when
// they coincide (a facing must be asked for).
export function bearing(from: Point, to: Point): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < TOLERANCE) return null;
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

// A point `metres` away along a bearing.
export function offset(from: Point, deg: number, metres: number): Point {
  return { x: from.x + Math.cos(radians(deg)) * metres, y: from.y + Math.sin(radians(deg)) * metres };
}

// A point relative to the placement: `ahead` along its direction and
// `across` to its right.
function local(p: Point, placement: Placement): { ahead: number; across: number } {
  const dx = p.x - placement.origin.x;
  const dy = p.y - placement.origin.y;
  const c = Math.cos(radians(placement.direction));
  const s = Math.sin(radians(placement.direction));
  return { ahead: dx * c + dy * s, across: -dx * s + dy * c };
}

function inSector(p: Point, placement: Placement, angle: number): boolean {
  if (angle >= 360) return true;
  const { ahead, across } = local(p, placement);
  if (Math.hypot(ahead, across) < TOLERANCE) return true;
  const off = Math.abs((Math.atan2(across, ahead) * 180) / Math.PI);
  return off <= angle / 2 + TOLERANCE;
}

// The zone a point is in, or null. In overlapping Blast and Kill a point
// is in Kill only.
export function zoneOf(area: Area, placement: Placement, p: Point): Zone | null {
  const d = distance(placement.origin, p);
  switch (area.kind) {
    case "radii": {
      if (area.sector !== null && !inSector(p, placement, area.sector)) return null;
      if (area.kill !== null && d <= area.kill + TOLERANCE) return "kill";
      if (area.blast !== null && d <= area.blast + TOLERANCE) return "blast";
      return null;
    }
    case "circle":
      return d <= area.radius + TOLERANCE ? "area" : null;
    case "cone":
      return d <= area.length + TOLERANCE && inSector(p, placement, area.angle) ? "area" : null;
    case "ray":
    case "rectangle": {
      const { ahead, across } = local(p, placement);
      return ahead >= -TOLERANCE && ahead <= area.length + TOLERANCE && Math.abs(across) <= area.width / 2 + TOLERANCE ? "area" : null;
    }
  }
}

export type Candidate = { id: string; center: Point; self?: boolean };
export type Caught = { id: string; zone: Zone; distance: number };

// Who an area catches, each once. A Spread or other user-anchored spray
// leaves its originator out unless `includeSelf`; an explosion catches
// everyone, the shooter and allies included.
export function coverage(area: Area, placement: Placement, candidates: readonly Candidate[], options: { includeSelf: boolean }): Caught[] {
  const out: Caught[] = [];
  for (const c of candidates) {
    if (c.self && !options.includeSelf) continue;
    const zone = zoneOf(area, placement, c.center);
    if (zone) out.push({ id: c.id, zone, distance: distance(placement.origin, c.center) });
  }
  return out;
}

// What a recipient takes from one shared damage roll: Kill doubles the
// total rolled damage only (never Pierce, never Blast again).
export function zoneDamage(total: number, zone: Zone): number {
  return zone === "kill" ? total * 2 : total;
}

// The areas one use places, from the authored geometry and its resolved
// numbers. `evaluate` reads a formula (null when it doesn't resolve). A
// cone under Spread without an authored angle takes the Spread default.
export function resolveArea(geometry: TemplateGeometry, evaluate: (formula: string) => number | null, spread: boolean): Area | null | "invalid" {
  if (geometry.kind === "none") return null;
  if (geometry.kind === "radii") {
    const sector = geometry.sector === null ? null : evaluate(geometry.sector);
    if (geometry.sector !== null && (sector === null || sector <= 0)) return "invalid";
    return { kind: "radii", blast: geometry.blast, kill: geometry.kill, sector };
  }
  const size = evaluate(geometry.size);
  if (size === null || size <= 0) return "invalid";
  switch (geometry.shape) {
    case "circle":
      return { kind: "circle", radius: size };
    case "cone": {
      const authored = geometry.angle.trim() === "" ? null : evaluate(geometry.angle);
      if (geometry.angle.trim() !== "" && (authored === null || authored <= 0)) return "invalid";
      const angle = authored ?? (spread ? SPREAD_ANGLE : null);
      return angle === null ? "invalid" : { kind: "cone", length: size, angle };
    }
    case "ray":
    case "rectangle": {
      const width = evaluate(geometry.width);
      return width === null || width <= 0 ? "invalid" : { kind: geometry.shape, length: size, width };
    }
  }
}

// Whether a shape turns with the aim: everything but a full circle.
export function directional(area: Area): boolean {
  return area.kind !== "circle" && !(area.kind === "radii" && area.sector === null);
}

// A rotation step from the wheel or the keyboard: 5°, or 15° with Shift.
export function rotate(direction: number, steps: number, coarse: boolean): number {
  return (((direction + steps * (coarse ? 15 : 5)) % 360) + 360) % 360;
}
