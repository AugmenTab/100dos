import type { Diagnostics } from "../../derivation/diagnostics.js";
import type { ActorMovement } from "../../movement.js";
import { STATISTIC_FORMULA_TARGETS, type StatisticFormulaTarget, type StatisticFormulas, statisticOverride } from "../../statistic-formulas.js";
import { MOVEMENT_GROUPS, type MovementGroup } from "./movement-config-context.js";

// ── Settings page ───────────────────────────────────────────────────────
//
// The PC sheet's Settings tab: utilities, per-Actor statistic formula
// overrides (statistic-formulas.ts), Movement configuration (edited in
// the Movement dialog) and automation preferences. The formulas are
// authored baselines, never the derived values themselves.

export type FormulaRow = {
  target: StatisticFormulaTarget;
  // The stored formula; blank inherits the default.
  formula: string;
  overridden: boolean;
  // The override can't be calculated: its diagnostic, already localized.
  problem: string | null;
};

export type MovementRow = {
  group: MovementGroup;
  // Land always is; an alternate mode while its group exists.
  available: boolean;
  current: boolean;
};

export type SettingsContext = {
  formulas: FormulaRow[];
  movement: MovementRow[];
  automation: { tokenVision: boolean; worldEnabled: boolean };
};

export function settingsContext(
  system: { formulas?: Partial<StatisticFormulas>; movement: ActorMovement; automation?: { tokenVision?: boolean } },
  diagnostics: Diagnostics,
  options: { worldVisionAutomation: boolean; problem: (detail: string) => string },
): SettingsContext {
  const formulas = STATISTIC_FORMULA_TARGETS.map((target): FormulaRow => {
    const failure = diagnostics.find((d) => d.code === "statisticFormulaInvalid" && d.target === target);
    return {
      target,
      formula: system.formulas?.[target] ?? "",
      overridden: statisticOverride(system.formulas, target) !== null,
      problem: failure ? options.problem(failure.detail ?? "") : null,
    };
  });
  const movement = MOVEMENT_GROUPS.map((group): MovementRow => ({
    group,
    available: group === "land" || (system.movement[group] ?? null) !== null,
    current: system.movement.mode === group,
  }));
  return {
    formulas,
    movement,
    automation: { tokenVision: system.automation?.tokenVision !== false, worldEnabled: options.worldVisionAutomation },
  };
}
