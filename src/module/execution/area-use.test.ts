import { describe, expect, it } from "vitest";
import type { TemplateDefinition } from "../items/action-authoring.js";
import { type AreaPlan, type PlannedChild, type Projectile, aimedDistances, areaSlots, attackEvents, finalAreas, landing, manualAim, moveLanding, needsLanding, placementFor, plannedArea, projectileArea, restoreLanding, templateCount, testRanges, wfmScatter } from "./area-use.js";
import { cardAreas } from "../chat/action-card-view.js";
import type { DerivationText } from "../derivation/labels.js";

const template = (patch: Partial<TemplateDefinition> = {}): TemplateDefinition => ({ shape: "automatic", size: "", angle: "", width: "", origin: "selectedPoint", count: "1", scatter: "automatic", ...patch });
const plan = (patch: Partial<TemplateDefinition> = {}, extra: Partial<AreaPlan> = {}): AreaPlan => ({ template: template(patch), evaluate: (f) => (Number.isFinite(Number(f)) ? Number(f) : null), spread: false, thrown: false, ...extra });

// The Launcher study: the shooter at the origin, aiming 40 m east.
const shooter = { x: 0, y: 0 };
const aim = { point: { x: 40, y: 0 }, direction: 0 };
const tokens = [
  { id: "self", center: shooter, self: true },
  { id: "vale", center: { x: 38, y: -2 } },
  { id: "rook", center: { x: 42, y: 1 } },
  { id: "kestrel", center: { x: 44, y: 5 } },
  { id: "finch", center: { x: 41, y: 11 } },
];
const launcherArea = projectileArea(plan(), { blast: 8, kill: 3 });
const projectile = (patch: Partial<Projectile> = {}): Projectile => ({ test: 1, hit: 1, succeeded: false, degreesOfFailure: 1, damage: 24, area: launcherArea === "invalid" ? null : launcherArea, ...patch });

// Text that echoes keys and their values, so assertions read the facts.
const text: DerivationText = {
  localize: (key) => key.split(".").slice(-2).join("."),
  format: (key, data) => `${key.split(".").pop()}(${Object.values(data ?? {}).join("|")})`,
  number: (value) => String(value),
} as DerivationText;

describe("what a use may place, from every planned child", () => {
  // A Burst of three: FMJ, FMJ, then a frag round with its own radii.
  const fmj = projectileArea(plan(), { blast: null, kill: null });
  const frag = projectileArea(plan(), { blast: 6, kill: 2 });
  const volley: PlannedChild[] = [
    { test: 1, hit: 1, area: fmj },
    { test: 1, hit: 2, area: fmj },
    { test: 1, hit: 3, area: frag },
  ];

  it("places a later explosive round even when the first round is standard", () => {
    expect(fmj).toBeNull();
    expect(plannedArea(volley)).toEqual({ kind: "radii", blast: 6, kill: 2, sector: null });
    expect(areaSlots(volley, 1).map((s) => s.key)).toEqual(["1.3"]);
    expect(plannedArea([{ test: 1, hit: 1, area: fmj }])).toBeNull();
    expect(plannedArea([...volley, { test: 2, hit: 1, area: "invalid" }])).toBe("invalid");
  });

  it("keeps the template's count per applicable payload, each its own aimable slot", () => {
    expect(templateCount(plan({ count: "2" }))).toBe(2);
    expect(templateCount(plan({ count: "" }))).toBe(1);
    expect([templateCount(plan({ count: "0" })), templateCount(plan({ count: "1.5" })), templateCount(plan({ count: "@x" }))]).toEqual([null, null, null]);
    const two = areaSlots([...volley, { test: 2, hit: 1, area: frag }], 2);
    expect(two.map((s) => [s.key, s.part])).toEqual([["1.3", 1], ["1.3.2", 2], ["2.1", 1], ["2.1.2", 2]]);
  });

  it("ranges each Test to its own aim, keeps a Test without an area at its target, and re-shares", () => {
    // Two launcher Tests, each with its area; shared aim at 20 m, Test 2's
    // own at 150 m: Test 2's TN and Pierce use 150 m, as its Scatter does.
    const two = areaSlots([{ test: 1, hit: 1, area: frag }, { test: 2, hit: 1, area: frag }], 1);
    const own = new Map([["2.1", { point: { x: 150, y: 0 }, direction: 0 }]]);
    expect(testRanges(2, two, own, shooter)).toEqual(["shared", 150]);
    // Back to the shared aim.
    expect(testRanges(2, two, new Map(), shooter)).toEqual(["shared", "shared"]);
    // Standard then explosive: the standard Test keeps its target's range.
    const mixed = areaSlots([{ test: 1, hit: 1, area: fmj }, { test: 2, hit: 1, area: frag }], 1);
    expect(testRanges(2, mixed, own, shooter)).toEqual([null, 150]);
    // A throw that only scatters places no area: every Test aims at the point.
    expect(testRanges(2, [], new Map(), shooter)).toEqual(["shared", "shared"]);
    // Each slot carries its own geometry, for its own preview.
    expect(two[1]!.area).toEqual({ kind: "radii", blast: 6, kill: 2, sector: null });
  });

  it("keeps a corrected distance until that Test's own aim moves", () => {
    const given = new Map<number, string>();
    const d = (rows: { distance: string }[]) => rows.map((r) => r.distance);
    // Test 1 aimed at 40 m (its own), Test 2 at the shared 20 m.
    let rows = aimedDistances([{ distance: "" }, { distance: "" }], ["40", "20"], given);
    expect(d(rows)).toEqual(["40", "20"]);
    // Test 1 corrected to 55 m; Test 2's aim (the shared one) moves to 70 m.
    rows = aimedDistances([{ distance: "55" }, rows[1]!], ["40", "70"], given);
    expect(d(rows)).toEqual(["55", "70"]);
    // Test 2 aimed on its own and back: Test 1 untouched throughout.
    rows = aimedDistances(rows, ["40", "90"], given);
    rows = aimedDistances(rows, ["40", "70"], given);
    expect(d(rows)).toEqual(["55", "70"]);
    // Test 1's own aim moves: its correction gives way.
    rows = aimedDistances(rows, ["60", "70"], given);
    expect(d(rows)).toEqual(["60", "70"]);
    // Cleared, it takes the aim's range again; unaimed, it goes back to its
    // target's, and a correction made unaimed stays.
    rows = aimedDistances([{ distance: "" }, { distance: "35" }], ["60", ""], given);
    expect(d(rows)).toEqual(["60", "35"]);
    rows = aimedDistances(rows, ["", ""], given);
    expect(d(rows)).toEqual(["", "35"]);
  });

  it("lands each of a count's areas on its own aim, sharing the payload's one damage roll", () => {
    const p = (part: number): Projectile => ({ ...projectile({ succeeded: true }), part });
    const first = landing(p(1), { point: { x: 30, y: 0 }, direction: 0 }, shooter, null, { maximum: 100, wfm: false, reach: null });
    const second = landing(p(2), { point: { x: 30, y: 20 }, direction: 0 }, shooter, null, { maximum: 100, wfm: false, reach: null });
    expect([first.part, second.part, first.final, second.final, first.damage === second.damage]).toEqual([undefined, 2, { x: 30, y: 0 }, { x: 30, y: 20 }, true]);
    const [card] = cardAreas(finalAreas([second], { origin: "selectedPoint" }, shooter, tokens), new Map(), false, text);
    expect(card!.title).toContain("part(2)");
  });
});

describe("a directional shape keeps the facing it was aimed with", () => {
  // Aimed at (10, 0) facing 90° (south, on the Scene): the preview catches
  // the token at (10, 2), never the one at (12, 0) along the attack line.
  const ahead = { id: "ahead", center: { x: 12, y: 0 } };
  const below = { id: "below", center: { x: 10, y: 2 } };
  const turned = { point: { x: 10, y: 0 }, direction: 90 };
  const shapes: [string, Partial<TemplateDefinition>, { blast: number | null; kill: number | null }][] = [
    ["sector", { angle: "45" }, { blast: 3, kill: null }],
    ["ray", { shape: "ray", size: "4", width: "1" }, { blast: null, kill: null }],
    ["rectangle", { shape: "rectangle", size: "4", width: "1" }, { blast: null, kill: null }],
  ];

  for (const [name, patch, radii] of shapes) {
    it(`places a rotated ${name} as previewed: on a hit, after Scatter, moved and restored`, () => {
      const area = projectileArea(plan(patch), radii);
      if (area === "invalid" || area === null) throw new Error(`${name} didn't resolve`);
      const p = projectile({ succeeded: true, area, damage: 10 });
      const caught = (l: ReturnType<typeof landing>) => finalAreas([l], { origin: "selectedPoint" }, shooter, [ahead, below])[0]!;
      const hit = landing(p, turned, shooter, null, { maximum: 100, wfm: false, reach: null });
      expect(hit.facing).toBe(90);
      expect([caught(hit).placement?.direction, caught(hit).recipients.map((r) => r.id)]).toEqual([90, ["below"]]);
      // A miss that scatters keeps the facing; so do a correction and its
      // restore (and a resumed record, which is this same data).
      const missed = landing({ ...p, succeeded: false }, turned, shooter, { face: 1, dice: [1] }, { maximum: 100, wfm: false, reach: null });
      expect(missed.scatter).not.toBeNull();
      expect(caught(missed).placement?.direction).toBe(90);
      const moved = moveLanding(missed, { x: 10, y: 0 });
      expect([caught(moved).placement?.direction, caught(moved).recipients.map((r) => r.id)]).toEqual([90, ["below"]]);
      expect(caught(restoreLanding(moved)).placement?.direction).toBe(90);
      const resumed = JSON.parse(JSON.stringify(moved)) as typeof moved;
      expect(caught(resumed).recipients.map((r) => r.id)).toEqual(["below"]);
    });
  }

  it("faces an aim given no facing along the attack, as the preview does", () => {
    const area = projectileArea(plan({ angle: "45" }), { blast: 3, kill: null });
    if (area === "invalid" || area === null) throw new Error("sector didn't resolve");
    const l = landing(projectile({ succeeded: true, area }), { point: { x: 10, y: 0 }, direction: null }, shooter, null, { maximum: 100, wfm: false, reach: null });
    expect(l.facing).toBe(0);
    expect(placementFor("selectedPoint", shooter, { x: 10, y: 0 }, null)?.direction).toBe(0);
    expect(finalAreas([l], { origin: "selectedPoint" }, shooter, [ahead, below])[0]!.recipients.map((r) => r.id)).toEqual(["ahead"]);
  });
});

describe("an Action use's areas", () => {
  it("lands a Launcher miss 10 m right, and the final area catches Kestrel in Blast and Finch in Kill for 24 and 48", () => {
    const p = projectile();
    expect(needsLanding(p, "automatic", false)).toEqual({ landing: true, scatters: true });
    const l = landing(p, aim, shooter, { face: 4, dice: [4, 6] }, { maximum: 100, wfm: false, reach: null });
    expect(l.scatter?.metres).toBe(10);
    expect(l.final.x).toBeCloseTo(40, 9);
    expect(l.final.y).toBeCloseTo(10, 9);
    const [area] = finalAreas([l], { origin: "selectedPoint" }, shooter, tokens);
    // Nearest first.
    expect(area!.recipients.map((r) => [r.id, r.zone, r.amount])).toEqual([["finch", "kill", 48], ["kestrel", "blast", 24]]);

    // The card keeps the face, direction, dice and distance, and each
    // recipient once with its own amount.
    const [card] = cardAreas([area!], new Map([["kestrel", { name: "Kestrel", img: null }], ["finch", { name: "Finch", img: "finch.webp" }]]), false, text);
    expect(card!.lines[0]).toBe("scatter(4|direction.90|4 + 6|10)");
    expect(card!.recipients.map((r) => [r.name, r.img, r.text])).toEqual([["Finch", "finch.webp", "recipientDamage(zone.kill|1.4|48)"], ["Kestrel", null, "recipientDamage(zone.blast|6.4|24)"]]);
  });

  it("finalizes a hit on the aim without a roll, and an explosion still catches the shooter beside it", () => {
    const hit = projectile({ succeeded: true, degreesOfFailure: 0 });
    expect(needsLanding(hit, "automatic", false)).toEqual({ landing: true, scatters: false });
    const l = landing(hit, { point: { x: 2, y: 0 }, direction: 0 }, shooter, null, { maximum: 100, wfm: false, reach: null });
    expect(l.scatter).toBeNull();
    const [area] = finalAreas([l], { origin: "selectedPoint" }, shooter, tokens);
    expect(area!.recipients.map((r) => [r.id, r.zone])).toEqual([["self", "kill"]]);
  });

  it("holds a player's miss on the aim until the GM gives the direction, then lands it from the same distance dice", () => {
    // No GM connected: the distance dice are rolled, the direction isn't.
    const waiting = landing(projectile(), aim, shooter, { face: null, dice: [4, 6] }, { maximum: 100, wfm: false, reach: null });
    expect([waiting.scatter, waiting.final, waiting.awaiting]).toEqual([null, aim.point, [4, 6]]);
    // Nobody is caught at the aim as if it had landed there by a roll: the
    // review blocks confirmation until the direction arrives.
    const directed = landing(projectile(), aim, shooter, { face: 4, dice: waiting.awaiting! }, { maximum: 100, wfm: false, reach: null });
    expect([directed.scatter?.face, directed.scatter?.metres, directed.awaiting]).toEqual([4, 10, undefined]);
    expect(directed.final.y).toBeCloseTo(10, 9);
  });

  it("moves a landing by hand and restores the rolled one without rolling again", () => {
    const rolled = landing(projectile(), aim, shooter, { face: 4, dice: [4, 6] }, { maximum: 100, wfm: false, reach: null });
    const moved = moveLanding(rolled, { x: 41, y: 2 });
    expect([moved.moved, moved.final]).toEqual([true, { x: 41, y: 2 }]);
    expect(moved.scatter).toBe(rolled.scatter);
    const back = restoreLanding(moved);
    expect([back.moved, back.final]).toEqual([false, rolled.final]);
  });

  it("doubles beyond the maximum through Extreme, quadruples only beyond Extreme, and halves a WFM throw", () => {
    const far = (metres: number, wfm = false) => landing(projectile(), { point: { x: metres, y: 0 }, direction: 0 }, shooter, { face: 1, dice: [4, 6] }, { maximum: 30, wfm, reach: null }).scatter!.metres;
    // Maximum 30: Long is (30, 60], Extreme (60, 90], beyond Extreme > 90.
    expect([far(30), far(30.01), far(60), far(61), far(90), far(90.01), far(25, true)]).toEqual([10, 20, 20, 20, 20, 40, 5]);
    // The review's case: 250 m against a 100 m maximum is within Extreme.
    expect(landing(projectile(), { point: { x: 250, y: 0 }, direction: 0 }, shooter, { face: 1, dice: [4, 6] }, { maximum: 100, wfm: false, reach: null }).scatter!.band).toBe("beyondMaximum");
  });

  it("halves Scatter for a throw made with WFM, whether the option names it or a Skill is tested with it", () => {
    const direct = { id: "a", basis: { type: "characteristic" as const, characteristic: "wfm" as const }, bonus: "", critical: { success: 1, failure: 100 } };
    const skill = { id: "b", basis: { type: "skill" as const, name: "Throwing", identifier: "throwing", characteristics: ["str" as const, "wfm" as const] }, bonus: "", critical: { success: 1, failure: 100 } };
    // The 19.2 resolver chose WFM for the Skill; with STR it doesn't halve.
    const flags = [wfmScatter(direct, { characteristic: "wfm" }), wfmScatter(skill, { characteristic: "wfm" }), wfmScatter(skill, { characteristic: "str" }), wfmScatter(direct, null)];
    expect(flags).toEqual([true, true, false, true]);
    // The same direction and 4 + 6 distance dice: 5 m for both, before limits.
    const metres = (wfm: boolean) => landing(projectile(), aim, shooter, { face: 4, dice: [4, 6] }, { maximum: 100, wfm, reach: null }).scatter!.metres;
    expect([metres(flags[0]!), metres(flags[1]!), metres(flags[2]!)]).toEqual([5, 5, 10]);
  });

  it("doubles a throw only beyond its revised range, never ×4, then halves for WFM before holding it to reach", () => {
    const knife = projectile({ area: null });
    // Reach 10 m, aimed at 40 m: ×2 (not ×4 at 4× the reach), halved for WFM.
    const l = landing(knife, { point: { x: 40, y: 0 }, direction: 0 }, shooter, { face: 1, dice: [4, 6] }, { maximum: 100, wfm: true, reach: 10 });
    expect([l.scatter!.band, l.scatter!.metres]).toEqual(["beyondMaximum", 10]);
    expect(l.final.x).toBeCloseTo(10, 9);
    expect(l.limited).toBe("reach");
  });

  it("holds a successful throw beyond its reach, and any correction, inside the forward half-disc", () => {
    const knife = projectile({ area: null, succeeded: true, degreesOfFailure: 0 });
    const hit = landing(knife, { point: { x: 15, y: 0 }, direction: 0 }, shooter, null, { maximum: null, wfm: false, reach: 10 });
    expect([hit.final.x, hit.limited]).toEqual([10, "reach"]);
    // The review's case: a correction 20 m behind a 10 m throw.
    const behind = moveLanding(hit, { x: -20, y: 0 });
    expect(behind.limited).toBe("rear");
    expect(behind.final.x).toBeCloseTo(0, 9);
    expect(behind.final.y).toBeCloseTo(0, 9);
    const wide = moveLanding(hit, { x: 6, y: 8 });
    expect([wide.final, wide.limited]).toEqual([{ x: 6, y: 8 }, null]);
    expect(restoreLanding(behind).final.x).toBeCloseTo(10, 9);
    // A launcher's landing has no such limit.
    const free = moveLanding(landing(projectile(), aim, shooter, null, { maximum: 100, wfm: false, reach: null }), { x: -20, y: 0 });
    expect([free.final, free.limited]).toEqual([{ x: -20, y: 0 }, null]);
  });

  it("keeps a thrown knife's displacement without an area, inside its revised reach", () => {
    const knife = projectile({ area: null, damage: 7 });
    expect(needsLanding(knife, "automatic", true)).toEqual({ landing: true, scatters: true });
    expect(needsLanding(knife, "automatic", false)).toEqual({ landing: false, scatters: false });
    expect(needsLanding(knife, "never", true)).toEqual({ landing: false, scatters: false });
    expect(needsLanding(knife, "onMiss", false)).toEqual({ landing: true, scatters: true });
    // Face 1, 10 m on from a 15 m aim: limited to 18 m of reach.
    const l = landing(knife, { point: { x: 15, y: 0 }, direction: 0 }, shooter, { face: 1, dice: [4, 6] }, { maximum: 18, wfm: false, reach: 18 });
    expect([l.scatter?.limited, l.limited]).toEqual(["reach", "reach"]);
    expect(l.final.x).toBeCloseTo(18, 9);
    const [area] = finalAreas([l], { origin: "selectedPoint" }, shooter, tokens);
    expect([area!.placement, area!.recipients]).toEqual([null, []]);
    expect(cardAreas([area!], new Map(), false, text)[0]!.title).toBe("displacement(1)");
  });

  it("anchors a user shape at the shooter facing the aim, and leaves the sprayer out", () => {
    // A 45 m Spread cone (half-width 1 m per 20 m) along the attack.
    const cone = projectileArea(plan({ shape: "cone", size: "45", angle: "", origin: "user" }, { spread: true }), { blast: null, kill: null });
    expect(cone).toMatchObject({ kind: "cone", length: 45 });
    expect(placementFor("user", shooter, { x: 0, y: 10 }, null)).toEqual({ origin: shooter, direction: 90 });
    expect(placementFor("user", null, { x: 0, y: 10 }, null)).toBeNull();
    const l = landing(projectile({ succeeded: true, area: cone === "invalid" ? null : cone }), { point: { x: 40, y: 0 }, direction: 0 }, shooter, null, { maximum: null, wfm: false, reach: null });
    const [area] = finalAreas([l], { origin: "user" }, shooter, tokens);
    // Vale is 3.0° off the line (beyond 2.86°), Kestrel 6.5°; the shooter
    // at the apex is left out.
    expect(area!.recipients.map((r) => r.id)).toEqual(["rook"]);
  });

  it("aims by hand from range and facing, and resolves an invalid size as invalid", () => {
    const typed = manualAim(shooter, 40, 90);
    expect(typed.point.x).toBeCloseTo(0, 9);
    expect(typed.point.y).toBeCloseTo(40, 9);
    expect(projectileArea(plan({ shape: "circle", size: "@nope" }), { blast: null, kill: null })).toBe("invalid");
    expect(projectileArea(plan({ shape: "none" }), { blast: 8, kill: 3 })).toBeNull();
    // Automatic with no radius places nothing until a round supplies one.
    expect(projectileArea(plan(), { blast: null, kill: null })).toBeNull();
    expect(projectileArea(plan(), { blast: 6, kill: null })).toEqual({ kind: "radii", blast: 6, kill: null, sector: null });
  });

  it("places an aimed shot even when another has no aim, leaving only that one to the table", () => {
    // Two Launcher shots; only the first was positioned. The first still
    // lands and catches; the second has an area but no landing: manual.
    const first = landing(projectile({ succeeded: true }), aim, shooter, null, { maximum: 100, wfm: false, reach: null });
    const areas = finalAreas([first], { origin: "selectedPoint" }, shooter, tokens);
    const reach = [1, 2].map((test) => ({ test, outcome: "success" as const, critical: false, hits: [{ round: test, target: "vale" }] }));
    const events = attackEvents(reach, ["1.1", "2.1"], areas);
    expect(events.map((e) => e.targets)).toEqual([["rook", "vale", "kestrel"], [null]]);
    // Without an area, a hit reaches its Test's target.
    expect(attackEvents(reach, [], null).map((e) => e.targets)).toEqual([["vale"], ["vale"]]);
  });

  it("rolls separate projectiles separately, even from one aim", () => {
    const a = landing(projectile({ hit: 1 }), aim, shooter, { face: 4, dice: [4, 6] }, { maximum: 100, wfm: false, reach: null });
    const b = landing(projectile({ hit: 2 }), aim, shooter, { face: 9, dice: [1, 1] }, { maximum: 100, wfm: false, reach: null });
    const areas = finalAreas([a, b], { origin: "selectedPoint" }, shooter, tokens);
    expect(areas.map((x) => x.landing.hit)).toEqual([1, 2]);
    expect(areas[1]!.landing.final.y).toBeCloseTo(-2, 9);
    // Kestrel is 8.06 m from (40, −2): just outside the 8 m Blast.
    expect(areas[1]!.recipients.map((r) => r.id)).toEqual(["vale", "rook"]);
  });
});
