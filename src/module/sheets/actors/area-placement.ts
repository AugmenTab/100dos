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

type TokenDoc = { id: string; name: string | null; x: number; y: number; width: number; height: number; hidden: boolean; disposition: number; actor: Actor | null; texture?: { src?: string | null } };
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
  destroyed?: boolean;
};
const env = globalThis as unknown as {
  canvas?: {
    ready?: boolean;
    scene?: SceneDoc | null;
    stage?: { on(event: string, fn: (e: FederatedEvent) => void): void; off(event: string, fn: (e: FederatedEvent) => void): void };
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
export type SceneCandidate = Candidate & { name: string; friendly: boolean; hidden: boolean; tokenUuid: string; actorUuid: string | null; img?: string | null };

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
      tokenUuid: (t as unknown as { uuid: string }).uuid,
      actorUuid: t.actor?.uuid ?? null,
      img: t.texture?.src ?? (t.actor as { img?: string | null } | null)?.img ?? null,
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

// Kill is Blast's own colour, slightly darker, in the preview and on the
// Scene alike.
export const ZONE_COLOUR = { kill: 0xb0651a, blast: 0xd9822b, area: 0xe0b23a } as const;
const hex = (colour: number) => `#${colour.toString(16).padStart(6, "0")}`;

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

// ── Out of the way ──────────────────────────────────────────────────────

type AppWindow = { rendered: boolean; state: number; render(): Promise<unknown>; hasFrame: boolean; minimized: boolean; options: { window?: { minimizable?: boolean } }; minimize(): Promise<void>; maximize(): Promise<void> };

// ApplicationV2.RENDER_STATES.RENDERING.
const RENDERING = 1;

// Minimizes every open window (but `except`) so none hides the Scene, and
// returns what puts back exactly those: one already minimized stays so, and
// one closed or reopened by hand meanwhile is left as it is.
export async function clearWindows(except?: unknown): Promise<() => Promise<void>> {
  const all = (foundry.applications as unknown as { instances: Map<string, AppWindow> }).instances;
  const open = [...all.values()].filter((app) => app !== except && app.rendered && app.hasFrame && !app.minimized && app.options.window?.minimizable !== false);
  await Promise.all(open.map((app) => app.minimize()));
  return async () => {
    await Promise.all(open.map(async (app) => {
      // A window rendering again just now (the sheet whose Item the use
      // spent) reads as neither rendered nor minimized: this render waits
      // its turn after that one.
      if (app.state === RENDERING) await app.render();
      if (app.minimized) await app.maximize();
    }));
  };
}

// ── The landings under review ───────────────────────────────────────────

// Whether this frame's Scene is the one on the canvas.
export const onCanvas = (frame: SceneFrame): boolean => canPreview() && env.canvas?.scene?.id === frame.scene.id;

// Each landing where it falls now: the aim, the line to it, its area, and
// the token centres it catches. Local and inert, like the aim preview:
// nothing is written. Returns what removes it.
export function showLandings(frame: SceneFrame, areas: readonly FinalArea[], candidates: readonly Candidate[]): () => void {
  const g = new env.PIXI!.Graphics();
  env.canvas!.controls?.addChild(g);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  for (const { landing, placement, recipients } of areas) {
    const aim = toPixels(frame, landing.aim);
    const at = toPixels(frame, landing.final);
    if (landing.area && placement) drawArea(g, frame, landing.area, placement);
    g.lineStyle(2, 0xffffff, 0.9).drawCircle(aim.x, aim.y, 6);
    g.moveTo(aim.x, aim.y).lineTo(at.x, at.y);
    g.beginFill(0xffffff, 1).drawCircle(at.x, at.y, 5).endFill();
    for (const r of recipients) {
      const c = byId.get(r.id);
      if (!c) continue;
      const token = toPixels(frame, c.center);
      g.lineStyle(3, ZONE_COLOUR[r.zone], 1).drawCircle(token.x, token.y, frame.scene.grid.size * 0.3);
    }
  }
  return () => {
    if (g.destroyed) return;
    env.canvas?.controls?.removeChild(g);
    g.destroy();
  };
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

function shapesOf(frame: SceneFrame, area: Area, placement: Placement): object[] {
  const o = toPixels(frame, placement.origin);
  const px = (m: number) => m * frame.pixelsPerMetre;
  const ring = (radius: number | null, sector: number | null) =>
    radius === null ? [] : [sector === null ? { type: "circle", x: o.x, y: o.y, radius: px(radius) } : { type: "cone", x: o.x, y: o.y, radius: px(radius), angle: sector, rotation: placement.direction, curvature: "round" }];
  switch (area.kind) {
    case "radii":
      return [...ring(area.blast, area.sector), ...ring(area.kill, area.sector)];
    case "circle":
      return ring(area.radius, null);
    case "cone":
      return ring(area.length, area.angle);
    case "ray":
      return [{ type: "line", x: o.x, y: o.y, length: px(area.length), width: px(area.width), rotation: placement.direction }];
    case "rectangle":
      return [{ type: "rectangle", x: o.x, y: o.y, width: px(area.length), height: px(area.width), anchorX: 0, anchorY: 0.5, rotation: placement.direction }];
  }
}

// A confirmed area's Regions. A Region has one colour and, deselected,
// draws only its filled outline, so a Kill ring inside its Blast is a
// Region of its own, darker, over the whole Blast.
function layersOf(frame: SceneFrame, area: Area, placement: Placement): { zone: string; colour: number; shapes: object[] }[] {
  if (area.kind !== "radii") return [{ zone: area.kind, colour: ZONE_COLOUR.area, shapes: shapesOf(frame, area, placement) }];
  return [
    ...(area.blast !== null ? [{ zone: "blast", colour: ZONE_COLOUR.blast, shapes: shapesOf(frame, { ...area, kill: null }, placement) }] : []),
    ...(area.kill !== null ? [{ zone: "kill", colour: ZONE_COLOUR.kill, shapes: shapesOf(frame, { ...area, blast: null }, placement) }] : []),
  ];
}

// Creates each confirmed area's Regions, linked to the use and its
// projectile. They stay until deleted by hand.
// Returns each area's Region ids, by "test.hit.part".
export async function createRegions(frame: SceneFrame, areas: readonly FinalArea[], meta: { name: string; mode: TestMessageMode; link: Record<string, unknown> }): Promise<Map<string, string[]>> {
  const data = areas
    .filter((a) => a.landing.area && a.placement)
    .flatMap((a) => {
      const { test, hit, part } = a.landing;
      const name = `${meta.name} · #${test}${hit > 1 || part ? `.${hit}` : ""}${part ? `.${part}` : ""}`;
      return layersOf(frame, a.landing.area!, a.placement!).map((layer) => ({
        name: layer.zone === "kill" ? `${name} · ${game.i18n.localize("DOS100.actionCard.area.kill")}` : name,
        color: hex(layer.colour),
        shapes: layer.shapes,
        visibility: regionVisibility(meta.mode),
        flags: { [game.system.id]: { area: { ...meta.link, test, hit, part: part ?? 1, zone: layer.zone } } },
      }));
    });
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
