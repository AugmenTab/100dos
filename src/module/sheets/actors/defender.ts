import type { PcSystem } from "../../actors/pc.js";
import { orderedBodyLocations } from "../../body-location.js";
import type { CharacteristicId } from "../../characteristic.js";
import type { Dos100Actor } from "../../documents/actor.js";
import { evaluateFormula } from "../../derivation/formula.js";
import { CRITICAL_DEFAULTS, EVASION_SKILL, type TestOption } from "../../items/action-authoring.js";
import type { DefenderState, LocationDefense } from "../../execution/damage-engine.js";
import type { ResolutionSnapshot, RecipientRef } from "../../execution/resolution.js";
import { type DefenderView, type LegalMethod, type ResponseMethod, legalMethods } from "../../execution/responses.js";
import { type ActionTest, actionTest } from "../../execution/test-choice.js";
import { type TestNote, conditionalContributions } from "../../test-resolution/conditionals.js";
import { testActorView } from "./test-flow.js";

// ── A defender, read live (Phases 19.7–19.8) ───────────────────────────
//
// What a recipient brings to a response or to damage now: its Energy
// Shield pools (Overshields by name, then the primary), Wounds and their
// maximum, the Damage Resistance of each location on its current anatomy,
// and the Tests its legal responses resolve to. Never written here.

type Token = { uuid: string; name?: string | null; hidden?: boolean; actor?: Actor | null };

// The recorded recipient's token and its Actor as they are now: a
// synthetic Actor through its token, never someone with the same name. One
// recorded without a token (19.9: explicit Self, an assigned Character) is
// its Actor.
export function liveRecipient(ref: RecipientRef): { token: Token | null; actor: Actor } | null {
  if (!ref.tokenUuid) {
    const actor = ref.actorUuid ? (fromUuidSync(ref.actorUuid) as Actor | null) : null;
    return actor ? { token: null, actor } : null;
  }
  const token = fromUuidSync(ref.tokenUuid) as Token | null;
  const actor = token?.actor ?? null;
  if (!token || !actor) return null;
  if (ref.actorUuid !== null && actor.uuid !== ref.actorUuid) return null;
  return { token, actor };
}

export function defenderState(actor: Actor): DefenderState | null {
  const derivation = (actor as Dos100Actor).derivation;
  if (actor.type !== "pc" || !derivation) return null;
  const system = actor.system as PcSystem;
  const shields = derivation.energyShields;
  const pools = [...shields.overshields, ...(shields.primary ? [shields.primary] : [])]
    .filter((s) => s.integrity !== null)
    .map((s) => ({ id: s.itemId, name: s.name, integrity: s.integrity ?? 0, max: s.maximum.value }));
  const anatomy = derivation.composition.anatomy;
  const dr = derivation.damageResistance.locations;
  const locations: LocationDefense[] = anatomy
    ? orderedBodyLocations(anatomy.locations).flatMap((location) => {
        const d = dr[location.key];
        if (!d) return [];
        const part = (key: string) => d.piercing.contributions.find((c) => c.key === key)?.value ?? 0;
        return [{ key: location.key, label: location.label, type: location.type, universal: d.value, piercing: d.piercing.value, slashing: d.slashing.value, bludgeoning: d.bludgeoning.value, toughness: part("toughnessModifier"), mythic: part("mythicToughness"), natural: part("naturalArmor") + part("naturalArmorHalved") }];
      })
    : [];
  const wounds = system.wounds as { value: number; max: number | null; temp?: number | null };
  const hardHead = Array.from(actor.items).some((item) => item.type === "trait" && (item.system as { identifier?: string }).identifier === HARD_HEAD);
  return { shields: pools, wounds: wounds.value, woundsMax: wounds.max ?? null, temp: Math.max(0, wounds.temp ?? 0), locations, hardHead };
}

// The Hard-Head Soldier Type Trait, by the identifier a Trait named
// "Hard-Head" takes (documents/item.ts: camel case of its name).
export const HARD_HEAD = "hardHead";

export function defenderView(ref: RecipientRef, actor: Actor): DefenderView | null {
  const state = defenderState(actor);
  if (!state) return null;
  const anatomy = (actor as Dos100Actor).derivation?.composition.anatomy ?? null;
  return { ref, state, anatomy: anatomy?.locations ?? null, anatomySource: anatomy?.source.itemId ?? null };
}

// ── The defender's legal responses ──────────────────────────────────────

export type MethodChoice = { characteristic: CharacteristicId | null; education: string | null; option: string | null };

// `notes`: every Conditional that applies to the method's Test now.
export type DefenderMethod = ResponseMethod & { notes: TestNote[]; test: ActionTest | null; options: TestOption[]; option: TestOption | null };

const evasionOption = (characteristic: CharacteristicId, bonus: string): TestOption => ({
  id: `evasion-${characteristic}`,
  basis: { type: "skill", name: "Evasion", identifier: EVASION_SKILL, characteristics: [characteristic] },
  bonus,
  critical: { ...CRITICAL_DEFAULTS },
});

// The responses the execution's frozen rules allow (legalMethods), as this
// defender's Tests with their permitted bonuses and critical bands, and
// the chosen Conditionals (`chosen`, by key) on each Test they apply to.
export function defenderMethods(snapshot: ResolutionSnapshot, actor: Actor, choices: ReadonlyMap<string, MethodChoice> = new Map(), chosen: readonly string[] = []): DefenderMethod[] {
  const view = testActorView(actor);
  const derivation = (actor as Dos100Actor).derivation;
  if (!view || !derivation) return [];
  const scope = derivation.characteristics.scope;
  const bonusOf = (formula: string): number | null => {
    if (!formula.trim()) return 0;
    const result = evaluateFormula(formula, scope);
    return result.ok ? result.value : null;
  };
  const resolve = (id: string, kind: ResponseMethod["kind"], responseId: string, resolution: ResponseMethod["resolution"], label: string, options: TestOption[]): DefenderMethod => {
    const choice = choices.get(id);
    const option = options.find((o) => o.id === choice?.option) ?? options[0] ?? null;
    const test = option ? actionTest(view, option, { characteristic: choice?.characteristic ?? null, education: choice?.education ?? null }) : null;
    const bonus = option ? bonusOf(option.bonus) : null;
    const value = test?.base?.value ?? null;
    const contributions = test?.base ? [...test.base.contributions.map((c) => ({ label: c.label, value: c.value }))] : [];
    if (bonus) contributions.push({ label: game.i18n.localize("DOS100.response.bonus"), value: bonus });
    const notes = test?.base?.notes ?? [];
    return {
      id,
      kind,
      responseId,
      resolution,
      label,
      value: value === null || bonus === null ? null : value + bonus,
      contributions,
      conditionals: conditionalContributions(notes, chosen),
      notes,
      characteristicModifier: test?.base?.characteristicModifier ?? null,
      critical: option ? { ...option.critical } : { ...CRITICAL_DEFAULTS },
      test,
      options,
      option,
    };
  };
  const evasion = snapshot.responses.evasion;
  const bonus = evasion.state === "default" || evasion.state === "override" ? evasion.bonus : "";
  return legalMethods(snapshot).map((m) => {
    if (m.kind !== "named") return resolve(m.id, m.kind, m.responseId, "opposed", methodLabel(m), [evasionOption(m.kind === "evade" ? "agi" : "wfm", bonus)]);
    const response = snapshot.responses.named.find((r) => r.id === m.responseId)!;
    return resolve(m.id, "named", m.responseId, response.resolution, response.name, response.options);
  });
}

export const methodLabel = (m: LegalMethod): string => m.name ?? game.i18n.localize(`DOS100.response.${m.kind}`);
