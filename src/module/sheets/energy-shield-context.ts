import { type EnergyShieldGrant, type EnergyShieldRole, type EnergyShieldState, ENERGY_SHIELD_STACKINGS, canBePrimary } from "../energy-shield.js";
import type { EligibleShieldSource, EnergyShieldStage, PreparedShieldSource, ShieldStatistic, ShieldStatistics } from "../derivation/energy-shields.js";
import type { ShieldDecision } from "../energy-shield-lifecycle.js";

// What the sheets show of Energy Shields, built from prepared data only
// (actor.derivation, an Item's grant): no Item traversal, no writes.

const L = "DOS100.energyShield.";

export const stackingLabelKey = (stacking: string) => `${L}stacking.${stacking}`;

// ── Dashboard ───────────────────────────────────────────────────────────

export type ShieldDashboard = {
  // The primary's state; null when only Overshields protect (no primary
  // is different from a depleted one, which is 0 here).
  primary: { itemId: string; name: string; integrity: number; maximum: ShieldStatistic; rechargeDelay: ShieldStatistic; remainingDelay: number; rechargeRate: ShieldStatistic } | null;
  // The Overshields' sum, when there are any. Informational: each pool is
  // adjusted on its own.
  overshield: { value: number; max: number } | null;
  // Every participating source, primary first, for the tooltip.
  sources: PreparedShieldSource[];
};

// The Dashboard's Energy Shields table, or null when nothing protects the
// Actor (the table isn't shown, and reserves no space).
export function shieldDashboard(stage: EnergyShieldStage): ShieldDashboard | null {
  if (!stage.present) return null;
  const primary = stage.primary;
  return {
    primary: primary
      ? {
          itemId: primary.itemId,
          name: primary.name,
          integrity: primary.integrity ?? 0,
          maximum: primary.maximum,
          rechargeDelay: primary.rechargeDelay,
          remainingDelay: primary.remainingDelay ?? 0,
          rechargeRate: primary.rechargeRate,
        }
      : null,
    overshield: stage.overshields.length > 0 ? stage.overshield : null,
    sources: [...(primary ? [primary] : []), ...stage.overshields],
  };
}

// ── Item sheet ──────────────────────────────────────────────────────────

export type ShieldGrantRow = EnergyShieldGrant & { stackingLabelKey: string };

export function shieldGrantRow(grant: EnergyShieldGrant | null): ShieldGrantRow | null {
  return grant ? { ...grant, stackingLabelKey: stackingLabelKey(grant.stacking) } : null;
}

// How an owned Item's shield stands on its Actor.
export type ShieldItemStatus = {
  // Unavailable: the Item doesn't effectively contribute (inactive,
  // unequipped, stored, depleted, or under an inactive parent).
  role: EnergyShieldRole | "unavailable";
  roleLabelKey: string;
  integrity: number | null;
  maximum: number | null;
  // Whether it can be made the primary now: an eligible source that can
  // be primary and isn't.
  canSelect: boolean;
};

export function shieldItemStatus(itemId: string, stage: EnergyShieldStage): ShieldItemStatus {
  const sources = [...(stage.primary ? [stage.primary] : []), ...stage.overshields, ...stage.unselected];
  const source = sources.find((candidate) => candidate.itemId === itemId);
  if (!source) return { role: "unavailable", roleLabelKey: `${L}role.unavailable`, integrity: null, maximum: null, canSelect: false };
  return {
    role: source.role,
    roleLabelKey: `${L}role.${source.role}`,
    integrity: source.integrity,
    maximum: source.maximum.value,
    canSelect: source.role !== "primary" && canBePrimary(source.stacking),
  };
}

export const stackingOptions = () => ENERGY_SHIELD_STACKINGS.map((value) => ({ value, labelKey: stackingLabelKey(value) }));

// ── Dialogs ─────────────────────────────────────────────────────────────

// One shield as a comparison or choice row: its figures as the primary.
export type ShieldChoiceRow = {
  itemId: string;
  name: string;
  img: string;
  current: boolean;
  // Integrity it would have as the primary: kept state when it already
  // contributes, otherwise its baseline (the maximum).
  integrity: number;
  maximum: ShieldStatistic;
  rechargeDelay: ShieldStatistic;
  rechargeRate: ShieldStatistic;
};

export type ShieldDecisionContext = {
  kind: ShieldDecision["kind"];
  rows: ShieldChoiceRow[];
  // Whether the user picks among several (radio buttons).
  choosing: boolean;
  // The row selected when the dialog opens.
  initial: string;
};

export function shieldDecisionContext(
  decision: ShieldDecision,
  state: Record<string, EnergyShieldState>,
  statistics: (source: EligibleShieldSource) => ShieldStatistics,
): ShieldDecisionContext {
  const row = (source: EligibleShieldSource, current: boolean): ShieldChoiceRow => {
    const figures = statistics(source);
    return {
      itemId: source.itemId,
      name: source.name,
      img: source.img,
      current,
      integrity: state[source.itemId]?.integrity ?? figures.integrity.value,
      maximum: figures.integrity,
      rechargeDelay: figures.rechargeDelay,
      rechargeRate: figures.rechargeRate,
    };
  };
  const rows = [...(decision.kind === "replace" ? [row(decision.current, true)] : []), ...decision.candidates.map((source) => row(source, false))];
  return { kind: decision.kind, rows, choosing: decision.candidates.length > 1, initial: decision.candidates[0]!.itemId };
}

// One eligible source in the source-management dialog.
export type ShieldSourceRow = {
  itemId: string;
  name: string;
  img: string;
  role: EnergyShieldRole;
  roleLabelKey: string;
  canBePrimary: boolean;
  // Editable state; null for an unselected source, which has none.
  integrity: number | null;
  remainingDelay: number | null;
  maximum: ShieldStatistic;
  rechargeDelay: ShieldStatistic;
  rechargeRate: ShieldStatistic;
};

export function shieldSourceRows(stage: EnergyShieldStage): ShieldSourceRow[] {
  return [...(stage.primary ? [stage.primary] : []), ...stage.overshields, ...stage.unselected].map((source) => ({
    itemId: source.itemId,
    name: source.name,
    img: source.img,
    role: source.role,
    roleLabelKey: `${L}role.${source.role}`,
    canBePrimary: canBePrimary(source.stacking),
    integrity: source.integrity,
    remainingDelay: source.remainingDelay,
    maximum: source.maximum,
    rechargeDelay: source.rechargeDelay,
    rechargeRate: source.rechargeRate,
  }));
}
