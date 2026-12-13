import type { Advances } from "../advances.js";
import type { BaseCharacteristics } from "../base-characteristics.js";
import { type BaseMythicCharacteristics, MYTHIC_CHARACTERISTIC_IDS, type MythicCharacteristicId } from "../base-mythic-characteristics.js";
import type { BodyLocations } from "../body-location.js";
import type { Size } from "../size.js";
import type { ActorCollection, CollectableItem, CompositionSelection } from "./collect.js";
import type { Diagnostics } from "./diagnostics.js";

// ── Character composition ───────────────────────────────────────────────
//
// Resolves the foundational profile from the selected Race and Soldier
// Type (see docs/architecture.md, "Character composition"):
//   - Characteristic availability is the Race's when a Race is selected:
//     its ordinary lineup and its Mythic profile are authoritative, and
//     nothing falls back to the Soldier Type, neither a Characteristic the
//     Race lineup leaves absent, nor a Mythic profile the Race doesn't
//     have. A selected Race without a lineup is an incomplete profile, not
//     a cue to use the Soldier Type's. With no Race selected, the selected
//     Soldier Type supplies both.
//   - Each ordinary Characteristic may be absent (null) in a complete
//     lineup; each Mythic value is null (absent) or a number (zero is a
//     real value).
//   - Size and Body Locations resolve whole, as before: the Race's when it
//     supplies one, otherwise the Soldier Type's. Two anatomies are never
//     merged.
//   - Advances come from the selected Race and Soldier Type and every
//     active Template, whichever supplies the base.
// A property nobody supplies is null, with a diagnostic: never a
// stand-in profile of zeroes, and never an assumed humanoid.

type FoundationSystem = {
  advances?: Advances;
  baseCharacteristics?: BaseCharacteristics | null;
  baseMythicCharacteristics?: BaseMythicCharacteristics | null;
  baseSize?: Size | null;
  bodyLocations?: BodyLocations | null;
};

export type SourceRef = { itemId: string; label: string };

export type Sourced<T> = { value: T; source: SourceRef };

// Which part of the composition supplies the advances, so a breakdown can
// say so (the Item's name alone doesn't).
export type AdvanceSource = SourceRef & { kind: "race" | "soldierType" | "template"; advances: Advances };

// The Body Locations in play, and the Item they come from. Per-Actor
// medical state is keyed by that Item's id and each location's
// identifier, so switching away and back restores it, and a different
// anatomy never inherits another's destroyed limbs.
export type Anatomy = { source: SourceRef; locations: BodyLocations };

export type Composition = {
  baseCharacteristics: Sourced<BaseCharacteristics> | null;
  mythic: Record<MythicCharacteristicId, Sourced<number> | null>;
  size: Sourced<Size> | null;
  anatomy: Anatomy | null;
  advanceSources: AdvanceSource[];
};

function selected(selection: CompositionSelection): CollectableItem | null {
  return selection.status === "selected" ? selection.item : null;
}

const ref = (item: CollectableItem): SourceRef => ({ itemId: item.id, label: item.name });

const foundation = (item: CollectableItem | null): FoundationSystem | null => (item ? (item.system as FoundationSystem) : null);

function firstSupplied<T>(candidates: [CollectableItem | null, (system: FoundationSystem) => T | null | undefined][]): Sourced<T> | null {
  for (const [item, read] of candidates) {
    const system = foundation(item);
    if (!item || !system) continue;
    const value = read(system);
    if (value !== null && value !== undefined) return { value, source: ref(item) };
  }
  return null;
}

const nonEmpty = (locations: BodyLocations | null | undefined) => (locations && Object.keys(locations).length > 0 ? locations : null);

export function resolveComposition(collection: ActorCollection, diagnostics: Diagnostics): Composition {
  const race = selected(collection.race);
  const soldierType = selected(collection.soldierType);
  const order: [CollectableItem | null, CollectableItem | null] = [race, soldierType];
  // Nothing chosen at all is one problem, not three: the missing Base
  // Characteristics, Size and Body Locations are reported separately only
  // when a selection exists but doesn't supply them (or several conflict).
  const nothingSelected = collection.race.status === "none" && collection.soldierType.status === "none";
  const report = (code: "missingBaseCharacteristics" | "missingSize" | "missingAnatomy") => {
    if (!nothingSelected) diagnostics.push({ code });
  };
  if (nothingSelected) diagnostics.push({ code: "noComposition" });

  // The one Item that decides which Characteristics exist: the Race when
  // one is selected, else the Soldier Type.
  const authority = race ?? soldierType;
  const authoritySystem = foundation(authority);
  const lineup = authoritySystem?.baseCharacteristics ?? null;
  const baseCharacteristics: Sourced<BaseCharacteristics> | null = authority && lineup ? { value: lineup, source: ref(authority) } : null;
  if (!baseCharacteristics) report("missingBaseCharacteristics");

  const mythicProfile = authoritySystem?.baseMythicCharacteristics ?? null;
  const mythic = Object.fromEntries(
    MYTHIC_CHARACTERISTIC_IDS.map((id) => {
      const value = mythicProfile?.[id];
      return [id, authority && value !== null && value !== undefined ? { value, source: ref(authority) } : null];
    }),
  ) as Record<MythicCharacteristicId, Sourced<number> | null>;

  const size = firstSupplied<Size>(order.map((item) => [item, (system) => system.baseSize]));
  if (!size) report("missingSize");

  const anatomySource = firstSupplied<BodyLocations>(order.map((item) => [item, (system) => nonEmpty(system.bodyLocations)]));
  if (!anatomySource) report("missingAnatomy");

  const advanceSources: AdvanceSource[] = [];
  const advancing: [AdvanceSource["kind"], CollectableItem | null][] = [
    ["race", race],
    ["soldierType", soldierType],
    ...collection.templates.map((item): [AdvanceSource["kind"], CollectableItem] => ["template", item]),
  ];
  for (const [kind, item] of advancing) {
    const advances = foundation(item)?.advances;
    if (item && advances) advanceSources.push({ ...ref(item), kind, advances });
  }

  return {
    baseCharacteristics,
    mythic,
    size,
    anatomy: anatomySource ? { source: anatomySource.source, locations: anatomySource.value } : null,
    advanceSources,
  };
}
