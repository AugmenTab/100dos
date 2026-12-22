import type { DamageType } from "../items/damage.js";

// ── One ordered damage calculation (Phases 19.7–19.8) ──────────────────
//
// What a sequence of damage events costs one recipient, from that
// recipient's current defenses: the response dialog's projections and
// Taken cells, the Apply Damage form and its final revalidation all run
// this same function. Numbers in, numbers out: no dice, chat or writes.
// Every call starts from the state it is given and returns a new one, so
// independent scenarios never share a pool.
//
// Per event, in order (Mythic CU1 pp.22–23, 108, 113–114):
//   1. The location: the one recorded or corrected, or for Blast and Kill
//      the least armored operational main location. None is never Torso.
//   2. Energy Shields, per source in their order (Overshields, then the
//      primary). A source at 0 Integrity doesn't intercept. EMP (X) deals
//      50 × X first, then Pierce where a rule lets it reach shields (the
//      highest qualifying multiplier once: ×3 for an explosive), each
//      discarding what the shields can't take. Ordinary damage follows;
//      what the shields can't take reaches the body. A shield that was
//      up when the event arrived stops Pierce reaching the body; Kinetic
//      still deals its full damage to the body, without Pierce. With no
//      shield up, Kinetic adds its conditional die when one was rolled.
//   3. Damage Resistance: the location's track for the damage type
//      (Universal: the weakest), less ordinary TOU Mod for a Headshot on
//      the Head (Mythic TOU stays), less Armor where a bypass says so.
//      Effective DR = max(0, DR − Pierce reaching the body); Wounds lost =
//      max(0, damage reaching the body − effective DR). Temporary Wounds
//      take the loss first. Nonlethal never takes Wounds below 0. Wounds
//      may go negative; nothing here decides death.
//   4. Special Damage: only with Wounds lost, on a natural maximum of the
//      original dice (a critical's maximized dice don't count) or Wounds
//      at or below 0 after. Severity is the damage reaching the body
//      before DR plus any stored bonus (and Cauterize's Pierce reaching
//      the body); it never costs extra Wounds.

export type ShieldPool = { id: string; name: string; integrity: number; max: number };

export type LocationDefense = {
  key: string;
  label: string;
  type: string;
  // Damage Resistance per track (each already includes TOU Mod and Mythic
  // TOU), or null when the location has none (Lost, Destroyed, no TOU).
  universal: number | null;
  piercing: number | null;
  slashing: number | null;
  bludgeoning: number | null;
  toughness: number;
  mythic: number;
  // Natural Armor counted in this location's DR (already halved under
  // Armor), for what a Headshot would halve: shown, not applied.
  natural?: number;
};

export type DefenderState = {
  shields: ShieldPool[];
  wounds: number;
  woundsMax: number | null;
  temp: number;
  // Main locations in anatomy order.
  locations: LocationDefense[];
  // The Hard-Head Trait (keeps half the TOU Mod against Headshot): shown
  // for the GM to adjudicate, not applied.
  hardHead?: boolean;
};

export type EventRules = Readonly<Record<string, number | true>>;

export type DamageEvent = {
  // The event's identity: execution order, Test and hit (and area part).
  key: string;
  test: number;
  hit: number;
  part: number | null;
  damage: number;
  // The original dice as rolled and their faces, for natural maxima.
  dice: readonly number[];
  faces: number;
  pierce: number;
  types: readonly DamageType[];
  rules: EventRules;
  // A stored Special Damage bonus, counted only when Special Damage is.
  bonus: number;
  // Kinetic's die against an unshielded recipient, rolled with the Attack
  // (null when the card has none).
  kinetic: number | null;
  // A location key, "leastArmored" for Blast and Kill, or null (unknown).
  location: string | "leastArmored" | null;
  // An area's zone ("kill" already doubled into `damage`), or null.
  zone: "kill" | "blast" | "area" | null;
  // Skip Armor (a Supercombine or a Needle detonation ignores it).
  ignoresArmor?: boolean;
};

export type ShieldStep = { id: string; name: string; before: number; after: number };

export type SpecialDamage = { severity: number; natural: boolean; zero: boolean; bonus: number; cauterize: number };

export type EventProblem = "location" | "unprotected";

export type EventCost = {
  key: string;
  location: { key: string; label: string; chosen: boolean } | null;
  problem: EventProblem | null;
  intercepted: boolean;
  shields: ShieldStep[];
  shieldBefore: number;
  shieldAfter: number;
  shieldLost: number;
  emp: number;
  shieldPierce: number;
  multiplier: number;
  kinetic: "shielded" | "bonus" | "missingDie" | null;
  damage: number;
  bodyDamage: number;
  pierce: number;
  bodyPierce: number;
  dr: number;
  armor: number;
  toughness: number;
  mythic: number;
  headshot: boolean;
  effectiveDr: number;
  tempBefore: number;
  tempAfter: number;
  woundsBefore: number;
  woundsAfter: number;
  woundsLost: number;
  nonlethal: boolean;
  special: SpecialDamage | null;
};

export type SequenceResult = { start: DefenderState; end: DefenderState; costs: EventCost[] };

// Special Rules that let Pierce damage Energy Shields (CU1 p.108).
export const SHIELD_PIERCE_RULES = ["penetrating", "spread", "cauterize", "kinetic", "blast", "kill", "electrified"] as const;
export const EMP_PER_POINT = 50;
export const EXPLOSIVE_SHIELD_MULTIPLIER = 3;

const has = (rules: EventRules, id: string) => rules[id] !== undefined;

const totalOf = (shields: readonly ShieldPool[]) => shields.reduce((sum, s) => sum + Math.max(0, s.integrity), 0);

export const explosive = (event: Pick<DamageEvent, "rules" | "zone">): boolean => has(event.rules, "blast") || has(event.rules, "kill") || event.zone === "kill" || event.zone === "blast";

// The track a damage type reads: Universal (or none) the weakest; several
// types the weakest of theirs (the attacker's best).
export function trackFor(location: LocationDefense, types: readonly DamageType[]): number | null {
  const own = types.filter((t) => t !== "universal");
  if (types.length === 0 || types.includes("universal") || own.length === 0) return location.universal;
  const values = own.map((t) => location[t as "piercing" | "slashing" | "bludgeoning"]);
  return values.some((v) => v === null) ? null : Math.min(...(values as number[]));
}

// Blast and Kill strike the least armored operational main location for
// the damage type; ties go to the first in anatomy order.
export function leastArmored(state: DefenderState, types: readonly DamageType[]): LocationDefense | null {
  let best: LocationDefense | null = null;
  let bestValue = Infinity;
  for (const location of state.locations) {
    const value = trackFor(location, types);
    if (value === null) continue;
    if (value < bestValue) {
      best = location;
      bestValue = value;
    }
  }
  return best;
}

// Takes `amount` from the pools in order; returns what was left over.
function drain(shields: ShieldPool[], amount: number): number {
  let left = Math.max(0, amount);
  for (const shield of shields) {
    if (left <= 0) break;
    const take = Math.min(Math.max(0, shield.integrity), left);
    shield.integrity -= take;
    left -= take;
  }
  return left;
}

export function cloneState(state: DefenderState): DefenderState {
  return { ...state, shields: state.shields.map((s) => ({ ...s })), locations: state.locations };
}

// What an event costs before anything of it is resolved: nothing.
function unspent(state: DefenderState, event: DamageEvent): EventCost {
  const shieldBefore = totalOf(state.shields);
  return {
    key: event.key,
    location: null,
    problem: null,
    intercepted: false,
    shields: [],
    shieldBefore,
    shieldAfter: shieldBefore,
    shieldLost: 0,
    emp: 0,
    shieldPierce: 0,
    multiplier: 1,
    kinetic: null,
    damage: event.damage,
    bodyDamage: 0,
    pierce: event.pierce,
    bodyPierce: 0,
    dr: 0,
    armor: 0,
    toughness: 0,
    mythic: 0,
    headshot: false,
    effectiveDr: 0,
    tempBefore: state.temp,
    tempAfter: state.temp,
    woundsBefore: state.wounds,
    woundsAfter: state.wounds,
    woundsLost: 0,
    nonlethal: has(event.rules, "nonlethal"),
    special: null,
  };
}

// What `loss` takes: Temporary Wounds first, then Wounds, which Nonlethal
// never takes below 0.
function takeWounds(state: DefenderState, loss: number, nonlethal: boolean): { temp: number; wounds: number; lost: number } {
  const tempTaken = Math.min(Math.max(0, state.temp), loss);
  let woundLoss = loss - tempTaken;
  if (nonlethal) woundLoss = Math.min(woundLoss, Math.max(0, state.wounds));
  return { temp: state.temp - tempTaken, wounds: state.wounds - woundLoss, lost: tempTaken + woundLoss };
}

// Damage applied to Wounds directly (19.9): past every Energy Shield and
// all DR, at no location, so Pierce doesn't matter and nothing is Special
// Damage.
export function applyDirect(state: DefenderState, event: DamageEvent): { state: DefenderState; cost: EventCost } {
  const base = unspent(state, event);
  const { temp, wounds, lost } = takeWounds(state, event.damage, base.nonlethal);
  return {
    state: { ...cloneState(state), temp, wounds },
    cost: { ...base, pierce: 0, bodyDamage: event.damage, tempAfter: temp, woundsAfter: wounds, woundsLost: lost },
  };
}

// One event against the state as it stands. The state is never changed.
export function applyEvent(state: DefenderState, event: DamageEvent): { state: DefenderState; cost: EventCost } {
  const next = cloneState(state);
  const base = unspent(state, event);
  const shieldBefore = base.shieldBefore;

  // 1. Where it lands, before anything is spent: an unresolved location
  // stops the event whole, never half-applied.
  const location = event.location === "leastArmored"
    ? leastArmored(state, event.types)
    : event.location === null ? null : (state.locations.find((l) => l.key === event.location) ?? null);
  if (!location) return { state, cost: { ...base, problem: "location" } };
  const track = trackFor(location, event.types);
  base.location = { key: location.key, label: location.label, chosen: event.location === "leastArmored" };
  if (track === null) return { state, cost: { ...base, problem: "unprotected" } };

  // 2. Energy Shields.
  const intercepted = shieldBefore > 0;
  let body = event.damage;
  let bodyPierce = event.pierce;
  let emp = 0;
  let shieldPierce = 0;
  let multiplier = 1;
  let kinetic: EventCost["kinetic"] = null;
  if (intercepted) {
    const empValue = event.rules["emp"];
    if (typeof empValue === "number" && empValue > 0) {
      emp = EMP_PER_POINT * empValue;
      drain(next.shields, emp);
    }
    if (SHIELD_PIERCE_RULES.some((id) => has(event.rules, id)) || event.zone === "kill" || event.zone === "blast") {
      multiplier = explosive(event) ? EXPLOSIVE_SHIELD_MULTIPLIER : 1;
      shieldPierce = event.pierce * multiplier;
      // What the shields can't take of it is discarded.
      drain(next.shields, shieldPierce);
    }
    const overflow = drain(next.shields, event.damage);
    bodyPierce = 0;
    if (has(event.rules, "kinetic")) {
      kinetic = "shielded";
      body = event.damage;
    } else body = overflow;
  } else if (has(event.rules, "kinetic")) {
    if (event.kinetic === null) kinetic = "missingDie";
    else {
      kinetic = "bonus";
      body = event.damage + event.kinetic;
    }
  }
  const shieldAfter = totalOf(next.shields);
  const shields = state.shields.map((s, i) => ({ id: s.id, name: s.name, before: s.integrity, after: next.shields[i]!.integrity }));

  // 3. Damage Resistance.
  const headshot = has(event.rules, "headshot") && location.type === "head";
  const armor = track - location.toughness - location.mythic;
  const dr = (event.ignoresArmor ? 0 : armor) + (headshot ? 0 : location.toughness) + location.mythic;
  const effectiveDr = Math.max(0, dr - bodyPierce);
  const { temp, wounds, lost: loss } = takeWounds(state, Math.max(0, body - effectiveDr), base.nonlethal);
  next.temp = temp;
  next.wounds = wounds;

  // 4. Special Damage.
  let special: SpecialDamage | null = null;
  if (loss > 0) {
    const natural = event.dice.some((d) => d === event.faces) || (kinetic === "bonus" && event.kinetic === 10);
    const zero = next.wounds <= 0;
    if (natural || zero) {
      const cauterize = has(event.rules, "cauterize") ? bodyPierce : 0;
      special = { severity: body + event.bonus + cauterize, natural, zero, bonus: event.bonus, cauterize };
    }
  }

  return {
    state: next,
    cost: {
      ...base,
      intercepted,
      shields,
      shieldAfter,
      shieldLost: shieldBefore - shieldAfter,
      emp,
      shieldPierce,
      multiplier,
      kinetic,
      bodyDamage: body,
      bodyPierce,
      dr,
      armor: event.ignoresArmor ? 0 : armor,
      toughness: headshot ? 0 : location.toughness,
      mythic: location.mythic,
      headshot,
      effectiveDr,
      tempAfter: next.temp,
      woundsAfter: next.wounds,
      woundsLost: loss,
      special,
    },
  };
}

// Events in the order given, each from the state the previous left. An
// event with a problem changes nothing and is reported.
export function resolveSequence(state: DefenderState, events: readonly DamageEvent[]): SequenceResult {
  let current = state;
  const costs: EventCost[] = [];
  for (const event of events) {
    const { state: after, cost } = applyEvent(current, event);
    current = after;
    costs.push(cost);
  }
  return { start: state, end: current, costs };
}

// Whether two results reviewed and recomputed are the same in everything
// that matters: each event's location, problem, per-source shield costs,
// body figures, Wounds and Special Damage, and the final pools. Equal
// totals alone could hide a different hit or source.
export function sameResult(a: SequenceResult, b: SequenceResult): boolean {
  if (a.costs.length !== b.costs.length) return false;
  const pools = (s: DefenderState) => JSON.stringify([s.shields.map((x) => [x.id, x.integrity]), s.wounds, s.temp]);
  if (pools(a.start) !== pools(b.start) || pools(a.end) !== pools(b.end)) return false;
  return a.costs.every((x, i) => {
    const y = b.costs[i]!;
    return x.key === y.key
      && x.location?.key === y.location?.key
      && x.problem === y.problem
      && JSON.stringify(x.shields) === JSON.stringify(y.shields)
      && x.bodyDamage === y.bodyDamage
      && x.bodyPierce === y.bodyPierce
      && x.effectiveDr === y.effectiveDr
      && x.woundsLost === y.woundsLost
      && x.woundsAfter === y.woundsAfter
      && JSON.stringify(x.special) === JSON.stringify(y.special);
  });
}
