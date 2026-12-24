import type { PcSystem } from "../actors/pc.js";
import type { Contribution } from "../contribution.js";
import type { Dos100Actor } from "../documents/actor.js";
import type { DerivationLabels } from "../derivation/labels.js";
import { type ProjectedAttack, type ProjectedDamage, projectAttack } from "../derivation/attack-projection.js";
import { attackTestFor, inboundAttackContributions } from "../derivation/attacks.js";
import { type Resolved, applyNumericOverride } from "../derivation/numeric-override.js";
import type { EffectiveSpecialRule } from "../derivation/special-rule-evaluation.js";
import { orderedBodyLocations } from "../body-location.js";
import { locationState } from "../body-state.js";
import { type ActionData, type ChargeCost, type QuantityActionsPoolUses, isSingleUsePool, resolvedChargeCost } from "../items/action.js";
import { effectiveTests, type TestOption } from "../items/action-authoring.js";
import { definitionKeyer } from "../items/ammunition-snapshot.js";
import type { MagazineData } from "../items/magazine.js";
import { isDiscreteStorage } from "../items/storage.js";
import type { WeaponData } from "../items/weapon.js";
import { weaponTrainingFor } from "../weapon-training.js";
import type { OutcomeOp, OutcomePatch, RoundDamage, RoundOutcome } from "./attack-execution.js";
import { type FormulaScope, evaluateFormula } from "../derivation/formula.js";
import { type AttackOverrides, type DamageOverrides, type NumericOverride, isEmptyOverrides } from "../items/overrides.js";
import { type TestNote, conditionalContributions, testNotes } from "../test-resolution/conditionals.js";
import type { TestBase } from "../test-resolution/selection.js";
import type { DeliverySource } from "./deliveries.js";
import type { AttackFamily, RangeBands, TargetState } from "./attack-math.js";
import type { AttackUseInput, FiringOption, UseRound, UseTarget } from "./attack-use-model.js";
import type { FiringCapacity } from "./firing-plan.js";
import { type MeleeCost, meleeAttacksPerHalf } from "./melee-plan.js";
import type { ChargeSpec, PoolState } from "./spending.js";
import { type Arm, type WieldResult, wield } from "./wielding.js";

// ── Live inputs for using an Action (Phase 19.5) ────────────────────────
//
// Reads what an Action use needs from the Actor's finished derivation,
// its Items and the user's targeted tokens, fresh for every preview and
// again at submission. Nothing here writes.

export const FAMILY: Record<string, AttackFamily> = {
  rangedAttack: "ranged",
  meleeAttack: "melee",
  naturalAttack: "melee",
  thrownAttack: "thrown",
};

export type UseSource = { actor: Dos100Actor; item: Item; actionId: string; action: ActionData };

export function useSource(actor: Actor, itemId: string, actionId: string): UseSource | null {
  const item = actor.items.get(itemId);
  const actions = (item?.system as { actions?: { items: Record<string, ActionData> } } | undefined)?.actions;
  const action = actions?.items[actionId];
  if (!item || !action || !(actor as Dos100Actor).derivation) return null;
  return { actor: actor as Dos100Actor, item, actionId, action };
}

// The Attack as prepared, or, with overrides chosen for one use, projected
// again with them over every other layer. Their To Hit is the Test's own
// adjustment (attackInputs), so it is named once whatever the Attack fires.
export function projectedAttack(source: UseSource, use: UseOverrides | null = null): ProjectedAttack | null {
  const derivation = source.actor.derivation;
  const attack = derivation?.attacks.find((a) => a.itemId === source.item.id && a.actionId === source.actionId) ?? null;
  if (!attack || !derivation || !use) return attack;
  const overrides = { ...use.overrides };
  delete overrides.toHit;
  if (isEmptyOverrides(overrides)) return attack;
  return { ...attack, projection: projectAttack(attack, source.action, derivation.collection, derivation.characteristics, use.labels, { source: use.label, overrides }) };
}

// The Attack Overrides one use chose for itself, never written to the
// Action, and how its breakdowns name them.
export type UseOverrides = { overrides: AttackOverrides; label: string; labels: DerivationLabels };

const value = (resolved: Resolved | null | undefined): number | null => resolved?.value ?? null;

// The Actor's arms on its current anatomy, with their recorded state.
export function actorArms(actor: Dos100Actor): Arm[] {
  const anatomy = actor.derivation?.composition.anatomy;
  if (!anatomy) return [];
  const bodyState = (actor.system as PcSystem).bodyState;
  return orderedBodyLocations(anatomy.locations)
    .filter((location) => location.type === "arm")
    .map((location) => {
      const state = locationState(bodyState, anatomy.source.itemId, location.key);
      return { id: location.key, label: location.label, condition: state.condition, splinted: state.splinted };
    });
}

// The Actor's body location labels, for Called Shots against it.
export function actorLocations(actor: Actor): string[] | null {
  const anatomy = (actor as Dos100Actor).derivation?.composition.anatomy;
  return anatomy ? orderedBodyLocations(anatomy.locations).map((location) => location.label) : null;
}

function statusState(actor: Actor | null): TargetState {
  const has = (id: string) => !!actor?.statuses?.has(id);
  return { pinned: has("pinned"), stunned: has("stunned"), helpless: has("helpless") || has("asleep") || has("unconscious") };
}

type TokenDocument = foundry.documents.TokenDocument;
type Point = { x: number; y: number };
// The few canvas and targeting globals an Action use reads (Foundry 14:
// client/canvas/board.mjs, client/documents/user.mjs).
export const live = globalThis as unknown as {
  canvas?: { grid?: { units?: string; measurePath?: (waypoints: Point[]) => { distance: number } }; scene?: { tokens: Collection<TokenDocument> } | null };
  game: { user?: { targets?: Set<{ document: TokenDocument; actor: Actor | null }> } };
};

// Metres between two tokens on the canvas, when the Scene measures in
// metres; null otherwise (no canvas, another unit).
function measured(from: TokenDocument | null, to: TokenDocument): number | null {
  const grid = live.canvas?.grid;
  const a = (from as unknown as { object?: { center?: Point } } | null)?.object?.center;
  const b = (to as unknown as { object?: { center?: Point } }).object?.center;
  if (!grid?.measurePath || !a || !b) return null;
  const units = (grid.units ?? "").trim().toLowerCase();
  if (!["m", "meter", "meters", "metre", "metres"].includes(units)) return null;
  const distance = grid.measurePath([a, b]).distance;
  return Number.isFinite(distance) ? Math.round(distance * 10) / 10 : null;
}

// The target's own Changes to an Attack against it, each naming the target.
function inboundFor(actor: Dos100Actor | null, name: string, attack: InboundAttack): Contribution[] {
  const derivation = actor?.derivation;
  if (!derivation) return [];
  return inboundAttackContributions(attack, derivation.collection, derivation.characteristics, attack.labels)
    .map((entry) => ({ ...entry, label: attack.labels.term("inbound", { source: entry.label, target: name }) }));
}

type InboundAttack = { type: ActionData["type"]; weapon: boolean; labels: DerivationLabels };

// The user's targeted tokens, in targeting order. With the Attack being
// made, each carries what its own Changes do to it.
export function userTargets(from: TokenDocument | null, attack: InboundAttack | null = null): UseTarget[] {
  const targets = Array.from(live.game.user?.targets ?? []);
  return targets.map(({ document, actor }) => ({
    id: document.id!,
    name: document.name ?? actor?.name ?? "",
    img: (document as unknown as { texture?: { src?: string } }).texture?.src ?? actor?.img ?? null,
    measured: measured(from, document),
    state: statusState(actor),
    locations: actor ? actorLocations(actor) : null,
    anatomy: (actor as Dos100Actor | null)?.derivation?.composition.anatomy?.locations ?? null,
    anatomySource: (actor as Dos100Actor | null)?.derivation?.composition.anatomy?.source.itemId ?? null,
    tokenUuid: (document as unknown as { uuid?: string }).uuid ?? null,
    actorUuid: actor?.uuid ?? null,
    inbound: attack ? inboundFor(actor as Dos100Actor | null, document.name ?? actor?.name ?? "", attack) : [],
  }));
}

export function speakerToken(actor: Actor): TokenDocument | null {
  const active = (actor as unknown as { getActiveTokens?: (linked: boolean, document: boolean) => TokenDocument[] }).getActiveTokens?.(false, true) ?? [];
  return active[0] ?? null;
}

// The pools an Item and its Action draw from, now.
export function poolStates(source: UseSource): { item: PoolState; action: PoolState } {
  const system = source.item.system as { actions: { uses: QuantityActionsPoolUses }; stacking?: { type: string; quantity: number } };
  const shared = system.actions.uses;
  const item: PoolState = isSingleUsePool(shared)
    ? { kind: "quantity", value: system.stacking?.type === "stack" ? system.stacking.quantity : 0 }
    : shared.per === "unlimited" ? { kind: "unlimited" } : { kind: "charges", value: shared.value };
  const own = source.action.uses;
  const action: PoolState = own.per === "unlimited" ? { kind: "unlimited" } : { kind: "charges", value: own.value };
  return { item, action };
}

// What the Action costs each pool, as authored for this Actor: what a plan
// may afford and what the use then spends are read here alone. A cost that
// doesn't resolve is one no pool can meet; an unlimited pool costs nothing.
export function chargeCosts(source: UseSource): { item: ChargeSpec; action: ChargeSpec } {
  const scope = source.actor.derivation?.characteristics.scope;
  const { itemCost, actionCost } = source.action.uses;
  const pools = poolStates(source);
  const spec = (pool: PoolState, cost: ChargeCost): ChargeSpec => ({ amount: pool.kind === "unlimited" ? 0 : (resolvedChargeCost(cost, scope) ?? Infinity), perAttack: cost.perAttack });
  return { item: spec(pools.item, itemCost), action: spec(pools.action, actionCost) };
}

export function capacityPools(source: UseSource): FiringCapacity["pools"] {
  const pools = poolStates(source);
  const costs = chargeCosts(source);
  const entry = (id: "item" | "action") => {
    const pool = pools[id];
    const { amount, perAttack } = costs[id];
    return { id, available: pool.kind === "unlimited" ? null : pool.value, perTest: perAttack ? amount : 0, perExecution: perAttack ? 0 : amount };
  };
  return [entry("item"), entry("action")];
}

function rule(rules: readonly EffectiveSpecialRule[], id: string): EffectiveSpecialRule | undefined {
  return rules.find((r) => r.id === id && !r.unresolved);
}

function roundDamage(damage: ProjectedDamage | null): RoundDamage | null {
  if (!damage) return null;
  const count = value(damage.dice.count);
  const base = value(damage.base);
  const pierce = value(damage.pierce);
  const special = value(damage.specialDamage);
  if (count === null || base === null || pierce === null) return null;
  return { count, die: damage.dice.die, base, pierce, specialDamage: special ?? 0, types: [...damage.types] };
}

function roundFrom(position: number | null, name: string | null, standard: boolean, toHit: number, damage: ProjectedDamage | null, rules: readonly EffectiveSpecialRule[], key: string | null = null): UseRound {
  return {
    key,
    position,
    name,
    standard,
    toHit,
    damage: roundDamage(damage),
    homing: !!rule(rules, "homing"),
    diceMinimum: rule(rules, "diceMinimum")?.value ?? null,
    radii: { blast: rule(rules, "blast")?.value ?? null, kill: rule(rules, "kill")?.value ?? null },
    // What a hit of this round leaves behind (19.3), kept on the card.
    embedding: { needle: rule(rules, "needle") ? (rule(rules, "needle")!.value ?? null) : null, spike: !!rule(rules, "spike"), arrow: !!rule(rules, "arrow"), impaled: false },
    // Every resolved rule as fired, for responses and damage (19.7).
    kinetic: !!rule(rules, "kinetic"),
    rules: rules.filter((r) => !r.unresolved).map((r) => ({ id: r.id, value: r.value ?? null })),
  };
}

// The next `count` rounds in firing order, each as the attack would be
// with it (Magazine and round overrides), and its To Hit change.
function upcomingRounds(source: UseSource, attack: ProjectedAttack, count: number): UseRound[] {
  const weapon = source.item.system as WeaponData;
  const magazineId = weapon.ammunition && weapon.ammunition.type !== "none" ? weapon.ammunition.magazineId : null;
  const magazine = magazineId ? source.actor.items.get(magazineId) : undefined;
  const storage = (magazine?.system as MagazineData | undefined)?.storage;
  const projection = attack.projection;
  const baseline = attack.test.value ?? 0;
  if (!storage || !isDiscreteStorage(storage)) {
    // A Battery or Tank fires its own homogeneous supply.
    const delta = (value(projection.test) ?? baseline) - baseline;
    return Array.from({ length: count }, (_, i) => roundFrom(i + 1, null, true, delta, projection.damage, projection.specialRules));
  }
  const keyOf = definitionKeyer();
  const variants = new Map(projection.variants.map((v) => [v.key, v]));
  // The most common definition is the standard one the header describes.
  const standard = [...projection.variants].sort((a, b) => b.count - a.count)[0]?.key ?? null;
  const rounds: UseRound[] = [];
  for (const run of storage.sequence) {
    const snapshot = storage.ammunition[run.ammunitionId];
    if (!snapshot) continue;
    const variant = variants.get(keyOf(snapshot));
    for (let i = 0; i < run.quantity && rounds.length < count; i++) {
      const delta = (value(variant?.test) ?? baseline) - baseline;
      rounds.push(roundFrom(rounds.length + 1, snapshot.name, variant?.key === standard, delta, variant?.damage ?? projection.damage, variant?.specialRules ?? projection.specialRules, variant?.key ?? null));
    }
    if (rounds.length >= count) break;
  }
  return rounds;
}

// The deliveries a use can trigger: the Action's and the Magazine's once,
// and each fired round's own, tied to that round's position.
export function deliverySources(attack: ProjectedAttack, fired: readonly UseRound[]): DeliverySource[] {
  const shared = attack.projection.deliveries.filter((d) => d.origin !== "round").map((d) => ({ ...d, round: null }));
  const variants = new Map(attack.projection.variants.map((v) => [v.key, v]));
  const own = fired.flatMap((round) =>
    (round.key ? (variants.get(round.key)?.deliveries ?? []) : []).filter((d) => d.origin === "round").map((d) => ({ ...d, round: round.position })),
  );
  return [...shared, ...own];
}

export function roundsAvailable(source: UseSource, attack: ProjectedAttack): number | null {
  const supply = attack.projection.supply;
  switch (supply.status) {
    case "none":
      return null;
    case "round": {
      const magazine = source.actor.items.get(supply.magazineId)?.system as MagazineData | undefined;
      const storage = magazine?.storage;
      return storage && isDiscreteStorage(storage) ? storage.sequence.reduce((sum, run) => sum + run.quantity, 0) : 0;
    }
    case "tank":
      return supply.value;
    case "battery":
      return supply.charge;
    default:
      return 0;
  }
}

function bandsOf(attack: ProjectedAttack): RangeBands {
  const range = attack.projection.range;
  if (range.type === "optimal") return { type: "optimal", min: value(range.min), max: value(range.max) };
  if (range.type === "reach") return { type: "reach", reach: value(range.value), weaponReach: null };
  if (range.type === "meters") return { type: "optimal", min: null, max: value(range.value) };
  return { type: "none" };
}

// A Melee or Natural Attack's cost: fixed Half or Full Actions, or its
// Attack activation cost in Melee Attacks (1 when unset).
function meleeCost(action: ActionData): MeleeCost {
  if (action.activation.type === "half") return { type: "half" };
  if (action.activation.type === "full") return { type: "full" };
  return { type: "attacks", attacks: action.activation.type === "attack" ? Math.max(1, action.activation.cost ?? 1) : 1 };
}

// A weighted Outcome's authored damage overrides as numbers. A formula
// that doesn't resolve changes nothing (the editor already reports it).
export function outcomePatch(overrides: DamageOverrides | null | undefined, scope: FormulaScope): OutcomePatch {
  const patch: OutcomePatch = {};
  if (!overrides) return patch;
  const op = (override: NumericOverride | undefined): OutcomeOp | undefined => {
    if (!override) return undefined;
    const result = evaluateFormula(override.value, scope);
    return result.ok ? { type: override.type, value: result.value } : undefined;
  };
  const count = op(overrides.dice?.count);
  if (count) patch.count = count;
  if (overrides.dice?.die) patch.die = overrides.dice.die;
  const base = op(overrides.baseDamage);
  if (base) patch.base = base;
  const pierce = op(overrides.pierce);
  if (pierce) patch.pierce = pierce;
  const special = op(overrides.specialDamage);
  if (special) patch.specialDamage = special;
  if (overrides.damageTypes?.length) patch.types = [...overrides.damageTypes];
  return patch;
}

export type WieldText =(part: WieldResult["parts"][number]) => string;

export type AttackInputs = {
  input: AttackUseInput;
  option: TestOption;
  wield: WieldResult | null;
  strength: { value: number | null; modifier: number; mythic: number };
  characteristicModifier: number | null;
  // Every Conditional that applies to this Attack Test: its Characteristic's
  // and Skill's, and those of the Attack itself.
  notes: TestNote[];
};

// Everything the model needs for one Attack Action now.
export function attackInputs(
  source: UseSource,
  attack: ProjectedAttack,
  // `base`: the option resolved through the 19.2 resolver for the chosen
  // Characteristic and Education (execution/test-choice.ts).
  choice: { testId: string | null; hands: 1 | 2; braced: boolean; dual: boolean; arms: string[]; maxRounds: number; base?: TestBase | null; use?: UseOverrides | null; conditionals?: readonly string[] },
  labels: DerivationLabels,
  text: { wield: WieldText; training: string; locations: string[] },
  targets: UseTarget[],
): AttackInputs | null {
  const derivation = source.actor.derivation!;
  const tests = effectiveTests(source.action);
  const option = tests.find((t) => t.id === choice.testId) ?? tests[0];
  if (!option) return null;
  const family = FAMILY[source.action.type]!;
  const isWeapon = source.item.type === "weapon";
  const prepared = choice.base ? { value: choice.base.value, contributions: choice.base.contributions, noteTargets: choice.base.noteTargets } : null;
  // A Skill option the resolver couldn't resolve is unresolved, never its
  // unrestricted default.
  const test = option.basis.type === "skill" && choice.base === null
    ? { value: null, contributions: [], noteTargets: [] }
    : attackTestFor(option, source.action, { id: source.item.id!, weapon: isWeapon }, derivation.collection, derivation.characteristics, derivation.tests, labels, null, prepared);
  const notes = test.value === null ? [] : testNotes(derivation.collection.conditionalNotes, test.noteTargets);
  const stage = derivation.characteristics;
  const strength = { value: derivation.tests.characteristicTests.str.value, modifier: stage.characteristics.str.mod.value ?? 0, mythic: stage.mythic.str?.value ?? 0 };
  const rules = attack.projection.specialRules;

  // Wielding: a Weapon held by the Actor's current arms. Natural Attacks
  // need no grip.
  let wielded: WieldResult | null = null;
  const adjustments: Contribution[] = [];
  // The use's own To Hit, over the prepared Test.
  const toHit = choice.use?.overrides.toHit;
  if (toHit && choice.use && test.value !== null) {
    const changed = applyNumericOverride({ value: test.value, contributions: [], problems: [] }, toHit, choice.use.label, stage.scope, choice.use.labels);
    if (changed.value !== null) adjustments.push({ label: choice.use.label, value: Math.floor(changed.value) - test.value });
  }
  if (isWeapon && source.action.type !== "naturalAttack") {
    const weapon = source.item.system as WeaponData;
    const held = source.action.attack?.held ?? "default";
    wielded = wield({
      wielding: weapon.wielding,
      weight: (weapon.weight as unknown as { assembled?: number }).assembled ?? null,
      strengthModifier: strength.modifier,
      mythicStrength: strength.mythic,
      arms: actorArms(source.actor),
      hands: held === "oneHanded" ? 1 : held === "twoHanded" ? 2 : choice.hands,
      requiresTwo: held === "twoHanded",
      dual: choice.dual,
      braced: choice.braced,
      melee: family === "melee",
      chosen: choice.arms,
    });
    for (const part of wielded.parts) adjustments.push({ label: text.wield(part), value: part.value });
    // Missing established weapon training: −20.
    const training = weaponTrainingFor(weapon.classification.type);
    if (training && !(source.actor.system as PcSystem).weaponTrainings?.[training]) adjustments.push({ label: text.training, value: -20 });
  }

  const firing: FiringOption[] = attack.projection.firingModes.map((mode) => ({ id: mode.id, type: mode.type, label: game.i18n.localize(mode.labelKey) + (mode.parameter?.value != null ? ` (${mode.parameter.value})` : ""), parameter: mode.parameter?.value ?? null }));
  const available = roundsAvailable(source, attack);
  const fires = available !== null;
  const rounds = fires ? upcomingRounds(source, attack, Math.min(available, choice.maxRounds)) : [];
  const attackRound = roundFrom(null, null, true, 0, attack.projection.damage, rules);
  const outcomes: RoundOutcome[] = (source.action.outcomes ?? []).map((outcome) => ({ id: outcome.id, label: outcome.label, probability: outcome.probability, patch: outcomePatch(outcome.overrides, stage.scope) }));
  const wfmMod = stage.characteristics.wfm.mod.value ?? 0;
  const melee = family === "melee"
    ? { perHalf: meleeAttacksPerHalf(wfmMod), cost: meleeCost(source.action), slow: !!rule(rules, "slow") }
    : null;
  return {
    option,
    wield: wielded,
    strength,
    // The chosen Characteristic's modifier: a Skill Test's critical floor too.
    characteristicModifier: choice.base ? choice.base.characteristicModifier : option.basis.type === "characteristic" ? (stage.characteristics[option.basis.characteristic].mod.value ?? null) : null,
    notes,
    input: {
      family,
      base: { value: test.value, contributions: test.contributions },
      adjustments,
      conditionals: conditionalContributions(notes, choice.conditionals ?? []),
      firing,
      roundsAvailable: available,
      rounds,
      attackRound,
      outcomes,
      capacity: capacityPools(source),
      bands: bandsOf(attack),
      perceptiveRange: derivation.resources.perceptiveRange.value,
      longBarrel: !!rule(rules, "longBarrel"),
      shortRangePenalty: !!rule(rules, "shortRangePenalty"),
      spread: !!rule(rules, "spread"),
      limitToMax: isWeapon && (source.item.system as WeaponData).classification?.type === "chemicalSprayer",
      melee,
      drawback: { strengthModifier: strength.modifier, mythicStrength: strength.mythic },
      targets,
      genericLocations: text.locations,
    },
  };
}
