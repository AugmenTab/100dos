import { describe, expect, it } from "vitest";
import { type Area, SPREAD_ANGLE, bearing, coverage, directional, resolveArea, rotate, zoneDamage, zoneOf } from "./area.js";
import { SCATTER_DIRECTIONS, clampThrow, mortarDice, scatter, scatterBand, scatterDice, scatterDistance, scatters } from "./scatter.js";
import { rowMath } from "./attack-math.js";
import { NO_TARGET_STATE } from "./attack-math.js";

const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9);
  expect(a.y).toBeCloseTo(b.y, 9);
};

describe("Launcher scatter (the final gate)", () => {
  // The attacker at the origin fires east at a point 40 m away.
  const attacker = { x: 0, y: 0 };
  const intended = { x: 40, y: 0 };
  const area: Area = { kind: "radii", blast: 8, kill: 3, sector: null };
  const tokens = [
    { id: "vale", center: { x: 38, y: -2 } },
    { id: "rook", center: { x: 42, y: 1 } },
    { id: "kestrel", center: { x: 44, y: 5 } },
    { id: "finch", center: { x: 41, y: 11 } },
  ];

  it("1 DoF, direction 4, dice 4 + 6: the impact moves 10 m right; Vale and Rook leave, Kestrel stays in Blast, Finch enters Kill", () => {
    expect(scatterDice(1)).toBe(2);
    const metres = scatterDistance([4, 6], { band: "normal", wfm: false });
    expect(metres).toBe(10);
    const result = scatter(attacker, intended, 4, metres, null);
    if (!result.ok) throw new Error("no bearing");
    // Right of an eastward attack is +y on the canvas (y grows downward).
    close(result.landing, { x: 40, y: 10 });

    const before = coverage(area, { origin: intended, direction: 0 }, tokens, { includeSelf: true });
    expect(before.map((c) => [c.id, c.zone])).toEqual([["vale", "kill"], ["rook", "kill"], ["kestrel", "blast"]]);
    const after = coverage(area, { origin: result.landing, direction: 0 }, tokens, { includeSelf: true });
    expect(after.map((c) => [c.id, c.zone])).toEqual([["kestrel", "blast"], ["finch", "kill"]]);
    expect(after.map((c) => zoneDamage(24, c.zone))).toEqual([24, 48]);
  });

  it("a WFM throw with the same dice shifts 5 m before constraints", () => {
    expect(scatterDistance([4, 6], { band: "normal", wfm: true })).toBe(5);
  });

  it("uses the attack bearing, not screen north, for every chart face", () => {
    const north = { x: 0, y: -40 };
    for (const [face, relative] of Object.entries(SCATTER_DIRECTIONS)) {
      const result = scatter(attacker, north, Number(face), 1, null);
      if (!result.ok) throw new Error("no bearing");
      expect(result.heading).toBeCloseTo((270 + relative) % 360, 9);
    }
    // Face 1 on a north-east attack lands further north-east.
    const ne = scatter(attacker, { x: 10, y: -10 }, 1, Math.SQRT2, null);
    if (!ne.ok) throw new Error("no bearing");
    close(ne.landing, { x: 11, y: -11 });
    expect(scatter(attacker, attacker, 1, 3, null)).toEqual({ ok: false, reason: "noBearing" });
    // A facing chosen for a coincident point.
    const faced = scatter(attacker, attacker, 4, 3, null, 0);
    if (!faced.ok) throw new Error("no facing");
    close(faced.landing, { x: 0, y: 3 });
  });

  it("rolls one die at 0 DoF and multiplies beyond the maximum and Extreme", () => {
    expect(scatterDice(0)).toBe(1);
    expect(scatterBand(50, 40)).toBe("beyondMaximum");
    // Extreme runs through 3× the maximum; ×4 starts just beyond it.
    expect(scatterBand(90, 40)).toBe("beyondMaximum");
    expect(scatterBand(120, 40)).toBe("beyondMaximum");
    expect(scatterBand(120.5, 40)).toBe("beyondExtreme");
    expect(scatterBand(120.5, 40, { thrown: true })).toBe("beyondMaximum");
    expect(scatterBand(40, 40)).toBe("normal");
    expect(scatterDistance([7], { band: "beyondMaximum", wfm: false })).toBe(14);
    expect(scatterDistance([7], { band: "beyondExtreme", wfm: true })).toBe(14);
    expect(mortarDice(2, false)).toBe(10);
    expect(mortarDice(2, true)).toBe(20);
  });

  it("never lets a throw land behind the thrower or beyond its revised reach, keeping the raw point", () => {
    // Back (face 6) from a point 2 m ahead, 10 m: raw is 8 m behind.
    const back = scatter(attacker, { x: 2, y: 0 }, 6, 10, 20);
    if (!back.ok) throw new Error("no bearing");
    close(back.raw, { x: -8, y: 0 });
    close(back.landing, { x: 0, y: 0 });
    expect(back.limited).toBe("rear");
    const far = clampThrow(attacker, { x: 30, y: 0 }, 0, 20);
    close(far.point, { x: 20, y: 0 });
    expect(far.limited).toBe("reach");
  });

  it("scatters by mode: Automatic for thrown and explosive, On Miss for anything, Never never", () => {
    expect(scatters("automatic", { thrown: true, explosive: false })).toBe(true);
    expect(scatters("automatic", { thrown: false, explosive: false })).toBe(false);
    expect(scatters("onMiss", { thrown: false, explosive: false })).toBe(true);
    expect(scatters("never", { thrown: true, explosive: true })).toBe(false);
  });
});

describe("areas", () => {
  const at = { origin: { x: 0, y: 0 }, direction: 0 };

  it("includes a centre exactly on the boundary and ignores a large footprint whose centre is outside", () => {
    expect(zoneOf({ kind: "circle", radius: 5 }, at, { x: 5, y: 0 })).toBe("area");
    expect(zoneOf({ kind: "circle", radius: 5 }, at, { x: 5.001, y: 0 })).toBeNull();
    expect(zoneOf({ kind: "radii", blast: 6, kill: null, sector: null }, at, { x: 0, y: 6 })).toBe("blast");
    expect(zoneOf({ kind: "radii", blast: null, kill: 3, sector: null }, at, { x: 3, y: 0 })).toBe("kill");
  });

  it("a directional explosive (Light Satchel, 45°, Blast 6, Kill 3) is safe behind", () => {
    const satchel: Area = { kind: "radii", blast: 6, kill: 3, sector: 45 };
    expect(zoneOf(satchel, at, { x: 2, y: 0 })).toBe("kill");
    expect(zoneOf(satchel, at, { x: 5, y: 1 })).toBe("blast");
    expect(zoneOf(satchel, at, { x: -2, y: 0 })).toBeNull();
    expect(zoneOf(satchel, at, { x: 3, y: 3 })).toBeNull();
    expect(directional(satchel)).toBe(true);
    expect(directional({ kind: "radii", blast: 6, kill: 3, sector: null })).toBe(false);
  });

  it("a Spread anchors at the user, defaults to 1 m per 20 m and leaves the shooter out", () => {
    expect(SPREAD_ANGLE).toBeCloseTo(5.725, 3);
    const spray = resolveArea({ kind: "shape", shape: "cone", size: "40", angle: "", width: "" }, (f) => Number(f), true);
    expect(spray).toEqual({ kind: "cone", length: 40, angle: SPREAD_ANGLE });
    const explicit = resolveArea({ kind: "shape", shape: "cone", size: "10", angle: "90", width: "" }, (f) => Number(f), true);
    expect(explicit).toMatchObject({ angle: 90 });
    const caught = coverage(spray as Area, at, [{ id: "self", center: { x: 0, y: 0 }, self: true }, { id: "edge", center: { x: 20, y: 1 } }, { id: "wide", center: { x: 20, y: 1.1 } }], { includeSelf: false });
    expect(caught.map((c) => c.id)).toEqual(["edge"]);
    expect(resolveArea({ kind: "shape", shape: "cone", size: "10", angle: "", width: "" }, (f) => Number(f), false)).toBe("invalid");
  });

  it("rays and rectangles run ahead of their origin, within half their width each side", () => {
    const ray: Area = { kind: "ray", length: 10, width: 2 };
    expect(zoneOf(ray, { origin: { x: 0, y: 0 }, direction: 90 }, { x: 1, y: 10 })).toBe("area");
    expect(zoneOf(ray, { origin: { x: 0, y: 0 }, direction: 90 }, { x: 1.01, y: 5 })).toBeNull();
    expect(zoneOf(ray, { origin: { x: 0, y: 0 }, direction: 90 }, { x: 0, y: -0.5 })).toBeNull();
  });

  it("rotates 5° a step, 15° with Shift, and measures bearings clockwise on screen", () => {
    expect(rotate(355, 1, false)).toBe(0);
    expect(rotate(0, -1, true)).toBe(345);
    expect(bearing({ x: 0, y: 0 }, { x: 0, y: 10 })).toBe(90);
  });
});

describe("Spread in the Test math", () => {
  const text = new Proxy({}, { get: (_t, key) => String(key) }) as Parameters<typeof rowMath>[1];
  const base = { family: "ranged" as const, prepared: [{ label: "WFR", value: 50 }], firingBonus: 0, situational: 0, attackModifier: 0, switches: 0, bands: { type: "optimal" as const, min: 10, max: 30 }, perceptiveRange: null, unbracedLongBarrel: false, shortRangePenalty: false, state: NO_TARGET_STATE, rounds: [], called: false, spread: true };
  it("adds +10, a die at Close and Point Blank, removes one at Long and another at Extreme", () => {
    expect(rowMath({ ...base, distance: 2 }, text)).toMatchObject({ target: 85, diceDelta: 2, pointBlankSpread: true });
    expect(rowMath({ ...base, distance: 20 }, text)).toMatchObject({ target: 60, diceDelta: 0 });
    expect(rowMath({ ...base, distance: 40 }, text)).toMatchObject({ diceDelta: -1, damage: "halfPierce" });
    expect(rowMath({ ...base, distance: 70 }, text)).toMatchObject({ diceDelta: -2, damage: "noPierce" });
  });
  it("a chemical sprayer can't damage beyond its maximum", () => {
    expect(rowMath({ ...base, distance: 40, limitToMax: true }, text).damage).toBe("none");
  });
});
