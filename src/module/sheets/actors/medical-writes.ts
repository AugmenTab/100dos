import type { BodyLocationType } from "../../body-location.js";
import { type BodyStateSource, type LocationState, allowedConditions, bodyFieldUse, isBoneInjury, isLocationCondition, locationState } from "../../body-state.js";
import { MEDICAL_TIME_UNITS } from "../../medical.js";

// The Medical tab's (and the Dashboard's resource) edits: each control
// writes one field, and only if what it showed is still what is stored.
// A blank or malformed number is refused, never read as 0; a stale control
// (another window, the other tab or another client wrote since it was
// rendered) is refused and re-rendered rather than overwriting. Pure: the
// sheet supplies the stored values and reports the refusal.

export type WriteRefusal = "invalid" | "stale" | "unchanged";

export type WritePlan = { ok: true; update: Record<string, unknown> } | { ok: false; reason: WriteRefusal };

// What a field accepts:
//   integer       a whole number of any sign (current and temporary Wounds)
//   count         a whole number, 0 or more (current Fatigue)
//   optionalCount a count, or blank for none (a rate override, an unknown
//                 time or breath: blank is null, which is not 0)
//   text          any text
//   timeUnit      Rounds, Minutes or Hours
export type FieldKind = "integer" | "count" | "optionalCount" | "text" | "timeUnit";

// The fields a control may name, and their kinds. Nothing else is written
// through this path.
export const MEDICAL_FIELDS: Record<string, FieldKind> = {
  "system.wounds.value": "integer",
  "system.wounds.temp": "integer",
  "system.fatigue.value": "count",
  "system.medical.bleedout.rate": "optionalCount",
  "system.medical.consciousness.remaining": "optionalCount",
  "system.medical.consciousness.unit": "timeUnit",
  "system.medical.consciousness.cause": "text",
  "system.medical.respiration.turns": "optionalCount",
};

// A stored value as a control shows it, for the comparison: null as blank.
export function shownValue(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function parse(kind: FieldKind, raw: string): { ok: true; value: unknown } | { ok: false } {
  const text = raw.trim();
  switch (kind) {
    case "text":
      return { ok: true, value: raw };
    case "timeUnit":
      return (MEDICAL_TIME_UNITS as readonly string[]).includes(text) ? { ok: true, value: text } : { ok: false };
    case "optionalCount":
      if (text === "") return { ok: true, value: null };
    // falls through
    case "integer":
    case "count": {
      if (!/^[-+]?\d+$/.test(text)) return { ok: false };
      const value = Number(text);
      if (!Number.isSafeInteger(value)) return { ok: false };
      if (kind !== "integer" && value < 0) return { ok: false };
      return { ok: true, value };
    }
  }
}

// One field: `shown` is what the control displayed when rendered,
// `stored` what the source holds now.
export function planFieldWrite(path: string, raw: string, shown: string, stored: unknown): WritePlan {
  const kind = MEDICAL_FIELDS[path];
  if (!kind) return { ok: false, reason: "invalid" };
  const parsed = parse(kind, raw);
  if (!parsed.ok) return { ok: false, reason: "invalid" };
  if (shownValue(stored) !== shown) return { ok: false, reason: "stale" };
  if (shownValue(parsed.value) === shown) return { ok: false, reason: "unchanged" };
  return { ok: true, update: { [path]: parsed.value } };
}

// A Medical control's state, from the state it showed.
export function planStateWrite(shown: string, stored: string, next: string): { ok: true } | { ok: false; reason: WriteRefusal } {
  if (stored !== shown) return { ok: false, reason: "stale" };
  if (next === stored) return { ok: false, reason: "unchanged" };
  return { ok: true };
}

export type BodyField = keyof LocationState;

// One field of one Body Location's state: refused if the current anatomy
// is no longer the one the row was rendered for, the location is gone, or
// the field changed since; refused as invalid if the location's category
// doesn't take that field or value (bodyFieldUse). Writes only that field, so
// the others (and any other source's state) are kept, except that Healthy
// also resets the location's Bone Injury and Splinted.
export function planBodyWrite(
  current: { sourceItemId: string | null; locations: ReadonlyMap<string, BodyLocationType> },
  bodyState: BodyStateSource | undefined,
  edit: { sourceItemId: string; locationId: string; field: string; raw: string | boolean; shown: string },
): WritePlan {
  const { sourceItemId, locationId, field, raw, shown } = edit;
  const type = current.locations.get(locationId);
  if (current.sourceItemId !== sourceItemId || type === undefined) return { ok: false, reason: "stale" };
  let value: string | boolean;
  if (field === "condition" && typeof raw === "string" && isLocationCondition(raw) && allowedConditions(type).includes(raw)) value = raw;
  else if (field === "bone" && typeof raw === "string" && isBoneInjury(raw)) value = raw;
  else if (field === "splinted" && typeof raw === "boolean") value = raw;
  else return { ok: false, reason: "invalid" };
  const state = locationState(bodyState, sourceItemId, locationId);
  // A field the category never takes is invalid; one the stored condition
  // disables (Lost) means the condition changed since the row was shown.
  const use = bodyFieldUse(type, state.condition, field as BodyField);
  if (use === "inapplicable") return { ok: false, reason: "invalid" };
  if (use === "disabled") return { ok: false, reason: "stale" };
  const stored = state[field as BodyField];
  if (String(stored) !== shown) return { ok: false, reason: "stale" };
  if (stored === value) return { ok: false, reason: "unchanged" };
  const path = `system.bodyState.${sourceItemId}.${locationId}`;
  // A location made Healthy is healed whole: its Bone Injury clears and
  // its splint comes off, in the same write.
  if (field === "condition" && value === "healthy") return { ok: true, update: { [`${path}.condition`]: value, [`${path}.bone`]: "none", [`${path}.splinted`]: false } };
  return { ok: true, update: { [`${path}.${field}`]: value } };
}
