import { MAX_ADVANCE, MIN_ADVANCE } from "../advances.js";
import {
  CHARACTERISTIC_IDS,
  type Characteristic,
  type CharacteristicAvailability,
  type CharacteristicId,
  type CharacteristicModifier,
  type CharacteristicSource,
  type CharacteristicsSource,
} from "../characteristic.js";
import type { MythicCharacteristics } from "../mythic-characteristic.js";
import type { ChangeTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import {
  MAX_MYTHIC_ADVANCE,
  MYTHIC_CHARACTERISTIC_IDS,
  type MythicAdvances,
  type MythicCharacteristicId,
  emptyMythicAdvances,
} from "../base-mythic-characteristics.js";
import { type ActorSize, SIZES, type Size } from "../size.js";
import type { ChangeIndex } from "./collect.js";
import { type Statistic, applyChanges, changesFor } from "./changes.js";
import type { Composition } from "./composition.js";
import type { Diagnostics } from "./diagnostics.js";
import type { DerivationLabels } from "./labels.js";

// ── Characteristics, Mythic Characteristics, Size and reach ──────────────
//
// Characteristic value (Mythic pp.7, 50–51):
//   base       the composition's Base Characteristic (Race, else Soldier
//              Type); with none, the Characteristic is unavailable
//   + creation the authored creation allocation
//   + 5 × clamp(0, 5, Σ advances)   from the selected Race and Soldier
//              Type, every active Template, and the Actor's own advances
//   + temp     the authored signed temporary adjustment
//   then Characteristic Changes (add/set), floored at 0, no ceiling.
// Modifier: floor(value / 10), then modifier Changes. Mythic values stay
// separate and are never folded into ordinary modifiers.
// A Characteristic the composition's complete lineup leaves absent has no
// value or modifier; its authored creation, advances and temp stay stored
// and apply again if it returns. An ordinary Change never establishes it.
//
// Formula scopes, by stage snapshot:
//   Mythic Changes see every `@<id>.base`.
//   Characteristic Changes see every `@<id>.base` (base + creation +
//   advances, resolved before any Change) and `@mythic.<id>`.
//   Modifier Changes also see every `@<id>.value`.
//   Size and reach Changes see every value and modifier.

export type PreparedModifier = CharacteristicModifier;
export type PreparedCharacteristics = Record<CharacteristicId, Omit<Characteristic, keyof CharacteristicSource>>;
export type PreparedMythics = MythicCharacteristics;

export type CharacteristicStage = {
  characteristics: PreparedCharacteristics;
  mythic: PreparedMythics;
  size: ActorSize;
  // Every resolved reference, for later stages' formulas.
  scope: Map<string, number | null>;
};

// Baseline reach in metres by Size (Mythic p.8). Unscalable has none: the
// GM supplies it with a `set` Change.
export const REACH_BY_SIZE: Readonly<Record<Size, number | null>> = {
  mini: 0,
  small: 1,
  normal: 1,
  large: 2,
  huge: 3,
  hulking: 3,
  giant: 4,
  immense: 4,
  massive: 5,
  great: 6,
  monumental: 7,
  colossal: 10,
  vast: 25,
  unscalable: null,
};

const LARGEST_SCALED = SIZES.indexOf("vast");

const characteristicTarget = (id: CharacteristicId) => id as ChangeTarget;
const modifierTarget = (id: CharacteristicId) => `${id}Modifier` as ChangeTarget;

function sum(contributions: readonly Contribution[]): number {
  return contributions.reduce((total, entry) => total + entry.value, 0);
}

function advanceContributions(
  id: CharacteristicId,
  composition: Composition,
  personal: number,
  labels: DerivationLabels,
): { count: number; atCap: boolean; contributions: Contribution[]; breakdown: Contribution[] } {
  // `breakdown` counts Advancements, by kind of source; `contributions`
  // is the same in Characteristic points (5 each) for the value's own
  // explanation.
  const breakdown: Contribution[] = [];
  const contributions: Contribution[] = [];
  let total = 0;
  for (const source of composition.advanceSources) {
    const count = source.advances[id] ?? 0;
    if (count === 0) continue;
    total += count;
    breakdown.push({ label: labels.advanceSource(source.kind, source.label), value: count });
    contributions.push({ label: labels.advances(source.label), value: 5 * count });
  }
  if (personal !== 0) {
    total += personal;
    breakdown.push({ label: labels.personalAdvances, value: personal });
    contributions.push({ label: labels.personalAdvances, value: 5 * personal });
  }
  const count = Math.min(MAX_ADVANCE, Math.max(MIN_ADVANCE, total));
  if (count !== total) {
    breakdown.push({ label: labels.advanceCap, value: count - total });
    contributions.push({ label: labels.advanceCap, value: 5 * (count - total) });
  }
  return { count, atCap: total >= MAX_ADVANCE, contributions, breakdown };
}

function prepareSize(composition: Composition, changes: ChangeIndex, scope: Map<string, number | null>, labels: DerivationLabels, diagnostics: Diagnostics): ActorSize {
  const unresolvedReach = (contributions: Contribution[] = []): ActorSize["reach"] => ({ value: null, contributions });
  if (!composition.size) return { value: null, base: null, contributions: [], reach: unresolvedReach() };

  const base = composition.size.value;
  const supplied = { value: base, source: composition.size.source.label };
  const baseIndex = SIZES.indexOf(base);
  let size: Size = base;
  const contributions: Contribution[] = [];
  const sizeChanges = changesFor(changes, ["size"]);
  if (base === "unscalable") {
    // Unscalable is outside the category scale: steps have nothing to move.
    for (const change of sizeChanges) diagnostics.push({ code: "sizeOutOfRange", itemId: change.itemId, changeId: change.id, target: "size" });
  } else {
    const steps = applyChanges({ value: 0, contributions: [] }, sizeChanges, { scope, labels: labels.changes, diagnostics, integer: true, allowSet: false });
    contributions.push(...steps.contributions);
    const target = baseIndex + steps.value;
    const clamped = Math.min(LARGEST_SCALED, Math.max(0, target));
    if (clamped !== target) {
      diagnostics.push({ code: "sizeOutOfRange", target: "size", detail: String(target - baseIndex) });
      contributions.push({ label: labels.changes.minimum, value: clamped - target });
    }
    size = SIZES[clamped]!;
  }

  const baseline = REACH_BY_SIZE[size];
  const reachChanges = changesFor(changes, ["reach"]);
  const reachContributions: Contribution[] = baseline === null ? [] : [{ label: labels.sizeBaseline, value: baseline }];
  const reach = applyChanges({ value: baseline ?? 0, contributions: reachContributions }, reachChanges, { scope, labels: labels.changes, diagnostics, integer: true, minimum: 0 });
  if (baseline === null && !reach.replaced) {
    diagnostics.push({ code: "reachUnresolved", target: "reach" });
    return { value: size, base: supplied, contributions, reach: unresolvedReach() };
  }
  return { value: size, base: supplied, contributions, reach: { value: reach.value, contributions: reach.contributions } };
}

// Which Characteristic a composition makes available.
export function characteristicAvailability(composition: Composition, id: CharacteristicId): CharacteristicAvailability {
  const bases = composition.baseCharacteristics;
  if (!bases) return "incomplete";
  const value = bases.value[id];
  return value === null || value === undefined ? "absent" : "present";
}

// The Characteristics a complete profile intentionally omits: dependent
// values are unavailable without them, which isn't an authoring problem.
export function absentCharacteristics(composition: Composition): CharacteristicId[] {
  return CHARACTERISTIC_IDS.filter((id) => characteristicAvailability(composition, id) === "absent");
}

const mythicTarget = (id: MythicCharacteristicId): ChangeTarget => `mythic${id[0]!.toUpperCase()}${id.slice(1)}` as ChangeTarget;

// Mythic Characteristics (Mythic CU1 p.70 generalized; see
// base-mythic-characteristics.ts):
//   foundation  the composition's value, or absent
//   + 1 × personal advancements (0–2), only while the Characteristic exists
//   then `mythicStr`/`mythicTou`/`mythicAgi` Changes (add/set), floored at 0.
// A present Characteristic reduced to zero stays present. An absent one
// is established only when its Changes alone come to a positive amount;
// personal advancements never establish one, and neither does a Change
// that fails or nets to nothing. Formulas here see every `@<id>.base`
// (bases never depend on Mythic values); `@mythic.*` isn't resolved yet.
function prepareMythics(
  composition: Composition,
  personal: MythicAdvances,
  changes: ChangeIndex,
  scope: Map<string, number | null>,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
): PreparedMythics {
  const prepared = {} as PreparedMythics;
  for (const id of MYTHIC_CHARACTERISTIC_IDS) {
    const sourced = composition.mythic[id];
    const targetChanges = changesFor(changes, [mythicTarget(id)]);
    const options = { scope, labels: labels.changes, diagnostics, integer: true, minimum: 0 };
    if (!sourced) {
      // Probe the Changes alone, with diagnostics held back so a failing
      // formula isn't reported twice.
      const held: Diagnostics = [];
      const established = targetChanges.length > 0 && applyChanges({ value: 0, contributions: [] }, targetChanges, { ...options, diagnostics: held }).value > 0;
      if (!established) {
        diagnostics.push(...held);
        prepared[id] = null;
        continue;
      }
    }
    const count = Math.min(MAX_MYTHIC_ADVANCE, Math.max(0, personal[id] ?? 0));
    const breakdown: Contribution[] = [];
    const contributions: Contribution[] = [];
    if (sourced) contributions.push({ label: labels.base(sourced.source.label), value: sourced.value });
    if (count !== 0) {
      breakdown.push({ label: labels.personalAdvances, value: count });
      contributions.push({ label: labels.personalAdvances, value: count });
    }
    const baseline = (sourced?.value ?? 0) + count;
    const statistic = applyChanges({ value: baseline, contributions }, targetChanges, options);
    prepared[id] = {
      base: sourced?.value ?? null,
      advancement: count,
      advancementContributions: breakdown,
      advancesAtCap: count >= MAX_MYTHIC_ADVANCE,
      value: statistic.value,
      contributions: statistic.contributions,
    };
  }
  return prepared;
}

export function prepareCharacteristics(
  composition: Composition,
  authored: CharacteristicsSource,
  changes: ChangeIndex,
  labels: DerivationLabels,
  diagnostics: Diagnostics,
  mythicAdvances: MythicAdvances = emptyMythicAdvances(),
): CharacteristicStage {
  const scope = new Map<string, number | null>();
  for (const id of MYTHIC_CHARACTERISTIC_IDS) scope.set(`mythic.${id}`, null);

  // Substage 1: every base before any Change, so `@<id>.base` never
  // depends on another Characteristic's Changes.
  const baselines = new Map<CharacteristicId, { statistic: Statistic | null; advancement: number; atCap: boolean; breakdown: Contribution[] }>();
  const bases = composition.baseCharacteristics;
  for (const id of CHARACTERISTIC_IDS) {
    const own = authored[id];
    const advances = advanceContributions(id, composition, own.advances, labels);
    const baseValue = bases?.value[id];
    if (!bases || baseValue === null || baseValue === undefined) {
      scope.set(`${id}.base`, null);
      baselines.set(id, { statistic: null, advancement: advances.count, atCap: advances.atCap, breakdown: advances.breakdown });
      continue;
    }
    const contributions: Contribution[] = [{ label: labels.base(bases.source.label), value: baseValue }];
    if (own.creation !== 0) contributions.push({ label: labels.creation, value: own.creation });
    contributions.push(...advances.contributions);
    const value = sum(contributions);
    scope.set(`${id}.base`, value);
    if (own.temp !== 0) contributions.push({ label: labels.temporary, value: own.temp });
    baselines.set(id, { statistic: { value: sum(contributions), contributions }, advancement: advances.count, atCap: advances.atCap, breakdown: advances.breakdown });
  }

  // Mythic values, resolved before any ordinary Characteristic Change, so
  // they're available to every later formula and stage.
  const mythic = prepareMythics(composition, mythicAdvances, changes, scope, labels, diagnostics);
  for (const id of MYTHIC_CHARACTERISTIC_IDS) scope.set(`mythic.${id}`, mythic[id]?.value ?? null);

  // Substage 2: values. An ordinary Change never establishes a
  // Characteristic the foundation doesn't have.
  const values = new Map<CharacteristicId, Statistic | null>();
  for (const id of CHARACTERISTIC_IDS) {
    const baseline = baselines.get(id)!.statistic;
    values.set(id, baseline ? applyChanges(baseline, changesFor(changes, [characteristicTarget(id)]), { scope, labels: labels.changes, diagnostics, integer: true, minimum: 0 }) : null);
  }
  for (const id of CHARACTERISTIC_IDS) scope.set(`${id}.value`, values.get(id)?.value ?? null);

  // Substage 3: modifiers.
  const characteristics = {} as PreparedCharacteristics;
  for (const id of CHARACTERISTIC_IDS) {
    const value = values.get(id) ?? null;
    const { advancement, atCap, breakdown } = baselines.get(id)!;
    let mod: PreparedModifier = { value: null, contributions: [] };
    if (value) {
      const natural = Math.floor(value.value / 10);
      mod = applyChanges({ value: natural, contributions: [{ label: labels.naturalModifier, value: natural }] }, changesFor(changes, [modifierTarget(id)]), { scope, labels: labels.changes, diagnostics, integer: true });
    }
    characteristics[id] = {
      available: characteristicAvailability(composition, id),
      base: bases?.value[id] ?? null,
      advancement,
      advancementContributions: breakdown,
      advancesAtCap: atCap,
      value: value?.value ?? null,
      contributions: value?.contributions ?? [],
      mod: { value: mod.value, contributions: mod.contributions },
    };
  }
  for (const id of CHARACTERISTIC_IDS) scope.set(`${id}.mod`, characteristics[id].mod.value);

  const size = prepareSize(composition, changes, scope, labels, diagnostics);
  return { characteristics, mythic, size, scope };
}

// The Change targets this stage consumes.
export const CHARACTERISTIC_STAGE_TARGETS: readonly string[] = [
  ...CHARACTERISTIC_IDS.flatMap((id) => [id, `${id}Modifier`]),
  ...MYTHIC_CHARACTERISTIC_IDS.map(mythicTarget),
  "size",
  "reach",
];
