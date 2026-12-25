import { type AttackIdentity, attackIdentity } from "../attack-identity.js";
import { type AmmunitionSnapshot, ammunitionAbbreviation, definitionKeyer } from "../items/ammunition-snapshot.js";
import {
  type ActionData,
  type ActionRange,
  FIRING_TYPES,
  type FiringTypeId,
  type WeaponRange,
  STRENGTH_ACTION_TYPES,
  type StrengthScale,
  WEAPON_RANGE_INHERITANCE,
  firingParameter,
  scaledStrength,
} from "../items/action.js";
import type { DamageDie, DamageType } from "../items/damage.js";
import type { MagazineData } from "../items/magazine.js";
import type { AttackOverrides, OverrideTakes } from "../items/overrides.js";
import { type EffectDelivery, dealsPayload, effectiveDeliveries } from "../items/action-authoring.js";
import { type AmmunitionStorage, isDiscreteStorage, sequenceTotals } from "../items/storage.js";
import type { WeaponAmmunition } from "../items/weapon-ammunition.js";
import type { PreparedAttack } from "./attacks.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { ActorCollection } from "./collect.js";
import type { FormulaScope } from "./formula.js";
import type { DerivationLabels } from "./labels.js";
import { type Resolved, applyNumericOverride, floorResolved, resolveFormula, resolvedValue, unresolved, withProblem } from "./numeric-override.js";
import { type EffectiveSpecialRule, effectiveSpecialRules } from "./special-rule-evaluation.js";

// ── Static Attack projection ────────────────────────────────────────────
//
// What one prepared Attack would be, statically, right now: its Test
// target, damage, range, firing modes, effective Special Rules, Materials
// and Attack Properties. Derived every preparation, never stored; the
// Combat tab shows it, and Attack execution will start from it.
//
// Layers, in order:
//   1. the Action (and, through Weapon Default range, its Weapon)
//   2. the installed Magazine's Attack Overrides
//   3. the actual next round's Attack Overrides (a Tank's stored
//      definition; a Battery has no round, only its charge)
// Layers 2–3 reach only an attack that fires ammunition: a ranged Attack
// on a Weapon that feeds it. A Butt Strike on a rifle gets neither.
//
// The next round is the head of the actual stored sequence, never the
// authored loading pattern. When an attack needs ammunition and has none
// (no Magazine, empty storage, a flat Battery) it isn't `ready`: its
// baseline stays inspectable but isn't presented as fireable. How many
// rounds an Attack spends is execution's decision.
//
//   4. this one use's own Attack Overrides (the Attack dialog), on any
//      Attack, ammunition or not; never part of the preparation
//
// Every value keeps its Contributions; one that can't be evaluated stays
// unresolved with its problem, never 0. `toHit` overrides are applied
// after the static Test target (attacks.ts), as their own Contributions.
// Everything situational (aim, range bands, recoil, Training penalties,
// targets, rolls, Special Rule effects, consumption) stays out.

export type AmmunitionSupply =
  // The attack doesn't fire ammunition.
  | { status: "none" }
  | { status: "noMagazine" }
  | { status: "empty"; magazineId: string }
  | { status: "round"; magazineId: string; snapshotId: string; name: string; abbreviation: string }
  | { status: "tank"; magazineId: string; name: string; abbreviation: string; value: number }
  | { status: "battery"; magazineId: string; charge: number; capacity: number };

export type ProjectedDamage = {
  dice: { count: Resolved; die: DamageDie };
  base: Resolved;
  pierce: Resolved;
  specialDamage: Resolved;
  types: DamageType[];
};

export type ProjectedRange =
  // Total melee reach: the Actor's Reach and any additional Reach.
  | { type: "reach"; value: Resolved }
  // Optimal Range, not the maximum usable distance.
  | { type: "optimal"; min: Resolved; max: Resolved }
  | { type: "meters"; value: Resolved }
  | { type: "special"; text: string }
  // Weapon Default on a Weapon that defines no such range.
  | { type: "unavailable" }
  | { type: "none" | "personal" | "touch" | "seeText" | "unlimited" };

export type ProjectedFiringMode = {
  id: string;
  type: FiringTypeId;
  labelKey: string;
  // The rate (or a Drawback's preparation time); null when the type has
  // no parameter.
  parameter: Resolved | null;
  charge: Resolved | null;
};

// One distinct loaded ammunition definition, as the attack would be with
// it: its count and every figure it can change, by the same projection as
// the next round.
export type AmmunitionVariant = {
  key: string;
  name: string;
  abbreviation: string;
  count: number;
  next: boolean;
  test: Resolved;
  damage: ProjectedDamage | null;
  range: ProjectedRange;
  specialRules: EffectiveSpecialRule[];
  identity: AttackIdentity;
  deliveries: ProjectedDelivery[];
};

// An Effect a fired round delivers, with where it comes from: the Action,
// the installed Magazine (every round fired from it), or the round's own
// definition (only that round: a Tracer's Traced). Loading delivers
// nothing; execution delivers per fired round at the trigger (19.5).
export type ProjectedDelivery = EffectDelivery & { origin: "action" | "magazine" | "round"; source: string };

export type AttackProjection = {
  feedsAmmunition: boolean;
  supply: AmmunitionSupply;
  ready: boolean;
  test: Resolved;
  damage: ProjectedDamage | null;
  range: ProjectedRange;
  firingModes: ProjectedFiringMode[];
  specialRules: EffectiveSpecialRule[];
  identity: AttackIdentity;
  // The next round's deliveries (the Action's alone when nothing is fired).
  deliveries: ProjectedDelivery[];
  // Every distinct definition loaded in discrete storage, in firing order
  // of first appearance; empty otherwise.
  variants: AmmunitionVariant[];
};

export type ProjectedAttack = PreparedAttack & { projection: AttackProjection };

type WeaponSystem = {
  nickname?: string;
  range?: WeaponRange;
  ammunition?: WeaponAmmunition;
  materials?: string[];
  attackProperties?: string[];
};

type Layer = { source: string; origin: ProjectedDelivery["origin"]; overrides: AttackOverrides };

// What one use changes for itself, named in every Contribution it makes.
export type UseOverrides = { label: string; overrides: AttackOverrides };

type Context = { scope: FormulaScope; labels: DerivationLabels; reach: Resolved };

// ── Pieces ──────────────────────────────────────────────────────────────

// The Strength an Attack's figure takes on top of its formula, explained
// as its own terms: the modifier and Mythic Strength in full, or half of
// the two together. Attacks that take no Strength ignore a stored scale.
function withStrength(current: Resolved, action: ActionData, figure: "base" | "pierce", source: string, context: Context): Resolved {
  const scale: StrengthScale = action.damage?.strength?.[figure] ?? "none";
  if (scale === "none" || current.value === null || !STRENGTH_ACTION_TYPES.has(action.type)) return current;
  const { scope, labels } = context;
  const read = (reference: string) => scope.get(reference) ?? null;
  const modifier = read("str.mod");
  const mythic = read("mythic.str");
  if (modifier === null || mythic === null) {
    return withProblem(current, { source, formula: "@str.mod", error: { kind: "unavailableReference", reference: modifier === null ? "str.mod" : "mythic.str" } });
  }
  const total = scaledStrength(scale, modifier, mythic);
  const terms = scale === "full"
    ? [{ label: labels.term("strengthModifier"), value: modifier }, { label: labels.term("mythicStrength"), value: mythic }]
    : [{ label: labels.term("halfFullStrength"), value: total }];
  return { ...current, value: current.value + total, contributions: [...current.contributions, ...terms.filter((term) => term.value !== 0)] };
}

// Null for an Attack that deals none, whatever figures it still stores:
// no layer (a round's extra dice) gives it any.
function projectDamage(action: ActionData, source: string, layers: readonly Layer[], context: Context): ProjectedDamage | null {
  const damage = action.damage;
  if (!damage || !dealsPayload(action)) return null;
  const { scope, labels } = context;
  // Base, Pierce and Special Damage are optional terms, like the Test
  // bonus: blank (or absent, on an Action stored before the field
  // existed) is no term, 0, not an unresolved formula.
  const numeric = (formula: string | undefined, pick: (o: AttackOverrides) => Parameters<typeof applyNumericOverride>[1], optional = true, figure: "base" | "pierce" | null = null): Resolved => {
    const authored = optional && (formula ?? "").trim() === "" ? resolvedValue(0, source) : resolveFormula(formula ?? "", scope, source);
    const start = figure ? withStrength(authored, action, figure, source, context) : authored;
    return layers.reduce((value, layer) => applyNumericOverride(value, pick(layer.overrides), layer.source, scope, labels), start);
  };
  let die = damage.dice.die;
  let types = [...damage.types];
  for (const { overrides } of layers) {
    if (overrides.dice?.die) die = overrides.dice.die;
    if (overrides.damageTypes?.length) types = [...overrides.damageTypes];
  }
  // A dice count is a nonnegative whole number (action.ts): one that
  // resolves below zero is unresolved, never a roll of negative dice.
  const rounded = floorResolved(numeric(damage.dice.count, (o) => o.dice?.count, false), labels);
  const count = rounded.value !== null && rounded.value < 0 ? withProblem(rounded, { source, formula: damage.dice.count, error: { kind: "negative" } }) : rounded;
  return {
    dice: { count, die },
    base: numeric(damage.base, (o) => o.baseDamage, true, "base"),
    pierce: numeric(damage.pierce, (o) => o.pierce, true, "pierce"),
    specialDamage: numeric(damage.specialDamageBonus, (o) => o.specialDamage),
    types,
  };
}

// The Actor's Reach plus an additional Reach formula.
function totalReach(additional: string | null, source: string, context: Context): Resolved {
  if (context.reach.value === null) return context.reach;
  if (additional === null || additional.trim() === "") return context.reach;
  const extra = resolveFormula(additional, context.scope, context.labels.term("additionalReach", { source }));
  if (extra.value === null) return extra;
  const total = context.reach.value + extra.value;
  if (!Number.isFinite(total)) return unresolved([{ source, formula: additional, error: { kind: "notFinite" } }]);
  return { value: total, contributions: [...context.reach.contributions, ...extra.contributions], problems: [] };
}

function projectRange(action: ActionData, weapon: WeaponSystem | null, weaponName: string, layers: readonly Layer[], context: Context): ProjectedRange {
  const { scope, labels } = context;
  const optimal = (min: string, max: string, source: string): ProjectedRange => ({
    type: "optimal",
    min: layers.reduce((value, layer) => applyNumericOverride(value, layer.overrides.range?.min, layer.source, scope, labels), resolveFormula(min, scope, source)),
    max: layers.reduce((value, layer) => applyNumericOverride(value, layer.overrides.range?.max, layer.source, scope, labels), resolveFormula(max, scope, source)),
  });
  const range: ActionRange = action.range ?? { type: "none" };
  switch (range.type) {
    case "weapon": {
      const inherits = WEAPON_RANGE_INHERITANCE[action.type];
      if (!weapon || !inherits) return { type: "unavailable" };
      if (inherits === "reach") return { type: "reach", value: totalReach(weapon.range?.reach ?? null, weaponName, context) };
      const authored = weapon.range?.optimal;
      return authored ? optimal(authored.min, authored.max, weaponName) : { type: "unavailable" };
    }
    case "melee":
      return { type: "reach", value: totalReach(range.reach, action.name, context) };
    case "optimal":
      return optimal(range.range.min, range.range.max, action.name);
    case "meters":
      return { type: "meters", value: resolveFormula(range.value, scope, action.name) };
    case "special":
      return { type: "special", text: range.value };
    default:
      return { type: range.type };
  }
}

function projectFiringModes(action: ActionData, context: Context): ProjectedFiringMode[] {
  if (action.type !== "rangedAttack") return [];
  return (action.attack?.firingModes ?? []).map((mode) => {
    const parameter = firingParameter(mode.firing);
    const hasParameter = "rate" in mode.firing || "duration" in mode.firing;
    return {
      id: mode.id,
      type: mode.firing.type,
      labelKey: FIRING_TYPES[mode.firing.type],
      parameter: hasParameter ? resolveFormula(parameter, context.scope, action.name) : null,
      charge: mode.charge === null ? null : resolveFormula(mode.charge, context.scope, action.name),
    };
  });
}

function projectTest(attack: PreparedAttack, layers: readonly Layer[], context: Context): Resolved {
  const start: Resolved = attack.test.value === null ? unresolved() : { value: attack.test.value, contributions: attack.test.contributions, problems: [] };
  const withToHit = layers.reduce((value, layer) => applyNumericOverride(value, layer.overrides.toHit, layer.source, context.scope, context.labels), start);
  return floorResolved(withToHit, context.labels);
}

// ── Ammunition ──────────────────────────────────────────────────────────

type Supplied = { supply: AmmunitionSupply; magazine: { name: string; system: MagazineData } | null; round: AmmunitionSnapshot | null };

function supplyOf(weapon: WeaponSystem, collection: ActorCollection): Supplied {
  const ammunition = weapon.ammunition;
  const magazineId = ammunition && ammunition.type !== "none" ? ammunition.magazineId : null;
  const item = magazineId ? collection.itemsById.get(magazineId) : undefined;
  if (!magazineId || !item || item.type !== "magazine") return { supply: { status: "noMagazine" }, magazine: null, round: null };
  const system = item.system as MagazineData;
  const magazine = { name: system.nickname || item.name, system };
  const storage: AmmunitionStorage = system.storage;
  if (isDiscreteStorage(storage)) {
    const head = storage.sequence.find((run) => run.quantity > 0);
    const snapshot = head ? storage.ammunition[head.ammunitionId] : undefined;
    if (!head || !snapshot) return { supply: { status: "empty", magazineId }, magazine, round: null };
    return { supply: { status: "round", magazineId, snapshotId: head.ammunitionId, name: snapshot.name, abbreviation: ammunitionAbbreviation(snapshot) }, magazine, round: snapshot };
  }
  if (storage.type === "tank") {
    if (!storage.ammunition || storage.value <= 0) return { supply: { status: "empty", magazineId }, magazine, round: null };
    return { supply: { status: "tank", magazineId, name: storage.ammunition.name, abbreviation: ammunitionAbbreviation(storage.ammunition), value: storage.value }, magazine, round: storage.ammunition };
  }
  return { supply: { status: "battery", magazineId, charge: storage.value, capacity: system.capacity }, magazine, round: null };
}

function layersFor(magazine: Supplied["magazine"], round: AmmunitionSnapshot | null): Layer[] {
  return [
    ...(magazine ? [{ source: magazine.name, origin: "magazine" as const, overrides: magazine.system.attackOverrides ?? {} }] : []),
    ...(round ? [{ source: round.name, origin: "round" as const, overrides: round.attackOverrides ?? {} }] : []),
  ];
}

function isReady(supply: AmmunitionSupply): boolean {
  switch (supply.status) {
    case "none":
    case "round":
    case "tank":
      return true;
    case "battery":
      return supply.charge > 0;
    default:
      return false;
  }
}

// ── The projection ──────────────────────────────────────────────────────

export function projectAttack(attack: PreparedAttack, action: ActionData, collection: ActorCollection, stage: CharacteristicStage, labels: DerivationLabels, use: UseOverrides | null = null): AttackProjection {
  const item = collection.itemsById.get(attack.itemId)!;
  const weapon = item.type === "weapon" ? (item.system as WeaponSystem) : null;
  const weaponName = weapon ? weapon.nickname || item.name : item.name;
  const feedsAmmunition = !!weapon && action.type === "rangedAttack" && !!weapon.ammunition && weapon.ammunition.type !== "none";
  const reachValue = stage.size.reach.value;
  const context: Context = {
    scope: stage.scope,
    labels,
    reach: reachValue === null
      ? unresolved([{ source: labels.term("actorReach"), formula: "", error: { kind: "unavailableReference", reference: "reach" } }])
      : { value: reachValue, contributions: reachValue === 0 ? [] : [{ label: labels.term("actorReach"), value: reachValue }], problems: [] },
  };

  const supplied: Supplied = feedsAmmunition ? supplyOf(weapon!, collection) : { supply: { status: "none" }, magazine: null, round: null };
  const source = attack.name;
  const weaponIdentity = weapon ? { materials: weapon.materials ?? [], attackProperties: weapon.attackProperties ?? [], feedsAmmunition: !!weapon.ammunition && weapon.ammunition.type !== "none" } : null;
  const project = (round: AmmunitionSnapshot | null) => {
    const layers: Layer[] = [
      ...(feedsAmmunition ? layersFor(supplied.magazine, round) : []),
      ...(use ? [{ source: use.label, origin: "action" as const, overrides: use.overrides }] : []),
    ];
    return {
      test: projectTest(attack, layers, context),
      damage: projectDamage(action, source, layers, context),
      range: projectRange(action, weapon, weaponName, layers, context),
      specialRules: effectiveSpecialRules([{ source, rules: action.specialRules }, ...layers.map((layer) => ({ source: layer.source, rules: layer.overrides.specialRules }))], stage.scope),
      identity: attackIdentity({
        action,
        weapon: weaponIdentity,
        fired: round ? { materials: round.materials ?? [], attackProperties: round.attackProperties ?? [] } : null,
      }),
      deliveries: [
        ...effectiveDeliveries(action).map((delivery): ProjectedDelivery => ({ ...delivery, origin: "action", source })),
        ...layers.flatMap((layer) => (layer.overrides.effects ?? []).map((delivery): ProjectedDelivery => ({ ...delivery, origin: layer.origin, source: layer.source }))),
      ],
    };
  };
  const current = project(supplied.round);

  const variants: AmmunitionVariant[] = [];
  const storage = supplied.magazine?.system.storage;
  if (feedsAmmunition && storage && isDiscreteStorage(storage)) {
    // Grouped by the definition's canonical identity (never its display
    // name or its fingerprint alone), in order of first appearance.
    const keyOf = definitionKeyer();
    const byKey = new Map<string, AmmunitionVariant>();
    for (const run of storage.sequence) {
      const snapshot = storage.ammunition[run.ammunitionId];
      if (!snapshot || run.quantity <= 0) continue;
      const key = keyOf(snapshot);
      if (byKey.has(key)) continue;
      const figures = project(snapshot);
      byKey.set(key, { key, name: snapshot.name, abbreviation: ammunitionAbbreviation(snapshot), count: 0, next: byKey.size === 0, ...figures });
    }
    for (const [id, count] of sequenceTotals(storage.sequence)) {
      const snapshot = storage.ammunition[id];
      if (snapshot) byKey.get(keyOf(snapshot))!.count += count;
    }
    variants.push(...byKey.values());
  }

  return {
    feedsAmmunition,
    supply: supplied.supply,
    ready: isReady(supplied.supply),
    test: current.test,
    damage: current.damage,
    range: current.range,
    firingModes: projectFiringModes(action, context),
    specialRules: current.specialRules,
    identity: current.identity,
    deliveries: current.deliveries,
    variants,
  };
}

// A figure a use's own overrides leave without the value it had (a formula
// that doesn't resolve, dice below zero): on the Attack itself (`round`
// null), or on one loaded definition, which may not be the next round.
export type BrokenOverride = { round: { key: string; name: string } | null };

type Figures = Pick<AttackProjection, "test" | "damage" | "range" | "specialRules">;

function breaks(authored: Figures, used: Figures): boolean {
  const figures = (p: Figures): Resolved[] => [
    p.test,
    ...(p.damage ? [p.damage.dice.count, p.damage.base, p.damage.pierce, p.damage.specialDamage] : []),
    ...(p.range.type === "optimal" ? [p.range.min, p.range.max] : []),
  ];
  const before = figures(authored);
  return figures(used).some((f, i) => f.value === null && before[i]?.value !== null) || used.specialRules.some((r) => r.unresolved && !authored.specialRules.some((a) => a.id === r.id && a.unresolved));
}

// Everything a use's overrides break, by loaded definition when the Attack
// fires them: which of those the use would fire is the plan's to say.
export function brokenBy(authored: AttackProjection, used: AttackProjection): BrokenOverride[] {
  if (used.variants.length === 0) return breaks(authored, used) ? [{ round: null }] : [];
  return used.variants
    .filter((variant) => breaks(authored.variants.find((v) => v.key === variant.key) ?? authored, variant))
    .map(({ key, name }) => ({ round: { key, name } }));
}

// What a use's own overrides can change on this Attack: damage only when
// it deals some, and range only when it has an Optimal Range (a reach, a
// thrown distance or a fixed one takes none).
export function overrideTakes(projection: AttackProjection): OverrideTakes {
  return { damage: projection.damage !== null, range: projection.range.type === "optimal" };
}

// Every prepared Attack with its projection, in the same order.
export function projectAttacks(attacks: readonly PreparedAttack[], collection: ActorCollection, stage: CharacteristicStage, labels: DerivationLabels): ProjectedAttack[] {
  const actions = new Map(collection.actions.map((entry) => [`${entry.itemId}\u0000${entry.actionId}`, entry.action]));
  return attacks.map((attack) => ({ ...attack, projection: projectAttack(attack, actions.get(`${attack.itemId}\u0000${attack.actionId}`)!, collection, stage, labels) }));
}
