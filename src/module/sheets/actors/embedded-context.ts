import { type EmbeddedLocation, type EmbeddedObject, type EmbeddedObjectKind, type EmbeddedState, needleGroups, sortedRecords } from "../../embedded-objects.js";
import type { LocationOption } from "../../effect-location.js";

// The Medical tab's Embedded Objects (templates/actors/pc/medical.hbs):
// Needle groups with their contributions, the other objects one by one,
// the Immediate Concerns cues that open them, and each Body Location's
// summary. Everything is prepared here; nothing writes.

export type EmbeddedText = {
  format: (key: string, data?: Record<string, string>) => string;
  number: (value: number) => string;
};

const P = "DOS100.embedded";

// A cue or summary that opens (and focuses) one group or record; a cue's
// detail (the count, or the trigger) reads at its end.
export type EmbeddedLink = { key: string; text: string; detail?: string };

export type NeedleRecordRow = {
  id: string;
  location: string;
  locationUnavailable: boolean;
  quantity: string;
  shooter: string;
  notes: string;
  provenance: string;
};

export type NeedleRow = {
  key: string;
  group: string;
  weapon: string;
  shooters: string;
  count: string;
  ready: boolean;
  status: string;
  dice: string;
  locations: string;
  // One pip per Needle of the threshold (at most 16 drawn).
  pips: boolean[];
  expanded: boolean;
  records: NeedleRecordRow[];
  // The ids the group showed, for Clear Group's stale check.
  recordIds: string;
};

export type OtherRow = {
  key: string;
  id: string;
  kind: EmbeddedObjectKind;
  kindLabel: string;
  weapon: string;
  shooter: string;
  location: string;
  locationUnavailable: boolean;
  damage: string;
  damageNote: string;
  trigger: string;
  help: string;
  notes: string;
  provenance: string;
  expanded: boolean;
};

export type EmbeddedContext = {
  editable: boolean;
  empty: boolean;
  needles: NeedleRow[];
  others: OtherRow[];
  concerns: EmbeddedLink[];
  // Each Body Location's objects, keyed by "<sourceItemId>.<locationId>".
  byLocation: Record<string, EmbeddedLink[]>;
};

export const needleKey = (group: string) => `n-${group}`;
export const objectKey = (id: string) => `i-${id}`;

export function locationKey(location: { sourceItemId: string; locationId: string }): string {
  return `${location.sourceItemId}.${location.locationId}`;
}

// A recorded location reads by the current anatomy's label when it is
// still there; otherwise by the label it had, marked unavailable. A
// location is never matched to another limb by label or position.
function locationText(location: EmbeddedLocation | null, options: readonly LocationOption[], text: EmbeddedText): { label: string; unavailable: boolean } {
  if (!location) return { label: text.format(`${P}.unspecified`), unavailable: false };
  const current = options.find((option) => option.sourceItemId === location.sourceItemId && option.locationId === location.locationId);
  if (current) return { label: current.label, unavailable: false };
  return { label: text.format(`${P}.locationUnavailable`, { label: location.label || location.locationId }), unavailable: true };
}

function provenanceText(object: EmbeddedObject, text: EmbeddedText): string {
  const p = object.provenance;
  if (!p) return text.format(`${P}.manual`);
  return text.format(`${P}.fromAttack`, { test: text.number(p.testIndex + 1), hit: text.number(p.hitIndex + 1) });
}

const shooterText = (object: EmbeddedObject, text: EmbeddedText) => object.shooter?.label || text.format(`${P}.unknownSource`);

export function embeddedContext(state: EmbeddedState | undefined, input: { options: readonly LocationOption[]; expanded: ReadonlySet<string>; editable: boolean }, text: EmbeddedText): EmbeddedContext {
  const embedded = state ?? { objects: {}, events: {}, ingested: [], sequence: 1 };
  const byLocation: Record<string, EmbeddedLink[]> = {};
  const atLocation = (location: EmbeddedLocation | null, link: EmbeddedLink) => {
    const at = location ? locationKey(location) : "";
    (byLocation[at] ??= []).push(link);
  };

  const needles: NeedleRow[] = needleGroups(embedded).map((group) => {
    const key = needleKey(group.group);
    const shooters = group.shooters.map((s) => s || text.format(`${P}.unknownSource`)).join(" / ");
    const records = group.records.map(({ id, object }) => {
      const location = locationText(object.location, input.options, text);
      atLocation(object.location, { key, text: text.format(`${P}.locationSummary.needle`, { count: text.number(object.quantity), weapon: group.weapon }) });
      return {
        id,
        location: location.label,
        locationUnavailable: location.unavailable,
        quantity: text.format(object.quantity === 1 ? `${P}.needleCount.one` : `${P}.needleCount.other`, { count: text.number(object.quantity) }),
        shooter: shooterText(object, text),
        notes: object.notes,
        provenance: provenanceText(object, text),
      };
    });
    const locations = [...new Set(records.map((r) => r.location))].join(", ");
    return {
      key,
      group: group.group,
      weapon: group.weapon,
      shooters,
      count: text.format(`${P}.ofThreshold`, { count: text.number(group.count), threshold: text.number(group.threshold) }),
      ready: group.ready,
      status: group.ready ? text.format(`${P}.ready`) : text.format(`${P}.more`, { count: text.number(group.threshold - group.count) }),
      dice: text.format(`${P}.supercombineDice`, { dice: text.number(group.threshold) }),
      locations,
      pips: Array.from({ length: Math.min(group.threshold, 16) }, (_, i) => i < group.count),
      expanded: input.expanded.has(key),
      records,
      recordIds: group.records.map((r) => r.id).join(" "),
    };
  });

  const others: OtherRow[] = sortedRecords(embedded)
    .filter(({ object }) => object.kind !== "needle")
    .map(({ id, object }) => {
      const key = objectKey(id);
      const location = locationText(object.location, input.options, text);
      const kindLabel = text.format(`${P}.kinds.${object.kind}`);
      atLocation(object.location, { key, text: text.format(`${P}.locationSummary.other`, { kind: kindLabel, weapon: object.source.label }) });
      return {
        key,
        id,
        kind: object.kind,
        kindLabel,
        weapon: object.source.label,
        shooter: shooterText(object, text),
        location: location.label,
        locationUnavailable: location.unavailable,
        damage: object.damage,
        damageNote: text.format(object.kind === "impaled" ? `${P}.damageFull` : `${P}.damageBase`),
        trigger: text.format(`${P}.triggers.${object.kind}`),
        help: text.format(`${P}.help.${object.kind}`),
        notes: object.notes,
        provenance: provenanceText(object, text),
        expanded: input.expanded.has(key),
      };
    });

  // Immediate Concerns: each ready Needle group, then one cue per other
  // kind present, opening its first record.
  const concerns: EmbeddedLink[] = needles
    .filter((row) => row.ready)
    .map((row) => ({ key: row.key, text: text.format(`${P}.concerns.supercombine`, { weapon: row.weapon, shooters: row.shooters }), detail: row.count }));
  for (const kind of ["spike", "arrow", "impaled"] as const) {
    const rows = others.filter((row) => row.kind === kind);
    if (rows.length) concerns.push({ key: rows[0]!.key, text: text.format(`${P}.concerns.${kind}`, { count: text.number(rows.length) }), detail: text.format(`${P}.concerns.${kind}Trigger`) });
  }

  return { editable: input.editable, empty: needles.length === 0 && others.length === 0, needles, others, concerns, byLocation };
}
