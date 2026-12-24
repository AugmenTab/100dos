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
//   counted     a number of units (the formula, or a configured value),
//               optionally at a turn boundary
//   indefinite  until removed
//   treatment   until treated (the Medical treatment text says how)
//   event       at the next Start of Turn, End of Turn or End of Combat,
//               with no count
export type DurationKind = "counted" | "indefinite" | "treatment" | "event";

export type DurationEvent = "startOfTurn" | "endOfTurn" | "endOfCombat";

export type EffectDuration = {
  kind: DurationKind;
  formula: string;
  // The configured count. null is unknown, which is not 0.
  value: number | null;
  unit: DurationUnit;
  expiration: EffectExpiration | null;
  event: DurationEvent | null;
  // Time left on this occurrence, edited by hand on an owned Effect. null
  // when nothing is recorded, which leaves the configured value as the
  // reading; the formula and the configured value are never rewritten.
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

// What a duration reads as now: a count (the occurrence's remaining time
// if recorded, else the configured value) with its unit, or the kind that
// has no count. A counted duration with neither reads as its formula,
// unevaluated, or else as unknown. A stored 0 is a count of zero.
export type DurationReading =
  | { kind: "counted"; value: number; unit: DurationUnit; boundary: EffectExpiration | null; remaining: boolean }
  | { kind: "formula"; formula: string; unit: DurationUnit; boundary: EffectExpiration | null }
  | { kind: "unknown"; unit: DurationUnit }
  | { kind: "indefinite" }
  | { kind: "treatment" }
  | { kind: "event"; event: DurationEvent | null };

// Whether an Effect's own ending condition is met: a counted duration with
// nothing left on this occurrence. A Temporary Effect (deleteOnExpire) is
// then deleted; any other stays where its owner put it. Nothing counts
// down by itself in the alpha.
export function effectEnded({ duration, deleteOnExpire }: { duration: EffectDuration; deleteOnExpire: boolean }): boolean {
  return deleteOnExpire && duration.kind === "counted" && duration.remaining !== null && duration.remaining <= 0;
}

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
