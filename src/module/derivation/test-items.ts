// Plain prepared Item views for derivation unit tests. Each builder gives
// the fields its stage reads; Weight and Price totals are already derived,
// as an Item's own preparation leaves them.
import type { PcSource } from "../actors/pc.js";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { blankStatisticFormulas } from "../statistic-formulas.js";
import { healthyMedical } from "../medical.js";
import type { ChangeData, ConditionalChangeData } from "../change.js";
import type { CollectableItem } from "./collect.js";
import type { MovementSource } from "./movement.js";

type Grant = Partial<CollectableItem["grant"]>;

export type ItemOptions = {
  name?: string;
  system?: Record<string, unknown>;
  grant?: Grant;
  changes?: Partial<ChangeData>[];
  notes?: Partial<ConditionalChangeData>[];
};

let counter = 0;

export function change(target: string, formula: string, extra: Partial<ChangeData> = {}): Partial<ChangeData> {
  counter += 1;
  return { id: `c${String(counter).padStart(4, "0")}`, enabled: true, target: target as ChangeData["target"], mode: "add", formula, source: { id: "", name: "" }, ...extra };
}

export function note(target: string, value: string, extra: Partial<ConditionalChangeData> = {}): Partial<ConditionalChangeData> {
  counter += 1;
  return { id: `n${String(counter).padStart(4, "0")}`, enabled: true, target: target as ConditionalChangeData["target"], value, source: { id: "", name: "" }, ...extra };
}

export function view(id: string, type: string, options: ItemOptions = {}): CollectableItem {
  return {
    id,
    type,
    name: options.name ?? id,
    img: "",
    system: {
      changes: { computed: options.changes ?? [], conditional: options.notes ?? [] },
      ...options.system,
    },
    grant: { grantedBy: null, childItemIds: [], supplementItemIds: [], ...options.grant },
  };
}

export type PhysicalOptions = ItemOptions & {
  in?: string | null;
  actual?: number;
  felt?: number;
  price?: number;
  carried?: boolean;
  equipped?: boolean;
};

export function physicalView(id: string, type: string, options: PhysicalOptions = {}): CollectableItem {
  const actual = options.actual ?? 0;
  return view(id, type, {
    ...options,
    system: {
      containerId: options.in ?? null,
      carried: options.carried ?? true,
      equipped: options.equipped ?? false,
      carryingUnits: 0,
      weight: { actual: { total: actual }, felt: { total: options.felt ?? actual } },
      price: { total: options.price ?? 0 },
      ...(type === "container" ? { weightBehavior: { type: "normal" }, capacity: { weight: null, carryingUnits: null } } : {}),
      ...options.system,
    },
  });
}

export const active = (id: string, type: string, options: ItemOptions = {}) =>
  view(id, type, { ...options, system: { active: true, ...options.system } });

// An Actor's authored movement with only land, and no formulas.
export function landOnly(): MovementSource {
  const speed = () => ({ formula: "" });
  return {
    mode: "land",
    base: { half: speed(), full: speed(), charge: speed(), run: speed(), sprint: null, jump: speed(), leap: speed(), climb: speed(), swim: { half: speed(), full: speed() } },
    climb: null,
    swim: null,
    fly: null,
    burrow: null,
  };
}

// A PC's authored data with nothing in it: every Characteristic 0 beyond
// its base, no ledgers, records or state, land movement only.
export function blankPcSource(overrides: Partial<PcSource> = {}): PcSource {
  return {
    xp: { ledger: [] },
    finances: { ledger: [] },
    characteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource,
    mythicAdvances: { str: 0, tou: 0, agi: 0 },
    languages: {},
    weaponTrainings: {},
    factionTrainings: {},
    senses: { selected: null },
    wounds: { value: 0, temp: 0, upgrades: 0 },
    fatigue: { value: 0 },
    luck: { value: 0, purchased: 0, burnt: 0 },
    movement: landOnly(),
    bodyState: {},
    armorAssignments: {},
    medical: healthyMedical(),
    energyShields: { primarySourceId: null, sources: {} },
    skills: {},
    educations: {},
    formulas: blankStatisticFormulas(),
    automation: { tokenVision: true },
    ...overrides,
  };
}

// Counts how many times the source collection is walked.
export function countingIterable<T>(items: readonly T[]): { iterable: Iterable<T>; walks: () => number; reads: () => number } {
  let walks = 0;
  let reads = 0;
  return {
    iterable: {
      [Symbol.iterator]() {
        walks += 1;
        let index = 0;
        return {
          next(): IteratorResult<T> {
            if (index >= items.length) return { done: true, value: undefined };
            reads += 1;
            return { done: false, value: items[index++]! };
          },
        };
      },
    },
    walks: () => walks,
    reads: () => reads,
  };
}
