// A Weapon's structural condition. The author sets `max`; `value` is the
// condition during play. An undamaged Item has `value === max`.
export type Breakpoints = {
  value: number;
  max: number;
};

export const DEFAULT_BREAKPOINTS = 200;

export type BreakpointCondition = "intact" | "cracked" | "damaged" | "severelyDamaged" | "destroyed";

export const BREAKPOINT_CONDITIONS: Record<BreakpointCondition, string> = {
  intact: "DOS100.breakpoints.condition.intact",
  cracked: "DOS100.breakpoints.condition.cracked",
  damaged: "DOS100.breakpoints.condition.damaged",
  severelyDamaged: "DOS100.breakpoints.condition.severelyDamaged",
  destroyed: "DOS100.breakpoints.condition.destroyed",
};

// Universal thresholds, as fractions of maximum Breakpoints. They are
// derived, never authored, and do not vary by technology.
export const BREAKPOINT_THRESHOLDS = { cracked: 0.75, damaged: 0.5, severelyDamaged: 0.25 } as const;

// The condition a Breakpoints value is at: at or below 75% of maximum is
// Cracked, 50% Damaged, 25% Severely Damaged, and 0 Destroyed. A maximum of
// 0 can't be damaged, so it reads as intact unless the value is negative.
export function breakpointCondition({ value, max }: Breakpoints): BreakpointCondition {
  if (max <= 0) return value < 0 ? "destroyed" : "intact";
  if (value <= 0) return "destroyed";
  if (value <= max * BREAKPOINT_THRESHOLDS.severelyDamaged) return "severelyDamaged";
  if (value <= max * BREAKPOINT_THRESHOLDS.damaged) return "damaged";
  if (value <= max * BREAKPOINT_THRESHOLDS.cracked) return "cracked";
  return "intact";
}

// Authoring a new maximum: an undamaged Item stays undamaged (its value
// moves with the maximum), and no value may exceed the maximum.
export function breakpointsMaxUpdate(current: Breakpoints, max: number): Breakpoints {
  const nextMax = Math.max(0, Math.trunc(max));
  const undamaged = current.value >= current.max;
  return { max: nextMax, value: undamaged ? nextMax : Math.min(current.value, nextMax) };
}

export function breakpointsField(): foundry.data.fields.SchemaField {
  const { SchemaField, NumberField } = foundry.data.fields;
  return new SchemaField({
    value: new NumberField({ required: true, initial: DEFAULT_BREAKPOINTS, integer: true, min: 0 }),
    max: new NumberField({ required: true, initial: DEFAULT_BREAKPOINTS, integer: true, min: 0 }),
  });
}
