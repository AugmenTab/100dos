import type { DetectionObstruction, DetectionResolution, SenseActivation, SenseDetectionMode, SenseVisionMode } from "../sense.js";
import type { CollectedSense } from "./collect.js";
import { formulaFailure } from "./changes.js";
import type { Diagnostics } from "./diagnostics.js";
import { type FormulaScope, evaluateFormula } from "./formula.js";

// ── Senses ──────────────────────────────────────────────────────────────
//
// The Senses of contributing Items, with their effective state and
// resolved ranges. Activation (passive, or the Actor's selection) was
// decided in collection, so an effective Sense's Changes have already
// reached the statistics its range formulas read: ranges are evaluated
// here, against the finished Characteristic scope, without recursion.
//
// A range is one of: no restriction (no formula), a distance in metres
// (never below zero), or unavailable (a formula that failed). Unavailable
// never means unlimited: the canvas boundary gives such a behaviour no
// range at all and so doesn't apply it.

export type SenseRange = { formula: null; value: null } | { formula: string; value: number } | { formula: string; value: null; unavailable: true };

export type PreparedSense = {
  itemId: string;
  sourceLabel: string;
  id: string;
  name: string;
  description: string;
  activation: SenseActivation;
  // Passive Senses are always effective; a selectable one while selected.
  effective: boolean;
  vision: { mode: SenseVisionMode; range: SenseRange } | null;
  detection: { id: string; mode: SenseDetectionMode; obstruction: DetectionObstruction; resolution: DetectionResolution; range: SenseRange }[];
  computedChanges: number;
  conditionalNotes: number;
};

export type SenseStage = {
  senses: PreparedSense[];
  // The selectable Senses the Actor may switch to, effective or not.
  selectable: PreparedSense[];
};

function resolveRange(formula: string | null, scope: FormulaScope, report: (failure: { code: Diagnostics[number]["code"]; detail?: string }) => void): SenseRange {
  if (formula === null || formula.trim() === "") return { formula: null, value: null };
  const result = evaluateFormula(formula, scope);
  if (!result.ok) {
    report(formulaFailure(result.errors));
    return { formula, value: null, unavailable: true };
  }
  return { formula, value: Math.max(0, result.value) };
}

export function prepareSenses(collected: readonly CollectedSense[], scope: FormulaScope, diagnostics: Diagnostics): SenseStage {
  const senses = collected.map(({ itemId, sourceLabel, sense, effective }): PreparedSense => {
    // Only an effective Sense's failing range is a problem to report.
    const report = (failure: { code: Diagnostics[number]["code"]; detail?: string }) => {
      if (effective) diagnostics.push({ ...failure, itemId, changeId: sense.id, target: "senseRange" });
    };
    return {
      itemId,
      sourceLabel,
      id: sense.id,
      name: sense.name,
      description: sense.description,
      activation: sense.activation,
      effective,
      vision: sense.vision ? { mode: sense.vision.mode, range: resolveRange(sense.vision.range, scope, report) } : null,
      detection: (sense.detection ?? []).map((d) => ({ id: d.id, mode: d.mode, obstruction: d.obstruction, resolution: d.resolution, range: resolveRange(d.range, scope, report) })),
      computedChanges: (sense.changes?.computed ?? []).filter((c) => c.enabled).length,
      conditionalNotes: (sense.changes?.conditional ?? []).filter((c) => c.enabled).length,
    };
  });
  return { senses, selectable: senses.filter((s) => s.activation === "selectable") };
}
