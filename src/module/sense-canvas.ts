import type { PreparedSense, SenseRange } from "./derivation/senses.js";
import type { DetectionObstruction, DetectionResolution, SenseDetectionMode, SenseVisionMode } from "./sense.js";

// ── Senses on the canvas ────────────────────────────────────────────────
//
// The integration boundary between prepared Senses and Foundry's canvas,
// verified against Foundry 14 (client/config.mjs, CONFIG.Canvas;
// client/documents/token.mjs, TokenDocument#_prepareDetectionModes).
// Vision (how the surroundings are shown) and detection (which tokens are
// perceived) stay separate, as Foundry keeps them:
//
//   vision      darkvision          → sight.visionMode "darkvision"
//               lightAmplification  → sight.visionMode "lightAmplification"
//               A range sets sight.range (Foundry's vision radius); none
//               leaves the token's own.
//   detection   general,      respectWalls → "seeAll"
//               general,      ignoreWalls  → "senseAll"
//               invisibility, respectWalls → "seeInvisibility"
//               invisibility, ignoreWalls  → "senseInvisibility"
//               tremor,       ignoreWalls  → "feelTremor"
//               tremor through walls is all Foundry has, so tremor that
//               respects walls stays descriptive.
//
// A null range is no restriction (Infinity, Foundry's unlimited). An
// unavailable range (a failing formula) is never unlimited: that behaviour
// isn't applied at all. Ranges are in the scene's distance units, which
// 100DOS scenes measure in metres.
//
// Resolution: a Foundry detection mode reveals the whole token, its
// position and its appearance alike. So only behaviours that reveal full
// detail are applied; presence, position and silhouette would reveal more
// than the Sense grants (a motion tracker's blip shows where, not who),
// and stay descriptive (the Builder and Basics say so). A detection mode the token's own configuration disables stays
// disabled: the GM's choice on the token wins over a Sense.
//
// Nothing here caps ordinary vision: Perceptive Range is a Test threshold,
// not a visibility limit, and a token without Senses is left as it is.

export type CanvasSenses = {
  vision: { mode: SenseVisionMode; range: number | null } | null;
  // Foundry detection mode id → range (Infinity for unlimited).
  detection: Record<string, number>;
};

const DETECTION_MODES: Record<SenseDetectionMode, Partial<Record<DetectionObstruction, string>>> = {
  general: { respectWalls: "seeAll", ignoreWalls: "senseAll" },
  invisibility: { respectWalls: "seeInvisibility", ignoreWalls: "senseInvisibility" },
  tremor: { ignoreWalls: "feelTremor" },
};

// The Foundry detection mode for a behaviour, or null when none matches.
export function foundryDetectionMode(mode: SenseDetectionMode, obstruction: DetectionObstruction): string | null {
  return DETECTION_MODES[mode]?.[obstruction] ?? null;
}

const CANVAS_RESOLUTIONS: ReadonlySet<DetectionResolution> = new Set(["full"]);

// The Foundry detection mode a behaviour is applied as, or null when it
// stays descriptive (no matching mode, or a resolution a token can't show).
export function canvasDetectionMode(behaviour: { mode: SenseDetectionMode; obstruction: DetectionObstruction; resolution: DetectionResolution }): string | null {
  return CANVAS_RESOLUTIONS.has(behaviour.resolution) ? foundryDetectionMode(behaviour.mode, behaviour.obstruction) : null;
}

// The distance a range allows, or undefined when it can't be applied.
function applicableRange(range: SenseRange): number | undefined {
  if (range.formula === null) return Infinity;
  return range.value ?? undefined;
}

// What the Actor's effective Senses ask of its tokens. With several
// vision Senses in effect, the selected (selectable) one wins over
// passive ones, then the first; detection modes combine, each at the
// longest range offered.
export function canvasSenses(senses: readonly PreparedSense[]): CanvasSenses {
  const effective = senses.filter((sense) => sense.effective);
  let vision: CanvasSenses["vision"] = null;
  const withVision = [...effective.filter((s) => s.activation === "selectable"), ...effective.filter((s) => s.activation === "passive")].filter((s) => s.vision);
  for (const sense of withVision) {
    const range = applicableRange(sense.vision!.range);
    if (range === undefined) continue;
    vision = { mode: sense.vision!.mode, range: range === Infinity ? null : range };
    break;
  }
  const detection: Record<string, number> = {};
  for (const sense of effective) {
    for (const behaviour of sense.detection) {
      const id = canvasDetectionMode(behaviour);
      const range = applicableRange(behaviour.range);
      if (id === null || range === undefined) continue;
      detection[id] = Math.max(detection[id] ?? 0, range);
    }
  }
  return { vision, detection };
}

// Applies them to a token's prepared (not stored) sight and detection
// modes. A mode the token already configures keeps its settings (a
// disabled one stays disabled) and takes the longer range.
export function applyCanvasSenses(
  token: { sight: { range: number; visionMode: string }; detectionModes: Record<string, { enabled?: boolean; range?: number | null }> },
  senses: CanvasSenses,
): void {
  if (senses.vision) {
    token.sight.visionMode = senses.vision.mode;
    if (senses.vision.range !== null) token.sight.range = senses.vision.range;
  }
  for (const [id, range] of Object.entries(senses.detection)) {
    const existing = token.detectionModes[id];
    if (existing) existing.range = Math.max(existing.range ?? Infinity, range);
    else token.detectionModes[id] = { enabled: true, range };
  }
}
