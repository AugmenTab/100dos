// Anatomy, independent of any Actor-specific state. A BodyLocation says what
// a location *is* (its category, label, side, and order); Damage Resistance
// (damage-resistance.ts) composes it with the per-Actor values that only
// make sense once a body is in play. Race and Soldier Type Items carry
// BodyLocations on their own, as an anatomical definition.

export type BodyLocationType = "head" | "torso" | "arm" | "leg" | "wing" | "tail";

// Fixed presentation order for the categories — not a runtime property of
// BodyLocationType itself (TS unions aren't ordered), just the one place
// that order is declared.
export const BODY_LOCATION_TYPES: BodyLocationType[] = ["head", "torso", "arm", "leg", "wing", "tail"];

export type LocationPlacement = "left" | "right" | "none";

// Presentation order within a category — "left" and "right" pair up
// visually before an unpaired "none" location.
export const LOCATION_PLACEMENTS: LocationPlacement[] = ["left", "right", "none"];

export type BodyLocation = {
  type: BodyLocationType;
  label: string;
  placement: LocationPlacement;
  order: number;
};

// The reversed-digit hit numbers an anatomy's location covers (1–100,
// inclusive; "00" reads as 100). Optional and anatomy-only: a location
// without one leaves an ordinary hit's location to be chosen by hand, and
// an anatomy that never set one stores and exports nothing new.
export type HitRange = { from: number; to: number };
export type AnatomyLocation = BodyLocation & { hit?: HitRange | null };

// A keyed collection of arbitrary locations (e.g. "leftArm", "frontLeftLeg",
// "head1") rather than a fixed six-location humanoid shape or an array —
// the key is the location's stable identity, not its position.
export type BodyLocations = Record<string, AnatomyLocation>;

// The standard humanoid body, each region with the reversed hit numbers
// the rulebook's Hit Location table gives it. Labels are localization keys.
export const STANDARD_HUMANOID: readonly { key: string; type: BodyLocationType; placement: LocationPlacement; labelKey: string; hit: HitRange }[] = [
  { key: "head", type: "head", placement: "none", labelKey: "DOS100.humanoid.head", hit: { from: 1, to: 10 } },
  { key: "torso", type: "torso", placement: "none", labelKey: "DOS100.humanoid.torso", hit: { from: 61, to: 100 } },
  { key: "leftArm", type: "arm", placement: "left", labelKey: "DOS100.humanoid.leftArm", hit: { from: 11, to: 20 } },
  { key: "rightArm", type: "arm", placement: "right", labelKey: "DOS100.humanoid.rightArm", hit: { from: 21, to: 30 } },
  { key: "leftLeg", type: "leg", placement: "left", labelKey: "DOS100.humanoid.leftLeg", hit: { from: 31, to: 45 } },
  { key: "rightLeg", type: "leg", placement: "right", labelKey: "DOS100.humanoid.rightLeg", hit: { from: 46, to: 60 } },
];

// That body as an anatomy, for the Body Locations editors' shortcut.
export function standardHumanoidLocations(label: (key: string) => string): BodyLocations {
  return Object.fromEntries(STANDARD_HUMANOID.map(({ key, type, placement, labelKey, hit }) => [key, { type, label: label(labelKey), placement, order: 0, hit: { ...hit } }]));
}

// Which location a reversed hit number falls in, against an anatomy's own
// ranges. Manual when any location lacks a range, nothing covers it, or
// more than one does: never a guessed (human) table.
export type HitResolution = { kind: "resolved"; key: string; label: string } | { kind: "manual"; reason: "noRanges" | "uncovered" | "ambiguous" };

export function hitNumber(digits: string): number {
  const n = Number(digits);
  return n === 0 ? 100 : n;
}

export function resolveHitLocation(locations: Readonly<Record<string, AnatomyLocation>> | null, digits: string): HitResolution {
  const entries = Object.entries(locations ?? {});
  if (entries.length === 0 || entries.some(([, l]) => !l.hit)) return { kind: "manual", reason: "noRanges" };
  const n = hitNumber(digits);
  const matches = entries.filter(([, l]) => n >= l.hit!.from && n <= l.hit!.to);
  if (matches.length === 0) return { kind: "manual", reason: "uncovered" };
  if (matches.length > 1) return { kind: "manual", reason: "ambiguous" };
  const [key, location] = matches[0]!;
  return { kind: "resolved", key, label: location.label };
}

// A location's stable key from its label (a Called Shot names the label):
// only when exactly one location bears it.
export function locationKeyOf(locations: Readonly<Record<string, AnatomyLocation>> | null, label: string): string | null {
  const matches = Object.entries(locations ?? {}).filter(([, l]) => l.label === label);
  return matches.length === 1 ? matches[0]![0] : null;
}

// Sorts a set of same-category locations for display: `order` ascending,
// then `placement` (left, then right, then none). Never infers pairing or
// ordering from the label — both are explicit fields. Generic so callers
// that pair each location with its key, or carry extra per-Actor state
// (e.g. a DamageResistanceLocation), don't lose those properties through
// the sort.
export function sortLocationsForDisplay<T extends BodyLocation>(locations: T[]): T[] {
  return [...locations].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return LOCATION_PLACEMENTS.indexOf(a.placement) - LOCATION_PLACEMENTS.indexOf(b.placement);
  });
}

// Every location of a collection, paired with its key, in full display
// order: category (BODY_LOCATION_TYPES), then sortLocationsForDisplay within
// each category.
export function orderedBodyLocations<T extends BodyLocation>(locations: Record<string, T>): (T & { key: string })[] {
  const entries = Object.entries(locations).map(([key, location]) => ({ ...location, key }));
  return BODY_LOCATION_TYPES.flatMap((type) => sortLocationsForDisplay(entries.filter((location) => location.type === type)));
}

// The anatomical fields alone, spread into any schema that composes a
// BodyLocation (see damage-resistance.ts).
export function bodyLocationFields(): Record<string, foundry.data.fields.DataField> {
  const { StringField, NumberField } = foundry.data.fields;
  return {
    type: new StringField({ required: true, initial: "head", choices: BODY_LOCATION_TYPES }),
    label: new StringField({ required: true, initial: "" }),
    placement: new StringField({ required: true, initial: "none", choices: LOCATION_PLACEMENTS }),
    order: new NumberField({ required: true, initial: 0, integer: true }),
  };
}

// A keyed BodyLocations collection. Required collections start empty — an
// empty collection is not a valid anatomy for gameplay, but it is the
// honest "not yet authored" state. Nullable collections start null, meaning
// no anatomy is supplied at all.
export function bodyLocationsField(options: { nullable: boolean }): foundry.data.fields.TypedObjectField {
  const { SchemaField, TypedObjectField, NumberField } = foundry.data.fields;
  const bound = () => new NumberField({ required: true, nullable: false, integer: true, min: 1, max: 100, initial: 1 });
  // An anatomy's hit range: absent until authored, so existing anatomies
  // store and export exactly what they did.
  const hit = new SchemaField({ from: bound(), to: bound() }, { required: false, nullable: true, initial: undefined });
  return new TypedObjectField(new SchemaField({ ...bodyLocationFields(), hit }), {
    required: true,
    nullable: options.nullable,
    initial: options.nullable ? null : {},
  });
}
