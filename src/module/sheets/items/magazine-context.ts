import { ammunitionAbbreviation } from "../../items/ammunition-snapshot.js";
import { NUMERIC_OVERRIDE_TYPES, type AttackOverrides, type NumericOverride, summarizeOverrides } from "../../items/overrides.js";
import {
  type AmmunitionStorage,
  STORAGE_TYPES,
  describeSequence,
  isDiscreteStorage,
  isEmptyStorage,
  storedCount,
} from "../../items/storage.js";

type Option = { value: string; labelKey: string; selected: boolean };

export type MagazineSystem = {
  nickname: string;
  family: string;
  caliber: string;
  capacity: number;
  storage: AmmunitionStorage;
  reloadTimeOverride: NumericOverride | null;
  attackOverrides: AttackOverrides;
};

// Where the Magazine is, as far as the sheet needs to say: in which Weapon
// (and whether locked there), and whether operations needing an owning
// Actor are possible.
export type MagazinePlacement = {
  owned: boolean;
  weapon: { id: string; name: string; internal: boolean } | null;
};

export type MagazineContext = {
  storageOptions: Option[];
  // The storage type can't change while anything is stored.
  storageLocked: boolean;
  count: number;
  capacity: number;
  discrete: {
    sequence: { label: string; quantity: number; name: string }[];
    pattern: { label: string; quantity: number; name: string }[] | null;
    canTopUp: boolean;
    canRefill: boolean;
    canUnload: boolean;
  } | null;
  // Rounds installed in a detachable Weapon: changed only once ejected (the
  // planners' contentsBlocker refuses them too).
  contentsLocked: boolean;
  battery: { value: number; canRecharge: boolean; canDrain: boolean } | null;
  tank: { name: string | null; value: number; canDrain: boolean } | null;
  reloadOverride: { enabled: boolean; operationOptions: Option[]; value: string };
  overridesSummary: string[];
  placement: MagazinePlacement;
  // Explanation for controls that need an owning Actor.
  ownershipHintKey: string | null;
};

// Render context for the Magazine Details fields. Pure, so the browser
// tier renders the same context the sheet does.
export function magazineContext(system: MagazineSystem, placement: MagazinePlacement, localize: (key: string) => string): MagazineContext {
  const { storage } = system;
  const count = storedCount(storage);
  const owned = placement.owned;
  const contentsLocked = isDiscreteStorage(storage) && placement.weapon !== null && !placement.weapon.internal;
  const editable = owned && !contentsLocked;
  const describe = (id: string, quantity: number) => {
    const snapshot = isDiscreteStorage(storage) ? storage.ammunition[id] : undefined;
    return { label: ammunitionAbbreviation(snapshot), quantity, name: snapshot?.name ?? id };
  };
  return {
    storageOptions: (Object.keys(STORAGE_TYPES) as (keyof typeof STORAGE_TYPES)[]).map((value) => ({ value, labelKey: STORAGE_TYPES[value], selected: value === storage.type })),
    storageLocked: !isEmptyStorage(storage),
    count,
    capacity: system.capacity,
    discrete: isDiscreteStorage(storage)
      ? {
          sequence: describeSequence(storage, ammunitionAbbreviation).map((run) => ({ ...run, name: storage.ammunition[run.ammunitionId]?.name ?? run.ammunitionId })),
          pattern: storage.pattern ? storage.pattern.entries.map((entry) => describe(entry.ammunitionId, entry.quantity)) : null,
          canTopUp: editable && storage.pattern !== null && count < system.capacity,
          canRefill: editable,
          canUnload: editable && count > 0,
        }
      : null,
    contentsLocked,
    battery: storage.type === "battery" ? { value: storage.value, canRecharge: owned && storage.value < system.capacity, canDrain: owned && storage.value > 0 } : null,
    tank: storage.type === "tank" ? { name: storage.ammunition?.name ?? null, value: storage.value, canDrain: owned && storage.value > 0 } : null,
    reloadOverride: {
      enabled: system.reloadTimeOverride !== null,
      operationOptions: (Object.keys(NUMERIC_OVERRIDE_TYPES) as (keyof typeof NUMERIC_OVERRIDE_TYPES)[]).map((value) => ({
        value,
        labelKey: NUMERIC_OVERRIDE_TYPES[value],
        selected: value === system.reloadTimeOverride?.type,
      })),
      value: system.reloadTimeOverride?.value ?? "",
    },
    overridesSummary: summarizeOverrides(system.attackOverrides, localize),
    placement,
    ownershipHintKey: owned ? null : "DOS100.magazine.hints.needsOwner",
  };
}
