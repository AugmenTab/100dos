import { type PcSystem } from "../../actors/pc.js";
import { CHARACTERISTIC_IDS, type CharacteristicId } from "../../characteristic.js";
import { type Contributions } from "../../contribution.js";
import { MAX_ADVANCE } from "../../advances.js";
import { MAX_MYTHIC_ADVANCE, MYTHIC_CHARACTERISTIC_IDS, type MythicCharacteristicId } from "../../base-mythic-characteristics.js";
import { sortedLanguages } from "../../languages.js";
import { MAX_LUCK_UPGRADES, MAX_WOUND_UPGRADES } from "../../xp-operations.js";
import { selectedItemId } from "../../exclusive-activation.js";

// Render context for Record → Basics, from the prepared Actor alone: the
// unified Characteristics table, the owned Race and Soldier Type tables,
// Size, the permanent upgrades and Languages. Every value shown is
// prepared; the page writes only through the form (Creation, Burnt Luck)
// and the coordinated XP operations (pc-sheet.ts).

export type AdvanceControl = {
  // The applied count the pips show, out of `max`; the controls act on
  // the personal count, which is never below zero or past the cap.
  count: number;
  max: number;
  contributions: Contributions;
  canPurchase: boolean;
  canRefund: boolean;
};

export type BasicsCharacteristicRow = {
  kind: "ordinary" | "mythic";
  id: CharacteristicId;
  // A Mythic Characteristic established by Changes alone has no
  // foundational value.
  base: number | null;
  // Ordinary rows only: the stored allocation (a form field).
  creation: number | null;
  advance: AdvanceControl;
  value: number;
  contributions: Contributions;
  // Ordinary rows only.
  mod: { value: number; contributions: Contributions } | null;
};

export type CompositionRow = { id: string; name: string; img: string; selected: boolean };
export type CompositionTable = { rows: CompositionRow[]; noneSelected: boolean };

export type BasicsContext = {
  characteristicRows: BasicsCharacteristicRow[];
  creationTotal: number;
  races: CompositionTable;
  soldierTypes: CompositionTable;
  size: PcSystem["size"];
  wounds: AdvanceControl;
  luck: AdvanceControl;
  burntLuck: number;
  languages: { key: string; name: string; xpCost: number }[];
  language: { value: number; max: number | null; contributions: Contributions; overLimit: boolean };
};

type OwnedItem = { id: string; name: string; img: string | null; active: boolean };

const asCandidate = (type: string) => (item: OwnedItem) => ({ id: item.id, type, active: item.active });

function compositionTable(owned: readonly OwnedItem[], selectedId: string | null): CompositionTable {
  // At most one is selected; system.active is the selection, resolved by
  // the same rule as the derivation and the Dashboard's selector.
  const rows = owned.map((item) => ({ id: item.id, name: item.name, img: item.img ?? "icons/svg/item-bag.svg", selected: item.id === selectedId }));
  return { rows, noneSelected: !rows.some((row) => row.selected) };
}

export function basicsContext(system: PcSystem, owned: { races: readonly OwnedItem[]; soldierTypes: readonly OwnedItem[] }): BasicsContext {
  const ordinary: BasicsCharacteristicRow[] = CHARACTERISTIC_IDS.flatMap((id) => {
    const c = system.characteristics[id];
    // Only a Characteristic the character has gets a row; zero is a value.
    if (c.available !== "present" || c.value === null || c.mod.value === null) return [];
    return [
      {
        kind: "ordinary" as const,
        id,
        base: c.base,
        creation: c.creation,
        advance: {
          count: c.advancement,
          max: MAX_ADVANCE,
          contributions: c.advancementContributions,
          canPurchase: c.advancement < MAX_ADVANCE && c.advances < MAX_ADVANCE,
          canRefund: c.advances > 0,
        },
        value: c.value,
        contributions: c.contributions,
        mod: { value: c.mod.value, contributions: c.mod.contributions },
      },
    ];
  });
  const mythic: BasicsCharacteristicRow[] = MYTHIC_CHARACTERISTIC_IDS.flatMap((id: MythicCharacteristicId) => {
    const m = system.mythicCharacteristics[id];
    if (!m) return [];
    const purchased = system.mythicAdvances[id] ?? 0;
    return [
      {
        kind: "mythic" as const,
        id,
        base: m.base,
        creation: null,
        advance: {
          count: m.advancement,
          max: MAX_MYTHIC_ADVANCE,
          contributions: m.advancementContributions,
          canPurchase: m.advancement < MAX_MYTHIC_ADVANCE,
          canRefund: purchased > 0,
        },
        value: m.value,
        contributions: m.contributions,
        mod: null,
      },
    ];
  });
  const creationTotal = CHARACTERISTIC_IDS.reduce((sum, id) => sum + (system.characteristics[id].creation ?? 0), 0);
  const upgrades = system.wounds.upgrades;
  const purchasedLuck = system.luck.purchased;
  const count = Object.keys(system.languages ?? {}).length;
  return {
    characteristicRows: [...ordinary, ...mythic],
    creationTotal,
    races: compositionTable(owned.races, selectedItemId(owned.races.map(asCandidate("race")), "race")),
    soldierTypes: compositionTable(owned.soldierTypes, selectedItemId(owned.soldierTypes.map(asCandidate("soldierType")), "soldierType")),
    size: system.size,
    wounds: {
      count: Math.min(upgrades, MAX_WOUND_UPGRADES),
      max: MAX_WOUND_UPGRADES,
      contributions: [],
      canPurchase: upgrades < MAX_WOUND_UPGRADES,
      canRefund: upgrades > 0,
    },
    luck: {
      count: Math.min(purchasedLuck, MAX_LUCK_UPGRADES),
      max: MAX_LUCK_UPGRADES,
      contributions: [],
      canPurchase: purchasedLuck < MAX_LUCK_UPGRADES,
      canRefund: purchasedLuck > 0,
    },
    burntLuck: system.luck.burnt,
    languages: sortedLanguages(system.languages ?? {}),
    language: {
      value: count,
      max: system.language?.max ?? null,
      contributions: system.language?.contributions ?? [],
      overLimit: system.language?.max !== null && system.language?.max !== undefined && count > system.language.max,
    },
  };
}
