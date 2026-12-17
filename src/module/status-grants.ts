import type { DurationReading, DurationUnit } from "./items/effect-duration.js";
import { type MedicalSource, isUnconscious } from "./medical.js";
import { CONTROL_STATUSES, type ControlStatusId, STATUS_ICONS, STATUS_IDS, type StatusId, isControlStatus, isStatusId } from "./status.js";

// ── Status membership and its sources ───────────────────────────────────
//
// A Status is on while any source supplies it; the Actor shows the union:
//
//   manual   a native ActiveEffect of the Actor's own, toggled from the
//            palette or the Token HUD (an ordinary Status)
//   control  the Actor's own Medical control (medical.ts), for Bleeding
//            Out (Bleedout Active), Unconscious (Unconscious or Comatose)
//            and Choking (Respiration Choking)
//   item     an Effect Item that grants it (`system.statuses`) while it is
//            effectively active: on, owned, and not held off by an
//            inactive granting Item (the preparation's `contributing`)
//
// Every source is native to Foundry, so the Token, the HUD and anything
// else reading `actor.statuses` agree. Item grants and controls are
// conveyed by managed trackers: one ActiveEffect per granting Effect Item,
// owned by the Item and transferred to the Actor, and one per Medical
// control, owned by the Actor. A tracker is created once, by the client
// that made the change, with a fixed id (`keepId`), so two clients can
// never make two; after that it is never written. Its statuses, name and
// image are prepared from its source each time, never stored, and it is
// suppressed whenever its source supplies nothing, so activation,
// deactivation, a grant edit, a granting Item's eligibility, a copy, a
// transfer, an import or a reload never need a write. A tracker carries no
// Changes and no duration (nothing expires it with world time); the
// Effect's own Changes apply once, through the derivation.
//
// Trackers refuse edits and deletions of their own (the HUD, the palette,
// the ActiveEffect editor, a macro); they go when their Item or Actor
// does.

export const ITEM_TRACKER_ID = "dos100StatusGrnt";

export const CONTROL_TRACKER_IDS: Record<ControlStatusId, string> = {
  bleedingOut: "dos100CtlBleedOt",
  unconscious: "dos100CtlUncnscs",
  choking: "dos100CtlChoking",
};

// The operation option a system write passes, so a tracker's own guards
// let it through.
export const MANAGED_TRACKER = "dos100ManagedTracker";

const SHOW_ICON_ALWAYS = 2;

export type TrackerFlag = { kind: "item" } | { kind: "control"; status: ControlStatusId };

type FlaggedEffect = { flags?: Record<string, Record<string, unknown> | undefined> };

export function trackerFlag(effect: FlaggedEffect, systemId: string): TrackerFlag | null {
  const flag = effect.flags?.[systemId]?.["statusTracker"] as TrackerFlag | undefined;
  if (!flag || typeof flag !== "object") return null;
  if (flag.kind === "item") return flag;
  if (flag.kind === "control" && isControlStatus(flag.status)) return flag;
  return null;
}

export function itemTrackerData(systemId: string, name: string, img: string): Record<string, unknown> {
  return {
    _id: ITEM_TRACKER_ID,
    name,
    img,
    transfer: true,
    disabled: false,
    showIcon: SHOW_ICON_ALWAYS,
    statuses: [],
    flags: { [systemId]: { statusTracker: { kind: "item" } } },
  };
}

export function controlTrackerData(systemId: string, status: ControlStatusId, name: string): Record<string, unknown> {
  return {
    _id: CONTROL_TRACKER_IDS[status],
    name,
    img: STATUS_ICONS[status],
    transfer: false,
    disabled: false,
    showIcon: SHOW_ICON_ALWAYS,
    statuses: [],
    flags: { [systemId]: { statusTracker: { kind: "control", status } } },
  };
}

// ── The Medical controls as Status sources ──────────────────────────────

// Whether the control's recorded state supplies its Status. Stabilized
// isn't bleeding out; Comatose is unconscious; only Choking chokes.
export function controlSupplies(status: ControlStatusId, medical: MedicalSource): boolean {
  switch (status) {
    case "bleedingOut":
      return medical.bleedout.state === "active";
    case "unconscious":
      return isUnconscious(medical.consciousness.state);
    case "choking":
      return medical.respiration.state === "choking";
  }
}

// The control state a manual enable or clear of a mapped Status records,
// or null when the current state already says so (enabling Unconscious on
// a Comatose character keeps Comatose; clearing never touches a state
// that doesn't supply the Status, so Stabilized and Holding Breath stay).
export function controlTransition(status: ControlStatusId, enable: boolean, medical: MedicalSource): { control: (typeof CONTROL_STATUSES)[ControlStatusId]; state: string } | null {
  const control = CONTROL_STATUSES[status];
  if (enable === controlSupplies(status, medical)) return null;
  switch (status) {
    case "bleedingOut":
      return { control, state: enable ? "active" : "inactive" };
    case "unconscious":
      return { control, state: enable ? "unconscious" : "conscious" };
    case "choking":
      return { control, state: enable ? "choking" : "normal" };
  }
}

// ── Pre-Phase 18 manual control Statuses ────────────────────────────────
//
// Before the controls, Bleeding Out, Unconscious and Choking were ordinary
// Statuses: core's toggle made a native single-Status effect for each. A
// world from then can still hold them. Only such a toggle is taken over by
// its control: the control enters the Status's state (unless it already
// supplies it, so Comatose and a recorded time stay) and the toggle goes.
//
// A toggle is recognised by what core's toggle writes and nothing more
// (ActiveEffect.fromStatusEffect): enabled, exactly the one Status, named
// as the Status, with no Changes, no duration, no origin and no
// description. Anything else was authored: an effect with a timer, a
// Change, a source, notes, another name or other Statuses too is its own
// source of the Status, kept as it is, before or after the upgrade.
// Trackers and Item grants are never candidates.

export type NativeEffect = {
  id: string;
  name: string;
  disabled: boolean;
  statuses: readonly string[];
  tracker: boolean;
  changes: number;
  duration: number | null;
  origin: string | null;
  description: string;
};

export type LegacyReconcilePlan = {
  states: { control: (typeof CONTROL_STATUSES)[ControlStatusId]; state: string }[];
  deletions: string[];
};

// The Status's name as core's toggle gave it: the localized name, or the
// key itself where the toggle ran before translations loaded.
export type StatusName = (status: ControlStatusId) => readonly string[];

export function legacyControlStatus(effect: NativeEffect, names: StatusName): ControlStatusId | null {
  if (effect.tracker || effect.disabled || effect.statuses.length !== 1) return null;
  const [status] = effect.statuses;
  if (status === undefined || !isControlStatus(status)) return null;
  if (effect.changes > 0 || effect.duration !== null || effect.origin || effect.description.trim()) return null;
  return names(status).includes(effect.name) ? status : null;
}

export function planLegacyReconcile(effects: readonly NativeEffect[], medical: MedicalSource, names: StatusName): LegacyReconcilePlan | null {
  const deletions: string[] = [];
  const statuses = new Set<ControlStatusId>();
  for (const effect of effects) {
    const status = legacyControlStatus(effect, names);
    if (!status) continue;
    deletions.push(effect.id);
    statuses.add(status);
  }
  if (!deletions.length) return null;
  const states = [...statuses].flatMap((status) => {
    const transition = controlTransition(status, true, medical);
    return transition ? [transition] : [];
  });
  return { states, deletions };
}

// A control's own remaining reading: the recorded unconsciousness time
// (unknown when none is recorded), or the Turns of breath left. Bleedout
// has no time of its own.
export function controlRemaining(status: ControlStatusId, medical: MedicalSource): DurationReading | null {
  switch (status) {
    case "bleedingOut":
      return null;
    case "unconscious": {
      const { remaining, unit } = medical.consciousness;
      return remaining === null ? { kind: "unknown", unit } : { kind: "counted", value: remaining, unit, boundary: null, remaining: true };
    }
    case "choking": {
      const turns = medical.respiration.turns;
      return turns === null ? { kind: "unknown", unit: "turn" } : { kind: "counted", value: turns, unit: "turn", boundary: null, remaining: true };
    }
  }
}

// A native effect's own finite duration, in a unit the system reads.
const NATIVE_UNITS: Record<string, DurationUnit> = { rounds: "round", turns: "turn", minutes: "minute", hours: "hour", days: "day" };

export function nativeRemaining(duration: { value: number | null; units: string }): DurationReading | null {
  const unit = NATIVE_UNITS[duration.units];
  if (!unit || duration.value === null || !Number.isFinite(duration.value)) return null;
  return { kind: "counted", value: duration.value, unit, boundary: null, remaining: true };
}

// ── Sources, by Status ──────────────────────────────────────────────────

// What is left of a source: an Effect's duration reading, a control's
// recorded time or breath, or a native effect's own duration; null when
// the source has none to show.
export type StatusRemaining = DurationReading | null;

export type StatusSource =
  | { kind: "manual"; effectId: string; label: string; remaining: StatusRemaining }
  | { kind: "control"; control: (typeof CONTROL_STATUSES)[ControlStatusId]; state: string; remaining: StatusRemaining }
  | { kind: "item"; itemId: string; label: string; remaining: StatusRemaining };

export type SourceEntry = { status: StatusId; source: StatusSource };

// Every Status with at least one source, in palette order, each with its
// sources: controls, then manual effects, then granting Items by name then
// id (two Items sharing a name stay apart).
export function groupStatusSources(entries: readonly SourceEntry[]): Map<StatusId, StatusSource[]> {
  const rank = (source: StatusSource) => (source.kind === "control" ? 0 : source.kind === "manual" ? 1 : 2);
  const key = (source: StatusSource) => (source.kind === "item" ? `${source.label}\u0000${source.itemId}` : source.kind === "manual" ? source.effectId : "");
  const grouped = new Map<StatusId, StatusSource[]>();
  for (const id of STATUS_IDS) {
    const sources = entries.filter((entry) => entry.status === id).map((entry) => entry.source);
    if (!sources.length) continue;
    sources.sort((a, b) => rank(a) - rank(b) || key(a).localeCompare(key(b)));
    grouped.set(id, sources);
  }
  return grouped;
}

// What clearing a Status does, from its sources: the manual contributions
// go (a native effect is deleted, a control returns to its resting state)
// and every Item grant stays, named so the user sees why it remains.
export type ClearPlan = { manual: StatusSource[]; remainingItems: string[] };

export function planClear(sources: readonly StatusSource[]): ClearPlan {
  return {
    manual: sources.filter((source) => source.kind !== "item"),
    remainingItems: sources.flatMap((source) => (source.kind === "item" ? [source.label] : [])),
  };
}

// The Statuses an Effect grants, as saved from a picker opened a while
// ago: written only if the stored set is still the one the picker opened
// with (another window's grant is never silently replaced), and the Item
// still exists. Stored ids this build doesn't register are kept.
export type GrantWrite = { ok: true; statuses: string[] } | { ok: false; reason: "deleted" | "stale" | "unchanged" };

const setKey = (values: readonly string[]) => [...new Set(values)].sort().join("\u0000");
const sameSet = (a: readonly string[], b: readonly string[]) => setKey(a) === setKey(b);

export function planGrantWrite(opened: readonly string[], live: readonly string[] | null, checked: readonly string[]): GrantWrite {
  if (live === null) return { ok: false, reason: "deleted" };
  if (!sameSet(opened, live)) return { ok: false, reason: "stale" };
  const statuses = [...checked.filter(isStatusId), ...live.filter((id) => !isStatusId(id))];
  if (sameSet(statuses, live)) return { ok: false, reason: "unchanged" };
  return { ok: true, statuses };
}

export function statusIdsOf(values: Iterable<unknown>): StatusId[] {
  return [...values].filter(isStatusId);
}
