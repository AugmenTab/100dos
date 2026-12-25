// An Effect's duration, its kinds and how it reads now, and the location
// it concerns. Pure: shared by the data model (effect.ts), the sheets'
// text and the Status sources.

// A location the Effect concerns. Whole body is an explicit choice, and
// none says nothing. A specific location names the owning Actor's anatomy
// source Item and the location's id there (body-state.ts), so it is only
// set on an owned Effect: a world or compendium Effect never holds an
// Actor's ids. A copy carried to another Actor keeps the ids it had; if
// they name nothing there it reads as unavailable until reassigned, and is
// never matched to some other limb by label or position
// (effect-location.ts).
export type EffectLocationScope = "none" | "wholeBody" | "location";

export type EffectLocation = {
  scope: EffectLocationScope;
  sourceItemId: string | null;
  locationId: string | null;
};

export type DurationUnit = "halfAction" | "turn" | "round" | "minute" | "hour" | "day";

// Whether a completed duration expires at the start or end of the relevant
// Actor's turn, for rules that distinguish the two. null when the
// distinction doesn't apply. Nothing expires automatically in the alpha;
// this only records the distinction.
export type EffectExpiration = "startOfTurn" | "endOfTurn";

// How an Effect ends:
//   counted     a number of units (authored as a number or a formula),
//               optionally at a turn boundary
//   indefinite  until removed
//   treatment   until treated, as its Description says
//   event       at the next Start of Turn, End of Turn or End of Combat,
//               with no count
export type DurationKind = "counted" | "indefinite" | "treatment" | "event";

export type DurationEvent = "startOfTurn" | "endOfTurn" | "endOfCombat";

export type EffectDuration = {
  kind: DurationKind;
  // The one authored Duration (authoredDuration): a number is `value`, any
  // other expression `formula`, with the other empty. Older data can hold
  // both; the number is what it lasts. Neither is unknown, which isn't 0.
  formula: string;
  value: number | null;
  unit: DurationUnit;
  expiration: EffectExpiration | null;
  event: DurationEvent | null;
  // Time left on this occurrence, edited by hand on an owned Effect. null
  // when nothing is recorded, which leaves the authored duration as the
  // reading; that is never rewritten here.
  remaining: number | null;
};

export const DURATION_KINDS: Record<DurationKind, string> = {
  counted: "DOS100.effect.duration.kind.counted",
  indefinite: "DOS100.effect.duration.kind.indefinite",
  treatment: "DOS100.effect.duration.kind.treatment",
  event: "DOS100.effect.duration.kind.event",
};

export const DURATION_UNITS: Record<DurationUnit, string> = {
  halfAction: "DOS100.effect.duration.units.halfAction",
  turn: "DOS100.effect.duration.units.turn",
  round: "DOS100.effect.duration.units.round",
  minute: "DOS100.effect.duration.units.minute",
  hour: "DOS100.effect.duration.units.hour",
  day: "DOS100.effect.duration.units.day",
};

export const EFFECT_EXPIRATIONS: Record<EffectExpiration, string> = {
  startOfTurn: "DOS100.effect.duration.expiration.startOfTurn",
  endOfTurn: "DOS100.effect.duration.expiration.endOfTurn",
};

export const DURATION_EVENTS: Record<DurationEvent, string> = {
  startOfTurn: "DOS100.effect.duration.event.startOfTurn",
  endOfTurn: "DOS100.effect.duration.event.endOfTurn",
  endOfCombat: "DOS100.effect.duration.event.endOfCombat",
};

type Authored = Pick<EffectDuration, "value" | "formula">;

// The authored Duration as its one field shows it: a number, an expression
// or blank for unknown.
export const authoredDuration = ({ value, formula }: Authored): string => (value !== null ? String(value) : formula.trim());

// A formula older data keeps beside the number that applies, when it says
// something else.
export const unusedFormula = (duration: Authored): string | null => {
  const formula = duration.formula.trim();
  return duration.value !== null && formula !== "" && formula !== String(duration.value) ? formula : null;
};

// What the Duration field's text stores over what is stored now, or null
// for a number that isn't a count (whole, from 0). Any other text is a
// formula, kept as written: nothing evaluates it. The field shows the
// number when there is one, so changing or clearing that number leaves an
// older formula beside it alone; only another formula replaces it.
export function authorDuration(text: string, stored: Authored): Authored | null {
  const typed = text.trim();
  const beside = unusedFormula(stored) ?? "";
  if (typed === "") return { value: null, formula: beside };
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(typed)) return { value: null, formula: typed };
  return /^\d+$/.test(typed) && Number.isSafeInteger(Number(typed)) ? { value: Number(typed), formula: beside } : null;
}

// What a duration reads as now: a count (the occurrence's remaining time
// if recorded, else the authored number) with its unit, or the kind that
// has no count. A counted duration with neither reads as its formula,
// unevaluated, or else as unknown. A stored 0 is a count of zero.
export type DurationReading =
  | { kind: "counted"; value: number; unit: DurationUnit; boundary: EffectExpiration | null; remaining: boolean }
  | { kind: "formula"; formula: string; unit: DurationUnit; boundary: EffectExpiration | null }
  | { kind: "unknown"; unit: DurationUnit }
  | { kind: "indefinite" }
  | { kind: "treatment" }
  | { kind: "event"; event: DurationEvent | null };

export function durationReading(duration: EffectDuration): DurationReading {
  switch (duration.kind) {
    case "indefinite":
    case "treatment":
      return { kind: duration.kind };
    case "event":
      return { kind: "event", event: duration.event };
    default: {
      const value = duration.remaining ?? duration.value;
      if (value === null) {
        const formula = duration.formula.trim();
        return formula ? { kind: "formula", formula, unit: duration.unit, boundary: duration.expiration } : { kind: "unknown", unit: duration.unit };
      }
      return { kind: "counted", value, unit: duration.unit, boundary: duration.expiration, remaining: duration.remaining !== null };
    }
  }
}
