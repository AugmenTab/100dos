import type { Contribution } from "../contribution.js";

// ── One Attack Test's target (Phase 19.5) ───────────────────────────────
//
// The named Contributions of one planned Test, computed once from what was
// prepared and what the user chose: the prepared Attack target, firing
// mode, wielding, training, target switches, range bands, the target's
// actual statuses, one Situational Modifier, the row's own Attack
// Modifier, the least favourable round, and a Called Shot. The ordinary
// and the called target are both kept; neither is ever clamped.
//
// What can't be known (movement, cover, visibility, relative motion,
// earlier switches, Aim) stays in the Situational Modifier. An unknown
// distance grants no range bonus and blocks nothing.

export type AttackFamily = "ranged" | "melee" | "thrown";

export type RangeBands =
  // Optimal Range for a ranged or thrown Attack; either bound may be
  // unknown.
  | { type: "optimal"; min: number | null; max: number | null }
  // Total melee reach.
  | { type: "reach"; reach: number | null; weaponReach: number | null }
  | { type: "none" };

// The target's statuses that change an Attack (status.ts ids).
export type TargetState = { pinned: boolean; stunned: boolean; helpless: boolean };

export const NO_TARGET_STATE: TargetState = { pinned: false, stunned: false, helpless: false };

export type RowText = {
  firingMode: string;
  switches: string;
  situational: string;
  attackModifier: string;
  close: string;
  pointBlank: string;
  long: string;
  extreme: string;
  perceptive: string;
  longBarrel: string;
  shortRange: string;
  status: string;
  helpless: string;
  round: string;
  calledShot: string;
  spread?: string;
};

export type RowInput = {
  family: AttackFamily;
  // The prepared Attack target's Contributions (projection), plus
  // wielding and training, already named.
  prepared: readonly Contribution[];
  firingBonus: number;
  situational: number;
  attackModifier: number;
  // Cumulative switches between known targets before this row.
  switches: number;
  distance: number | null;
  bands: RangeBands;
  perceptiveRange: number | null;
  // An unbraced Long Barrel: no Close or Point Blank, −10 within 10 m.
  unbracedLongBarrel: boolean;
  // The Short-Range Penalty Special Rule is in effect.
  shortRangePenalty: boolean;
  state: TargetState;
  // Each fired round's To Hit adjustment (a mixed Burst compares them);
  // empty when nothing is fired.
  rounds: readonly number[];
  called: boolean;
  // The Spread Special Rule; a weapon that can't damage beyond its optimal
  // maximum (a chemical sprayer, by its classification).
  spread?: boolean;
  limitToMax?: boolean;
};

export type DamageBand = "full" | "halfPierce" | "noPierce" | "none";

export type RowMath = {
  contributions: Contribution[];
  ordinary: number;
  // The Called Shot target, or the ordinary one.
  target: number;
  calledPenalty: number;
  // Beyond 3× Perceptive Range, or (melee) a known distance beyond Reach.
  blocked: "perceptive" | "reach" | null;
  damage: DamageBand;
  // Helpless melee: automatic success and the better of two damage rolls.
  automatic: boolean;
  // Spread: damage dice added (Close, Point Blank) or removed (Long,
  // Extreme); and a Point Blank Spread that normally takes the whole
  // attack unless it Pierces Through (shown for adjudication).
  diceDelta?: number;
  pointBlankSpread?: boolean;
};

const sum = (list: readonly Contribution[]) => list.reduce((total, entry) => total + entry.value, 0);

export function rowMath(input: RowInput, text: RowText): RowMath {
  const parts: Contribution[] = [...input.prepared];
  const add = (label: string, value: number) => {
    if (value !== 0) parts.push({ label, value });
  };
  add(text.firingMode, input.firingBonus);
  // Spread: +10, and the range bands add or remove damage dice (19.6).
  if (input.spread) add(text.spread ?? "Spread", 10);
  add(text.switches, -10 * input.switches);

  let blocked: RowMath["blocked"] = null;
  let damage: DamageBand = "full";
  let diceDelta = 0;
  let pointBlankSpread = false;
  const d = input.distance;
  if (d !== null && Number.isFinite(d) && d >= 0) {
    if (input.family !== "melee" && input.bands.type === "optimal") {
      const { min, max } = input.bands;
      if (input.unbracedLongBarrel) add(text.longBarrel, d <= 10 ? -10 : 0);
      else {
        // Close and Point Blank stack when both apply.
        if (min !== null && d < min) {
          add(text.close, 5);
          if (input.spread) diceDelta += 1;
        }
        if (input.family === "ranged" && d <= 3) {
          add(text.pointBlank, 20);
          if (input.spread) {
            diceDelta += 1;
            pointBlankSpread = true;
          }
        }
      }
      if (max !== null && max > 0) {
        if (d > 3 * max || (input.limitToMax && d > max)) damage = "none";
        else if (d > 2 * max) {
          add(text.extreme, -80);
          damage = "noPierce";
          if (input.spread) diceDelta -= 2;
        } else if (d > max) {
          add(text.long, -40);
          damage = "halfPierce";
          if (input.spread) diceDelta -= 1;
        }
      }
    }
    if (input.family === "melee" && input.bands.type === "reach") {
      const { reach, weaponReach } = input.bands;
      if (reach !== null && d > reach) blocked = "reach";
      if (d <= 1) add(text.pointBlank, 10);
      if (input.shortRangePenalty) {
        const half = Math.ceil((weaponReach ?? 0) / 2);
        add(text.shortRange, (d <= half ? -10 : 0) + (d <= 1 ? -10 : 0));
      }
    }
    // Perceptive Range is independent of the weapon's bands.
    const p = input.perceptiveRange;
    if (input.family !== "melee" && p !== null && p > 0) {
      if (d > 3 * p) blocked = "perceptive";
      else if (d > 2 * p) add(text.perceptive, -60);
      else if (d > p) add(text.perceptive, -20);
    }
  }

  const { pinned, stunned, helpless } = input.state;
  const automatic = input.family === "melee" && helpless;
  if (helpless && input.family !== "melee") add(text.helpless, 30);
  else if (pinned || stunned) add(text.status, 10);

  add(text.situational, input.situational);
  add(text.attackModifier, input.attackModifier);
  // A shared Test uses the least favourable round.
  if (input.rounds.length > 0) add(text.round, Math.min(...input.rounds));

  const ordinary = sum(parts);
  const calledPenalty = input.called ? (helpless && input.family !== "melee" ? -5 : -30) : 0;
  const contributions = calledPenalty !== 0 ? [...parts, { label: text.calledShot, value: calledPenalty }] : parts;
  return { contributions, ordinary, target: ordinary + calledPenalty, calledPenalty, blocked, damage, automatic, diceDelta, pointBlankSpread };
}

// Each Test's cumulative switch count: a change between known targets
// adds one, including a return; rows without a token neither count nor
// reset. A, B, A, A → 0, 1, 2, 2.
export function switchCounts(targets: readonly (string | null)[]): number[] {
  let previous: string | null = null;
  let switches = 0;
  return targets.map((target) => {
    if (target !== null) {
      if (previous !== null && target !== previous) switches++;
      previous = target;
    }
    return switches;
  });
}
