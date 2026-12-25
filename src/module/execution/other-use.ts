import type { Contribution } from "../contribution.js";
import type { CharacteristicStage } from "../derivation/characteristics.js";
import { type FormulaScope, evaluateFormula } from "../derivation/formula.js";
import type { ActionDamage } from "../items/action.js";
import { type AuthoredAction, type FailureHandling, type TestOption, dealsPayload } from "../items/action-authoring.js";
import type { RoundDamage } from "./attack-execution.js";
import type { DamageResult } from "./attack-resolution.js";
import type { PayloadKind, ResolvedPayload, ResolvedRule } from "./resolution.js";
import { overriddenDamage } from "./attack-use-model.js";

// ── Healing and Other uses (Phase 19.5) ─────────────────────────────────
//
// An optional initiating Test (any eligible option, or none), and one
// shared payload rolled once for every recipient. The failure policy's two
// flags apply independently: `consume` spends charges on a failed Test,
// `roll` rolls the payload anyway. Pure.

export type OtherTest = { value: number | null; contributions: Contribution[] };

// The chosen option's target: its base as the 19.2 resolver prepared it
// (the Characteristic, or the Skill with the allowed Characteristic chosen
// and any Education), plus its bonus, the Situational Modifier and the
// Conditionals chosen for this use.
export function otherTest(option: TestOption, base: { value: number | null; contributions: Contribution[] } | null, stage: CharacteristicStage, situational: number, labels: { bonus: string; situational: string }, conditionals: readonly Contribution[] = []): OtherTest {
  if (!base || base.value === null) return { value: null, contributions: [] };
  const contributions = [...base.contributions];
  const bonus = option.bonus.trim();
  if (bonus !== "") {
    const result = evaluateFormula(bonus, stage.scope);
    if (!result.ok) return { value: null, contributions: [] };
    if (result.value !== 0) contributions.push({ label: labels.bonus, value: result.value });
  }
  if (situational !== 0) contributions.push({ label: labels.situational, value: situational });
  contributions.push(...conditionals);
  return { value: contributions.reduce((sum, c) => sum + c.value, 0), contributions };
}

// The authored payload as numbers, or null when it doesn't resolve.
export function payloadDamage(damage: ActionDamage, scope: FormulaScope): RoundDamage | null {
  const read = (formula: string) => {
    if (formula.trim() === "") return 0;
    const result = evaluateFormula(formula, scope);
    return result.ok ? result.value : null;
  };
  const count = read(damage.dice.count);
  const base = read(damage.base);
  const pierce = read(damage.pierce);
  const special = read(damage.specialDamageBonus);
  if (count === null || base === null || pierce === null || count < 0 || !Number.isInteger(count)) return null;
  return { count, die: damage.dice.die, base, pierce, specialDamage: special ?? 0, types: [...damage.types] };
}

// What a use of the Action rolls: its authored payload, and what this use
// entered over it. An Action that deals none rolls neither.
export function usePayload(action: AuthoredAction & { damage?: ActionDamage }, scope: FormulaScope, entered: { formula: string; pierce: string }): { authored: RoundDamage | null; entered: { formula: string; pierce: string } } {
  if (!dealsPayload(action)) return { authored: null, entered: { formula: "", pierce: "" } };
  return { authored: action.damage ? payloadDamage(action.damage, scope) : null, entered };
}

export function payloadFormula(damage: RoundDamage): string {
  const dice = damage.count > 0 ? `${damage.count}${damage.die.toUpperCase()}` : "";
  if (!dice) return String(damage.base);
  return damage.base === 0 ? dice : `${dice} ${damage.base < 0 ? "−" : "+"} ${Math.abs(damage.base)}`;
}

// The payload as the card's snapshot keeps it (19.9): what was rolled, or
// that a failed Test withheld it; null for an Action without one.
export function resolvedPayload(payload: RoundDamage | null, rolled: DamageResult | null, kind: PayloadKind, original: string | null, rules: readonly ResolvedRule[] = []): ResolvedPayload | null {
  if (!payload) return null;
  if (!rolled) return { state: "withheld", kind };
  return { state: "rolled", kind, formula: payloadFormula(payload), original, total: rolled.total, dice: [...rolled.dice], die: payload.die, base: rolled.base, pierce: rolled.pierce, types: [...payload.types], specialDamage: payload.specialDamage, ...(rules.length ? { rules: rules.map((r) => ({ ...r })) } : {}) };
}

export type OtherPlan = {
  payload: RoundDamage | null | "invalid";
  // What happens on each outcome.
  rollOn: { success: boolean; failure: boolean };
  consumeOnFailure: boolean;
};

export function otherPlan(authored: RoundDamage | null, override: { formula: string; pierce: string }, failure: FailureHandling): OtherPlan {
  // A manual zero replaces the dice: "0" is a deliberate zero, not blank.
  const payload = authored === null && override.formula.trim() !== ""
    ? overriddenDamage({ count: 0, die: "d10", base: 0, pierce: 0, specialDamage: 0, types: [] }, override.formula, override.pierce)
    : overriddenDamage(authored, override.formula, override.pierce);
  return { payload, rollOn: { success: true, failure: failure.roll }, consumeOnFailure: failure.consume };
}
