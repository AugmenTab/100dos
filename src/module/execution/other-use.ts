import type { Contribution } from "../contribution.js";
import type { CharacteristicStage } from "../derivation/characteristics.js";
import { type FormulaScope, evaluateFormula } from "../derivation/formula.js";
import type { SkillStage } from "../derivation/skills.js";
import type { ActionDamage } from "../items/action.js";
import type { FailureHandling, TestOption } from "../items/action-authoring.js";
import type { RoundDamage } from "./attack-execution.js";
import { overriddenDamage } from "./attack-use-model.js";

// ── Healing and Other uses (Phase 19.5) ─────────────────────────────────
//
// An optional initiating Test (any eligible option, or none), and one
// shared payload rolled once for every recipient. The failure policy's two
// flags apply independently: `consume` spends charges on a failed Test,
// `roll` rolls the payload anyway. Pure.

export type OtherTest = { value: number | null; contributions: Contribution[] };

// The chosen option's target: the Characteristic or the Actor's own
// Skill, plus its bonus and the dialog's Situational Modifier.
export function otherTest(option: TestOption, stage: CharacteristicStage, tests: SkillStage, situational: number, labels: { bonus: string; situational: string }): OtherTest {
  const base = option.basis.type === "characteristic" ? tests.characteristicTests[option.basis.characteristic] : tests.skills[option.basis.identifier];
  if (!base || base.value === null) return { value: null, contributions: [] };
  const contributions = [...base.contributions];
  const bonus = option.bonus.trim();
  if (bonus !== "") {
    const result = evaluateFormula(bonus, stage.scope);
    if (!result.ok) return { value: null, contributions: [] };
    if (result.value !== 0) contributions.push({ label: labels.bonus, value: result.value });
  }
  if (situational !== 0) contributions.push({ label: labels.situational, value: situational });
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

export function payloadFormula(damage: RoundDamage): string {
  const dice = damage.count > 0 ? `${damage.count}${damage.die.toUpperCase()}` : "";
  if (!dice) return String(damage.base);
  return damage.base === 0 ? dice : `${dice} ${damage.base < 0 ? "−" : "+"} ${Math.abs(damage.base)}`;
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
