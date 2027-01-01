// Context shape mirrors PcActorSheet._prepareContext()'s Dashboard-relevant
// output (src/module/sheets/actors/pc-sheet.ts) closely enough to render
// actors/pc/dashboard.hbs faithfully for the portable Dashboard tests. Only
// fields those tests actually exercise are populated with realistic
// non-default values; everything else gets safe empty/false defaults.
// The Race/Soldier Type selectors render through the harness's narrow
// selectOptions stand-in (see render.ts).
import { type PcSystem } from "../../../src/module/actors/pc.js";
import { type CompositionSelector } from "../../../src/module/sheets/actors/pc-sheet.js";
import { type CharacteristicId, type Characteristic } from "../../../src/module/characteristic.js";
import { type Contribution } from "../../../src/module/contribution.js";
import { type QuickUseRow } from "../../../src/module/sheets/actors/quick-use-context.js";
import { type DeepPartial } from "./deep-partial.js";
import { type BasicsSenses } from "../../../src/module/sheets/actors/basics-context.js";
import { type ShieldDashboard } from "../../../src/module/sheets/energy-shield-context.js";

type ValueWithContributions = { value: number; contributions?: Contribution[] };

const CHARACTERISTIC_IDS: readonly CharacteristicId[] = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];

function zeroMovementStat(): ValueWithContributions {
  return { value: 0, contributions: [] };
}

/** Default "land" mode base: every field the template's land branch reads, zeroed. */
function defaultMovementBase(): Record<string, unknown> {
  return {
    half: zeroMovementStat(),
    full: zeroMovementStat(),
    charge: zeroMovementStat(),
    run: zeroMovementStat(),
    jump: zeroMovementStat(),
    leap: zeroMovementStat(),
    climb: zeroMovementStat(),
    swim: { half: zeroMovementStat(), full: zeroMovementStat() },
    sprint: null,
  };
}

function defaultCharacteristics(): Partial<Record<CharacteristicId, DeepPartial<Characteristic>>> {
  const out: Partial<Record<CharacteristicId, DeepPartial<Characteristic>>> = {};
  for (const id of CHARACTERISTIC_IDS) out[id] = { available: "present", value: 0, temp: 0, advancement: 0, advancementContributions: [], contributions: [] };
  return out;
}

// One owned Race/Soldier Type as a selector option; `active` marks the
// selection, mirroring how the real sheet derives it from system.active.
export type CompositionItemFixture = { id: string; name: string; img?: string; active?: boolean };

/** Builds one selector exactly as PcActorSheet#compositionSelector shapes it. */
export function buildCompositionSelector(
  type: CompositionSelector["type"],
  owned: CompositionItemFixture[] = [],
): CompositionSelector {
  const labels = {
    race: { label: "Race", noneLabel: "None", addLabel: "Add Race" },
    soldierType: { label: "Soldier Type", noneLabel: "None", addLabel: "Add Soldier Type" },
  }[type];
  const selected = owned.find((item) => item.active) ?? null;
  return {
    type,
    ...labels,
    options: owned.map((item) => ({ value: item.id, label: item.name })),
    selectedId: selected?.id ?? "",
    selectedImg: selected ? (selected.img ?? "icons/svg/item-bag.svg") : null,
    selectedName: selected?.name ?? null,
  };
}

export type DashboardContextOverrides = {
  races?: CompositionItemFixture[];
  soldierTypes?: CompositionItemFixture[];
  actor?: {
    img?: string;
    name?: string;
    system?: DeepPartial<PcSystem>;
  };
  quickUseItems?: QuickUseRow[];
  pinnedSkills?: { name: string }[];
  pinnedEducations?: { name: string }[];
  activeStatuses?: unknown[];
  activeEffects?: unknown[];
  derivationNotices?: string[];
  movementModeOptions?: { value: string; label: string }[];
  // As shieldDashboard shapes it; absent while nothing protects the Actor.
  energyShields?: ShieldDashboard | null;
  // As basicsSenses shapes them; null with no selectable Sense.
  sensoryModes?: BasicsSenses["modes"];
};

export function buildDashboardContext(overrides: DashboardContextOverrides = {}) {
  const quickUseItems = overrides.quickUseItems ?? [];
  const pinnedSkills = overrides.pinnedSkills ?? [];
  const pinnedEducations = overrides.pinnedEducations ?? [];
  const activeStatuses = overrides.activeStatuses ?? [];
  const activeEffects = overrides.activeEffects ?? [];
  return {
    sheetId: "browser-tier-sheet",
    tabs: { primary: { dashboard: { active: true } } },
    actor: {
      img: overrides.actor?.img ?? "icons/svg/mystery-man.svg",
      name: overrides.actor?.name ?? "[Browser] PC",
      system: {
        xp: overrides.actor?.system?.xp ?? { tier: 0, earned: 0 },
        basic: overrides.actor?.system?.basic ?? { height: "", weight: 0, age: 0, gender: "" },
        characteristics: overrides.actor?.system?.characteristics ?? defaultCharacteristics(),
        mythicCharacteristics: overrides.actor?.system?.mythicCharacteristics ?? {},
        initiative: overrides.actor?.system?.initiative ?? { value: 0, contributions: [] },
        perceptiveRange: overrides.actor?.system?.perceptiveRange ?? { value: 0, contributions: [] },
        wounds: overrides.actor?.system?.wounds ?? { value: 0, max: 0, temp: 0, contributions: [] },
        fatigue: overrides.actor?.system?.fatigue ?? { value: 0, max: 0, penalty: 0, contributions: [] },
        luck: overrides.actor?.system?.luck ?? { value: 0, max: 0, contributions: [] },
        // The shown mode is prepared (effectiveMode), the stored mode in
        // valid data; a fixture's mode stands in for it unless it says
        // otherwise.
        movement: (() => {
          const movement = overrides.actor?.system?.movement ?? { mode: "land", base: defaultMovementBase() };
          return { effectiveMode: movement.mode, ...movement };
        })(),
      },
    },
    compositionSelectors: [
      buildCompositionSelector("race", overrides.races),
      buildCompositionSelector("soldierType", overrides.soldierTypes),
    ],
    // Mirrors PcSheet#hasMythicCharacteristics: any axis present, even at 0.
    hasMythicCharacteristics: Object.values(overrides.actor?.system?.mythicCharacteristics ?? {}).some((axis) => axis !== null),
    hasAlternateMovementModes: (overrides.movementModeOptions ?? []).length > 1,
    movementModeOptions: overrides.movementModeOptions ?? [],
    quickUseItems,
    pinnedSkills,
    pinnedEducations,
    hasNoPinnedSkillsOrEducations: pinnedSkills.length === 0 && pinnedEducations.length === 0,
    activeStatuses,
    activeEffects,
    derivationNotices: overrides.derivationNotices ?? [],
    energyShields: overrides.energyShields ?? null,
    basicsSenses: { pills: [], modes: overrides.sensoryModes ?? null },
  };
}
