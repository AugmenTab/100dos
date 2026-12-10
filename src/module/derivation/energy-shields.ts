import type { Contribution } from "../contribution.js";
import {
  type EnergyShieldGrant,
  type EnergyShieldRole,
  type EnergyShieldStacking,
  type EnergyShieldsSource,
  canBeOvershield,
  canBePrimary,
} from "../energy-shield.js";
import type { ChangeIndex } from "./collect.js";
import { applyChanges, changesFor } from "./changes.js";
import type { Diagnostics } from "./diagnostics.js";
import type { FormulaScope } from "./formula.js";
import type { DerivationLabels } from "./labels.js";

// ── Energy Shields (Mythic CU1 p.109) ───────────────────────────────────
//
// Sources are the effectively contributing Items with a grant (collection
// gathers them in its one walk). Which of them protect the Actor follows
// from the authored primary selection:
//   primary      the selected source (exclusive or stackable)
//   overshield   every other stackable or Overshield-only source
//   unselected   an exclusive source that isn't the primary: it protects
//                nothing and keeps no state, though its Item's other
//                benefits still apply
// Each participating source has its own Integrity and countdown, read
// from the Actor's state; nothing here writes, refills or resets them.
//
// The three shield Change targets apply to the primary only, once,
// whichever Item carries the Change: `energyShieldIntegrity` (minimum 0),
// `energyShieldDelay` (minimum 0) and `energyShieldRechargeRate`
// (signed). An Overshield uses its grant's figures as authored. With no
// primary those Changes have nothing to apply to, and they never create a
// source. The same pure calculation gives a prospective primary's figures
// for a replacement comparison or a promotion.
//
// Stale state (a primary or source that no longer participates, a
// participant without state) is reported and left out; the lifecycle
// corrects it, never preparation.

export const ENERGY_SHIELD_STAGE_TARGETS: readonly string[] = ["energyShieldIntegrity", "energyShieldDelay", "energyShieldRechargeRate"];

// A shield source collection found: an effectively contributing Item and
// its grant.
export type EligibleShieldSource = {
  itemId: string;
  name: string;
  img: string;
  grant: EnergyShieldGrant;
};

export type ShieldStatistic = { value: number; contributions: Contribution[] };

// A source's resolved figures in a role.
export type ShieldStatistics = {
  integrity: ShieldStatistic;
  rechargeDelay: ShieldStatistic;
  rechargeRate: ShieldStatistic;
};

export type PreparedShieldSource = {
  itemId: string;
  name: string;
  img: string;
  stacking: EnergyShieldStacking;
  role: EnergyShieldRole;
  // Resolved maxima and rates in this role. An unselected source shows
  // what it would be as the primary.
  maximum: ShieldStatistic;
  rechargeDelay: ShieldStatistic;
  rechargeRate: ShieldStatistic;
  // Operational state; null for an unselected source, which keeps none.
  // Integrity may exceed a lowered maximum: preparation never trims it.
  integrity: number | null;
  remainingDelay: number | null;
};

// Every eligible source is in exactly one of `primary`, `overshields` and
// `unselected`; each list is by name then id.
export type EnergyShieldStage = {
  primary: PreparedShieldSource | null;
  overshields: PreparedShieldSource[];
  unselected: PreparedShieldSource[];
  // Informational sums of the Overshields; not a writable pool.
  overshield: { value: number; max: number };
  // Primary plus Overshield Integrity currently available.
  available: number;
  // Whether any source protects the Actor (a depleted one counts).
  present: boolean;
};

export type ShieldContext = {
  changes: ChangeIndex;
  scope: FormulaScope;
  labels: DerivationLabels;
  diagnostics: Diagnostics;
};

const byNameThenId = (a: { name: string; itemId: string }, b: { name: string; itemId: string }) => a.name.localeCompare(b.name) || a.itemId.localeCompare(b.itemId);

// A source's figures as the primary: its grant, then the Actor's shield
// Changes, each statistic with its own Contributions.
export function primaryShieldStatistics(source: EligibleShieldSource, context: ShieldContext): ShieldStatistics {
  const base = context.labels.base(source.name);
  const apply = (value: number, target: "energyShieldIntegrity" | "energyShieldDelay" | "energyShieldRechargeRate", minimum?: number): ShieldStatistic => {
    const { value: resolved, contributions } = applyChanges({ value, contributions: [{ label: base, value }] }, changesFor(context.changes, [target]), {
      scope: context.scope,
      labels: context.labels.changes,
      diagnostics: context.diagnostics,
      integer: true,
      ...(minimum === undefined ? {} : { minimum }),
    });
    return { value: resolved, contributions };
  };
  return {
    integrity: apply(source.grant.integrity, "energyShieldIntegrity", 0),
    rechargeDelay: apply(source.grant.rechargeDelay, "energyShieldDelay", 0),
    rechargeRate: apply(source.grant.rechargeRate, "energyShieldRechargeRate"),
  };
}

// A source's figures as an Overshield: its grant as authored.
export function overshieldStatistics(source: EligibleShieldSource, labels: DerivationLabels): ShieldStatistics {
  const base = labels.base(source.name);
  const stat = (value: number): ShieldStatistic => ({ value, contributions: [{ label: base, value }] });
  return { integrity: stat(source.grant.integrity), rechargeDelay: stat(source.grant.rechargeDelay), rechargeRate: stat(source.grant.rechargeRate) };
}

// The figures a source would have as the primary, without reporting
// anything: for comparisons and promotion, outside a preparation run.
export function prospectivePrimaryStatistics(source: EligibleShieldSource, context: Omit<ShieldContext, "diagnostics">): ShieldStatistics {
  return primaryShieldStatistics(source, { ...context, diagnostics: [] });
}

export function prepareEnergyShields(eligible: readonly EligibleShieldSource[], state: EnergyShieldsSource, context: ShieldContext): EnergyShieldStage {
  const { diagnostics } = context;
  const byId = new Map(eligible.map((source) => [source.itemId, source]));

  let primaryId = state.primarySourceId;
  if (primaryId !== null) {
    const selected = byId.get(primaryId);
    if (!selected) {
      diagnostics.push({ code: "energyShieldStalePrimary", detail: primaryId });
      primaryId = null;
    } else if (!canBePrimary(selected.grant.stacking)) {
      diagnostics.push({ code: "energyShieldInvalidPrimary", itemId: primaryId });
      primaryId = null;
    }
  }

  let primary: PreparedShieldSource | null = null;
  const overshields: PreparedShieldSource[] = [];
  const unselected: PreparedShieldSource[] = [];
  const participating = new Set<string>();
  for (const source of [...eligible].sort((a, b) => a.itemId.localeCompare(b.itemId))) {
    const role: EnergyShieldRole = source.itemId === primaryId ? "primary" : canBeOvershield(source.grant.stacking) ? "overshield" : "unselected";
    const statistics = role === "primary" ? primaryShieldStatistics(source, context) : role === "overshield" ? overshieldStatistics(source, context.labels) : prospectivePrimaryStatistics(source, context);
    const own = role === "unselected" ? null : (state.sources[source.itemId] ?? null);
    if (role !== "unselected" && own === null) {
      // Contributing, but the lifecycle hasn't given it state yet.
      diagnostics.push({ code: "energyShieldStateMissing", itemId: source.itemId });
      continue;
    }
    const prepared: PreparedShieldSource = {
      itemId: source.itemId,
      name: source.name,
      img: source.img,
      stacking: source.grant.stacking,
      role,
      maximum: statistics.integrity,
      rechargeDelay: statistics.rechargeDelay,
      rechargeRate: statistics.rechargeRate,
      integrity: own?.integrity ?? null,
      remainingDelay: own?.remainingDelay ?? null,
    };
    if (role === "unselected") {
      unselected.push(prepared);
      continue;
    }
    participating.add(source.itemId);
    if (role === "primary") primary = prepared;
    else overshields.push(prepared);
  }
  for (const id of Object.keys(state.sources).sort()) {
    if (participating.has(id)) continue;
    diagnostics.push({ code: "energyShieldStaleState", ...(byId.has(id) ? { itemId: id } : { detail: id }) });
  }

  overshields.sort(byNameThenId);
  unselected.sort(byNameThenId);
  const overshield = overshields.reduce((sum, source) => ({ value: sum.value + (source.integrity ?? 0), max: sum.max + source.maximum.value }), { value: 0, max: 0 });
  const primaryNow = primary as PreparedShieldSource | null;
  return {
    primary: primaryNow,
    overshields,
    unselected,
    overshield,
    available: (primaryNow?.integrity ?? 0) + overshield.value,
    present: participating.size > 0,
  };
}
