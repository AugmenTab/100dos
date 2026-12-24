import { type Area, type Candidate, type Placement, type Point, TOLERANCE, directional, rotate, zoneOf } from "../../execution/area.js";
import { supercombineCaught } from "../../execution/apply-damage-run.js";
import type { FinalArea } from "../../execution/area-use.js";
import type { TestMessageMode } from "../../chat/test-card.js";

// ── Areas on the Scene (Phase 19.6) ─────────────────────────────────────
//
// The Foundry side of placement: the viewed Scene's frame (metres per
// pixel, only when it measures in metres), token centres from their
// documents (no canvas needed), the local aim preview (canvas only; it
// writes nothing and broadcasts no targets), and the persistent Region
// documents a confirmed use leaves. Foundry 14 folds measured templates
// into Regions (client/documents/measured-template.mjs), so areas are
// Regions with circle, cone, line and rectangle shapes.

type TokenDoc = { id: string; name: string | null; x: number; y: number; width: number; height: number; hidden: boolean; disposition: number; actor: Actor | null };
type SceneDoc = {
  id: string;
  grid: { size: number; distance: number; units: string };
  tokens: Collection<TokenDoc>;
  createEmbeddedDocuments(type: "Region", data: object[]): Promise<{ id: string }[]>;
};
type PixiPoint = { x: number; y: number };
type FederatedEvent = { button: number; altKey: boolean; shiftKey: boolean; getLocalPosition(target: unknown): PixiPoint; stopPropagation(): void };
type Graphics = {
  clear(): Graphics;
  lineStyle(width: number, color: number, alpha?: number): Graphics;
  beginFill(color: number, alpha?: number): Graphics;
  endFill(): Graphics;
  drawCircle(x: number, y: number, r: number): Graphics;
  drawPolygon(points: number[]): Graphics;
  moveTo(x: number, y: number): Graphics;
  lineTo(x: number, y: number): Graphics;
  destroy(): void;
};
const env = globalThis as unknown as {
  canvas?: {
    ready?: boolean;
    scene?: SceneDoc | null;
    stage?: { scale: { x: number }; on(event: string, fn: (e: FederatedEvent) => void): void; off(event: string, fn: (e: FederatedEvent) => void): void };
    animatePan?(view: { x: number; y: number; duration?: number }): Promise<void>;
    app?: { view?: HTMLCanvasElement };
    controls?: { addChild(child: unknown): void; removeChild(child: unknown): void };
    grid?: { getSnappedPoint(point: PixiPoint, options: { mode: number }): PixiPoint };
    activeLayer?: { activate(): void } | null;
  };
  PIXI?: { Graphics: new () => Graphics };
  CONST: { GRID_SNAPPING_MODES: { CENTER: number; VERTEX: number }; REGION_VISIBILITY: { ALWAYS: number; OBSERVER: number; GAMEMASTER: number } };
  game: { scenes?: { viewed?: SceneDoc | null; active?: SceneDoc | null; get(id: string): SceneDoc | undefined }; user?: { isGM: boolean; can(permission: string): boolean } };
};

const METRES = ["m", "meter", "meters", "metre", "metres"];

export type SceneFrame = { scene: SceneDoc; pixelsPerMetre: number };

// The Scene areas are placed on: the canvas's, or with the canvas off
// (where nothing is "viewed") the active one. Null when there is none or
// it doesn't measure in metres.
// `sceneId` names a particular Scene (a use resumed later, wherever the
// canvas is now).
export function sceneFrame(sceneId?: string | null): SceneFrame | null {
  const scene = sceneId !== undefined
    ? (sceneId ? (env.game.scenes?.get(sceneId) ?? null) : null)
    : (env.canvas?.scene ?? env.game.scenes?.viewed ?? env.game.scenes?.active ?? null);
  if (!scene) return null;
  const { size, distance, units } = scene.grid;
  if (!METRES.includes((units ?? "").trim().toLowerCase()) || !(size > 0) || !(distance > 0)) return null;
  return { scene, pixelsPerMetre: size / distance };
}

export const toMetres = (frame: SceneFrame, p: PixiPoint): Point => ({ x: p.x / frame.pixelsPerMetre, y: p.y / frame.pixelsPerMetre });
export const toPixels = (frame: SceneFrame, p: Point): PixiPoint => ({ x: p.x * frame.pixelsPerMetre, y: p.y * frame.pixelsPerMetre });

function centre(frame: SceneFrame, token: TokenDoc): Point {
  const size = frame.scene.grid.size;
  return toMetres(frame, { x: token.x + (token.width * size) / 2, y: token.y + (token.height * size) / 2 });
}

// Every token an area could catch, by its centre in metres, and whether
// it shares the shooter's disposition. A hidden token is only a candidate
// for a GM (it is never revealed to a player).
export type SceneCandidate = Candidate & { name: string; friendly: boolean; hidden: boolean; img: string | null; tokenUuid: string; actorUuid: string | null };

export function candidates(frame: SceneFrame, shooterTokenId: string | null): SceneCandidate[] {
  const gm = !!env.game.user?.isGM;
  const shooter = shooterTokenId ? frame.scene.tokens.get(shooterTokenId) : undefined;
  return Array.from(frame.scene.tokens)
    .filter((t) => gm || !t.hidden)
    .map((t) => ({
      id: t.id,
      name: t.name ?? t.actor?.name ?? "",
      center: centre(frame, t),
      self: t.id === shooterTokenId,
      friendly: !!shooter && t.id !== shooterTokenId && t.disposition === shooter.disposition,
      // Caught, it's named only where the audience may see it.
      hidden: !!t.hidden,
      img: (t as unknown as { texture?: { src?: string | null } }).texture?.src ?? t.actor?.img ?? null,
      tokenUuid: (t as unknown as { uuid: string }).uuid,
      actorUuid: t.actor?.uuid ?? null,
    }));
}

// Who else a Supercombine's Blast (1 m) catches around a token. Null when
// that can't be measured: no token or Scene, a Scene not in metres, or a
// token this user isn't shown.
export function supercombineBystanders(token: { id: string; parent?: { id: string } | null } | null): SceneCandidate[] | null {
  const frame = token?.parent ? sceneFrame(token.parent.id) : null;
  return token && frame ? supercombineCaught(candidates(frame, token.id)) : null;
}

// The shooter's token on the frame's Scene: the one it acts through, or
// else its first token there.
export function shooterToken(frame: SceneFrame, actor: Actor, preferred: string | null): string | null {
  if (preferred && frame.scene.tokens.get(preferred)) return preferred;
  return Array.from(frame.scene.tokens).find((t) => t.actor?.id === actor.id)?.id ?? null;
}

export function shooterPoint(frame: SceneFrame, tokenId: string | null): Point | null {
  const token = tokenId ? frame.scene.tokens.get(tokenId) : undefined;
  return token ? centre(frame, token) : null;
}

// ── Drawing ─────────────────────────────────────────────────────────────

// Kill sits inside Blast, a shade darker, in the preview as on the Scene.
const ZONE_COLOUR = { kill: 0xb0611a, blast: 0xd9822b, area: 0xe0b23a } as const;
const css = (colour: number) => `#${colour.toString(16).padStart(6, "0")}`;

// The polygon of a sector or cone, in pixels.
function arc(centre: PixiPoint, radius: number, direction: number, angle: number): number[] {
  const points = [centre.x, centre.y];
  const steps = Math.max(8, Math.ceil(angle / 5));
  for (let i = 0; i <= steps; i++) {
    const deg = direction - angle / 2 + (angle * i) / steps;
    points.push(centre.x + Math.cos((deg * Math.PI) / 180) * radius, centre.y + Math.sin((deg * Math.PI) / 180) * radius);
  }
  return points;
}

function strip(origin: PixiPoint, direction: number, length: number, width: number): number[] {
  const r = (direction * Math.PI) / 180;
  const fx = Math.cos(r);
  const fy = Math.sin(r);
  const half = width / 2;
  const corners: [number, number][] = [[0, -half], [length, -half], [length, half], [0, half]];
  return corners.flatMap(([a, c]) => [origin.x + a * fx - c * fy, origin.y + a * fy + c * fx]);
}

function drawArea(g: Graphics, frame: SceneFrame, area: Area, placement: Placement): void {
  const o = toPixels(frame, placement.origin);
  const px = (m: number) => m * frame.pixelsPerMetre;
  const ring = (radius: number | null, colour: number, sector: number | null) => {
    if (radius === null) return;
    g.lineStyle(2, colour, 0.9).beginFill(colour, 0.15);
    if (sector === null) g.drawCircle(o.x, o.y, px(radius));
    else g.drawPolygon(arc(o, px(radius), placement.direction, sector));
    g.endFill();
  };
  switch (area.kind) {
    case "radii":
      ring(area.blast, ZONE_COLOUR.blast, area.sector);
      ring(area.kill, ZONE_COLOUR.kill, area.sector);
      break;
    case "circle":
      ring(area.radius, ZONE_COLOUR.area, null);
      break;
    case "cone":
      ring(area.length, ZONE_COLOUR.area, area.angle);
      break;
    case "ray":
    case "rectangle":
      g.lineStyle(2, ZONE_COLOUR.area, 0.9).beginFill(ZONE_COLOUR.area, 0.15).drawPolygon(strip(o, placement.direction, px(area.length), px(area.width))).endFill();
      break;
  }
}

// ── Clearing the view ───────────────────────────────────────────────────

// Minimizes every open window in the way of the board (all but `keep`),
// and returns what puts those same windows back: one already minimized
// stays so, one closed meanwhile stays closed, and one sized to its
// content goes on sizing to it.
export async function clearBoard(keep: foundry.applications.api.ApplicationV2 | null = null): Promise<() => Promise<void>> {
  const open = Array.from(foundry.applications.instances.values()).filter((app) => app !== keep && app.rendered && app.hasFrame && !app.minimized);
  const heights = open.map((app) => app.position.height);
  await Promise.all(open.map((app) => app.minimize()));
  const cleared = open.map((app, i) => ({ app, height: heights[i]! })).filter(({ app }) => app.minimized);
  return async () => {
    await Promise.all(cleared.map(async ({ app, height }) => {
      if (!app.rendered || !app.minimized) return;
      await app.maximize();
      if (height === "auto") app.setPosition({ height });
    }));
  };
}

// Whether the frame's Scene is the one on the canvas.
export const isViewed = (frame: SceneFrame) => env.canvas?.scene?.id === frame.scene.id;

// Pans the board so a point sits in the middle of what a window at its left
// and the sidebar at its right leave open.
export function centreBeside(frame: SceneFrame, point: Point, app: HTMLElement): void {
  const at = toPixels(frame, point);
  const { clientWidth } = document.documentElement;
  const sidebar = document.querySelector("#sidebar")?.getBoundingClientRect().left ?? clientWidth;
  const middle = (app.getBoundingClientRect().right + sidebar) / 2;
  const scale = env.canvas?.stage?.scale.x || 1;
  void env.canvas?.animatePan?.({ x: at.x - (middle - clientWidth / 2) / scale, y: at.y, duration: 250 });
}

// Draws each landing where it is now: the aim, a line to the impact it was
// displaced to, its area, and a ring on everyone it catches. Returns what
// removes it. Nothing is written or broadcast.
export function showLandings(frame: SceneFrame, areas: readonly FinalArea[], known: readonly Candidate[]): () => void {
  const g = new env.PIXI!.Graphics();
  const centres = new Map(known.map((c) => [c.id, c.center]));
  for (const { landing: l, placement, recipients } of areas) {
    if (l.area && placement) drawArea(g, frame, l.area, placement);
    const aim = toPixels(frame, l.aim);
    const at = toPixels(frame, l.final);
    g.lineStyle(2, 0xffffff, 0.9).drawCircle(aim.x, aim.y, 6);
    if (Math.hypot(at.x - aim.x, at.y - aim.y) > 1) g.moveTo(aim.x, aim.y).lineTo(at.x, at.y);
    g.beginFill(0xffffff, 1).drawCircle(at.x, at.y, 5).endFill();
    for (const c of recipients) {
      const centre = centres.get(c.id);
      if (!centre) continue;
      const p = toPixels(frame, centre);
      g.lineStyle(3, ZONE_COLOUR[c.zone], 1).drawCircle(p.x, p.y, frame.scene.grid.size * 0.3);
    }
  }
  env.canvas?.controls?.addChild(g);
  // A canvas torn down meanwhile takes its children with it.
  let gone = false;
  const id = Hooks.once("canvasTearDown", () => {
    gone = true;
  });
  return () => {
    if (gone) return;
    gone = true;
    Hooks.off("canvasTearDown", id);
    env.canvas?.controls?.removeChild(g);
    g.destroy();
  };
}

// ── The aim preview ─────────────────────────────────────────────────────

export type AimResult = { point: Point; direction: number } | null;

export type AimOptions = {
  frame: SceneFrame;
  area: Area | null;
  // The shooter, for user-anchored shapes and the facing.
  shooter: Point | null;
  origin: "user" | "selectedPoint";
  candidates: readonly Candidate[];
  start: AimResult;
  labels: { accept: string; cancel: string; left: string; right: string; hint: string; toolbar: string };
};

// Whether the interactive preview can run here.
export const canPreview = () => !!env.canvas?.ready && !!env.canvas.stage && !!env.PIXI;

// A local, cursor-following preview: snapped to the grid (Alt places
// freely), turned by the wheel (5°, 15° with Shift) or Q / E, moved by the
// arrow keys. Left-click or Enter accepts; right-click or Escape cancels.
// It highlights the token centres the area would catch and writes nothing:
// every listener and overlay goes on accept, cancel, error or Scene change.
export function pickAim(options: AimOptions): Promise<AimResult> {
  const canvas = env.canvas!;
  const { frame } = options;
  return new Promise((resolve) => {
    const g = new env.PIXI!.Graphics();
    canvas.controls?.addChild(g);
    const previousLayer = canvas.activeLayer ?? null;
    const focus = document.activeElement as HTMLElement | null;
    let point: PixiPoint = options.start ? toPixels(frame, options.start.point) : toPixels(frame, options.shooter ?? { x: 0, y: 0 });
    let direction = options.start?.direction ?? 0;
    let done = false;

    const facing = () => {
      if (options.shooter && options.origin === "user") {
        const p = toMetres(frame, point);
        const dx = p.x - options.shooter.x;
        const dy = p.y - options.shooter.y;
        if (Math.hypot(dx, dy) > TOLERANCE) return (((Math.atan2(dy, dx) * 180) / Math.PI) + 360) % 360;
      }
      return direction;
    };
    const placement = (): Placement => {
      const at = toMetres(frame, point);
      return options.origin === "user" && options.shooter ? { origin: options.shooter, direction: facing() } : { origin: at, direction };
    };
    const draw = () => {
      g.clear();
      const p = placement();
      if (options.area) drawArea(g, frame, options.area, p);
      // The aim itself.
      g.lineStyle(2, 0xffffff, 1).drawCircle(point.x, point.y, 4);
      for (const c of options.candidates) {
        const zone = options.area ? zoneOf(options.area, p, c.center) : null;
        if (!zone || (c.self && options.area?.kind !== "radii" && options.origin === "user")) continue;
        const at = toPixels(frame, c.center);
        g.lineStyle(3, ZONE_COLOUR[zone], 1).drawCircle(at.x, at.y, frame.scene.grid.size * 0.3);
      }
    };
    const snap = (p: PixiPoint, free: boolean) => (free || !canvas.grid ? p : canvas.grid.getSnappedPoint(p, { mode: env.CONST.GRID_SNAPPING_MODES.CENTER | env.CONST.GRID_SNAPPING_MODES.VERTEX }));
    const turn = (steps: number, coarse: boolean) => {
      if (!options.area || !directional(options.area) || options.origin === "user") return;
      direction = rotate(direction, steps, coarse);
      draw();
    };

    const onMove = (e: FederatedEvent) => {
      point = snap(e.getLocalPosition(canvas.stage), e.altKey);
      draw();
    };
    const onDown = (e: FederatedEvent) => {
      if (e.button === 0) finish(true);
      else if (e.button === 2) finish(false);
    };
    const onWheel = (e: WheelEvent) => {
      if (!options.area || !directional(options.area) || options.origin === "user") return;
      e.preventDefault();
      e.stopPropagation();
      turn(Math.sign(e.deltaY) || 1, e.shiftKey);
    };
    const step = frame.scene.grid.size;
    const onKey = (e: KeyboardEvent) => {
      const moves: Record<string, [number, number]> = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] };
      if (e.key === "Escape") finish(false);
      else if (e.key === "Enter") finish(true);
      else if (e.key === "q" || e.key === "Q") turn(-1, e.shiftKey);
      else if (e.key === "e" || e.key === "E") turn(1, e.shiftKey);
      else if (moves[e.key]) {
        point = { x: point.x + moves[e.key]![0], y: point.y + moves[e.key]![1] };
        draw();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onScene = () => finish(false);

    // Buttons for every control, for those who can't use a wheel or keys.
    const toolbar = document.createElement("div");
    toolbar.className = "dos100 dos100-aim-toolbar";
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", options.labels.toolbar);
    const hint = document.createElement("span");
    hint.textContent = options.labels.hint;
    toolbar.append(hint);
    const button = (label: string, act: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        act();
      });
      toolbar.append(b);
      return b;
    };
    if (options.area && directional(options.area) && options.origin !== "user") {
      button(options.labels.left, () => turn(-1, false));
      button(options.labels.right, () => turn(1, false));
    }
    const accept = button(options.labels.accept, () => finish(true));
    button(options.labels.cancel, () => finish(false));
    document.body.append(toolbar);

    const hooks: [string, number][] = [];
    function finish(accepted: boolean) {
      if (done) return;
      done = true;
      canvas.stage?.off("pointermove", onMove);
      canvas.stage?.off("pointerdown", onDown);
      canvas.app?.view?.removeEventListener("wheel", onWheel, { capture: true });
      window.removeEventListener("keydown", onKey, { capture: true });
      for (const [hook, id] of hooks) Hooks.off(hook, id);
      canvas.controls?.removeChild(g);
      g.destroy();
      toolbar.remove();
      previousLayer?.activate();
      focus?.focus?.({ preventScroll: true });
      resolve(accepted ? { point: toMetres(frame, point), direction: facing() } : null);
    }
    try {
      canvas.stage!.on("pointermove", onMove);
      canvas.stage!.on("pointerdown", onDown);
      canvas.app?.view?.addEventListener("wheel", onWheel, { capture: true, passive: false });
      window.addEventListener("keydown", onKey, { capture: true });
      for (const hook of ["canvasTearDown", "canvasReady"]) hooks.push([hook, Hooks.on(hook, onScene)]);
      draw();
      accept.focus({ preventScroll: true });
    } catch (error) {
      console.error("100DOS | Aim preview failed", error);
      finish(false);
    }
  });
}

// ── Persistent areas ────────────────────────────────────────────────────

// Who may see a confirmed area: everyone for a public use; owners for a
// private or self use; the GM alone for a blind one.
export function regionVisibility(mode: TestMessageMode): number {
  const v = env.CONST.REGION_VISIBILITY;
  if (mode === "blind") return v.GAMEMASTER;
  if (mode === "public") return v.ALWAYS;
  return v.OBSERVER;
}

export const canCreateRegions = () => !!env.game.user?.can("REGION_CREATE");

// An area's Regions: a Region draws only the outline of all its shapes
// together, so a Kill inside a Blast is a Region of its own, over it, in
// its own darker colour. Both are ordinary Regions, removed as any is.
function regionsOf(frame: SceneFrame, area: Area, placement: Placement): { color: string; shapes: object[] }[] {
  const o = toPixels(frame, placement.origin);
  const px = (m: number) => m * frame.pixelsPerMetre;
  const ring = (radius: number, sector: number | null, colour: number) => ({
    color: css(colour),
    shapes: [sector === null ? { type: "circle", x: o.x, y: o.y, radius: px(radius) } : { type: "cone", x: o.x, y: o.y, radius: px(radius), angle: sector, rotation: placement.direction, curvature: "round" }],
  });
  const plain = (shape: object) => [{ color: css(ZONE_COLOUR.area), shapes: [shape] }];
  switch (area.kind) {
    case "radii":
      return [
        ...(area.blast === null ? [] : [ring(area.blast, area.sector, ZONE_COLOUR.blast)]),
        ...(area.kill === null ? [] : [ring(area.kill, area.sector, ZONE_COLOUR.kill)]),
      ];
    case "circle":
      return [ring(area.radius, null, ZONE_COLOUR.area)];
    case "cone":
      return [ring(area.length, area.angle, ZONE_COLOUR.area)];
    case "ray":
      return plain({ type: "line", x: o.x, y: o.y, length: px(area.length), width: px(area.width), rotation: placement.direction });
    case "rectangle":
      return plain({ type: "rectangle", x: o.x, y: o.y, width: px(area.length), height: px(area.width), anchorX: 0, anchorY: 0.5, rotation: placement.direction });
  }
}

// Creates each confirmed area's Regions, in one write, linked to the use
// and its projectile. They stay until deleted by hand.
// Returns each area's Region ids, by "test.hit.part".
export async function createRegions(frame: SceneFrame, areas: readonly FinalArea[], meta: { name: string; mode: TestMessageMode; link: Record<string, unknown> }): Promise<Map<string, string[]>> {
  const data = areas
    .filter((a) => a.landing.area && a.placement)
    .flatMap((a) => regionsOf(frame, a.landing.area!, a.placement!).map((region) => ({
      name: `${meta.name} · #${a.landing.test}${a.landing.hit > 1 || a.landing.part ? `.${a.landing.hit}` : ""}${a.landing.part ? `.${a.landing.part}` : ""}`,
      ...region,
      visibility: regionVisibility(meta.mode),
      flags: { [game.system.id]: { area: { ...meta.link, test: a.landing.test, hit: a.landing.hit, part: a.landing.part ?? 1, zone: a.landing.area!.kind } } },
    })));
  const ids = new Map<string, string[]>();
  if (data.length === 0) return ids;
  const created = (await frame.scene.createEmbeddedDocuments("Region", data)) as { id: string; flags?: Record<string, { area?: { test: number; hit: number; part: number } }> }[];
  for (const region of created) {
    const link = region.flags?.[game.system.id]?.area;
    if (!link) continue;
    const key = `${link.test}.${link.hit}.${link.part}`;
    ids.set(key, [...(ids.get(key) ?? []), region.id]);
  }
  return ids;
}
