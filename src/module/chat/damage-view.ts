import type { DerivationText } from "../derivation/labels.js";
import type { DamageEvent, DefenderState, EventCost } from "../execution/damage-engine.js";
import { tooltip } from "./action-card-view.js";

// ── How a damage calculation reads (Phases 19.7–19.8) ──────────────────
//
// The words and numbers of one ordered damage calculation, shared by the
// response dialog's Taken cells, the Apply Damage form and its expanded
// rows: every line a value with its name, readable without color. Pure.

const D = "DOS100.damage";

export type PoolBox = { value: number; max: number | null };

// A recipient's shield total and Wounds, as the forms show them.
export function shieldBox(state: DefenderState): PoolBox | null {
  if (state.shields.length === 0) return null;
  return { value: state.shields.reduce((s, p) => s + p.integrity, 0), max: state.shields.reduce((s, p) => s + p.max, 0) };
}

export const woundsBox = (state: DefenderState): PoolBox => ({ value: state.wounds, max: state.woundsMax });

// A round's short name and its full one: the Ammunition's own Abbreviation,
// as fired. Without one, Standard reads STD, the rest by their initials
// (Armor Piercing → AP), at most six letters.
export function roundAbbr(round: { name: string | null; abbreviation?: string; standard: boolean } | null): { abbr: string; title: string } | null {
  if (!round) return null;
  const name = round.name ?? "";
  if (round.abbreviation) return { abbr: round.abbreviation, title: name || round.abbreviation };
  if (round.standard || !name) return { abbr: "STD", title: name || "Standard" };
  const words = name.split(/[\s\-–]+/).filter(Boolean);
  const abbr = words.length > 1 ? words.map((w) => w[0]!.toUpperCase()).join("").slice(0, 6) : name.slice(0, 1).toUpperCase();
  return { abbr, title: name };
}

const n = (text: DerivationText, value: number) => text.number(value);
const arrow = (text: DerivationText, before: number, after: number) => `${n(text, before)} → ${n(text, after)}`;

// Every step of one event's cost, in the order it was worked out.
export function costLines(cost: EventCost, event: DamageEvent | null, text: DerivationText): [string, string][] {
  const l = (key: string, data?: Record<string, string>) => (data ? text.format(`${D}.line.${key}`, data) : text.localize(`${D}.line.${key}`));
  const lines: [string, string][] = [];
  if (event && event.dice.length) lines.push([l("dice"), event.dice.map((d) => n(text, d)).join(" + ")]);
  if (event?.zone) lines.push([l("zone"), text.localize(`DOS100.actionCard.area.zone.${event.zone}`)]);
  lines.push([l("rolled"), n(text, cost.damage)]);
  if (cost.problem === "location") {
    lines.push([l("location"), "—"]);
    return lines;
  }
  if (cost.emp) lines.push([l("emp"), n(text, cost.emp)]);
  if (cost.shieldPierce) lines.push([l("shieldPierce"), cost.multiplier > 1 ? `${n(text, cost.shieldPierce)} ${l("multiplier", { value: n(text, cost.multiplier) })}` : n(text, cost.shieldPierce)]);
  for (const step of cost.shields) lines.push([l("shield", { name: step.name }), arrow(text, step.before, step.after)]);
  if (cost.kinetic === "shielded") lines.push([l("kineticShielded"), "✓"]);
  if (cost.kinetic === "bonus" && event?.kinetic !== null && event?.kinetic !== undefined) lines.push([l("kineticBonus", { die: n(text, event.kinetic) }), "✓"]);
  if (cost.kinetic === "missingDie") lines.push([l("kineticMissing"), "?"]);
  lines.push([l("body"), n(text, cost.bodyDamage)]);
  lines.push([l("bodyPierce"), cost.intercepted && cost.pierce ? arrow(text, cost.pierce, cost.bodyPierce) : n(text, cost.bodyPierce)]);
  if (cost.problem === "unprotected") {
    lines.push([l("unprotected"), "—"]);
  } else {
    const location = cost.location?.label ?? "";
    lines.push(event?.ignoresArmor ? [l("armorIgnored"), "0"] : [l("armor", { location }), n(text, cost.armor)]);
    lines.push(cost.headshot ? [l("headshot"), `0 + ${n(text, cost.mythic)}`] : [l("toughness"), `${n(text, cost.toughness)} + ${n(text, cost.mythic)}`]);
    lines.push([l("dr"), n(text, cost.effectiveDr)]);
  }
  if (cost.tempBefore !== cost.tempAfter) lines.push([l("temp"), arrow(text, cost.tempBefore, cost.tempAfter)]);
  lines.push([l("woundsLost"), n(text, cost.woundsLost)]);
  lines.push([l("wounds"), arrow(text, cost.woundsBefore, cost.woundsAfter)]);
  if (cost.nonlethal) lines.push([l("nonlethal"), "✓"]);
  if (cost.special) {
    const s = cost.special;
    const parts = [n(text, s.severity - s.bonus - s.cauterize), ...(s.bonus ? [n(text, s.bonus)] : []), ...(s.cauterize ? [n(text, s.cauterize)] : [])];
    lines.push([l("special"), parts.length > 1 ? `${parts.join(" + ")} = ${n(text, s.severity)}` : n(text, s.severity)]);
    lines.push([l("trigger"), specialTrigger(cost, event, text)]);
  }
  return lines;
}

export function specialTrigger(cost: EventCost, event: DamageEvent | null, text: DerivationText): string {
  const s = cost.special;
  if (!s) return "";
  return [s.natural ? text.format(`${D}.line.natural`, { max: n(text, event?.faces ?? 10) }) : null, s.zero ? text.localize(`${D}.line.zero`) : null].filter(Boolean).join(" · ");
}

export type TakenCell = {
  shield: number;
  wounds: number;
  special: boolean;
  possible: boolean;
  zero: boolean;
  problem: boolean;
  tip: string;
  label: string;
};

// A row's Taken: shield and Wound losses, a ✦ for Special Damage, "~" when
// hypothetical, and its whole arithmetic in the tooltip.
export function takenCell(taken: { costs: EventCost[]; shieldLost: number; woundsLost: number; special: boolean; problem: boolean; possible: boolean } | null, events: readonly DamageEvent[], note: string | null, header: string, text: DerivationText): TakenCell | null {
  if (!taken) return null;
  const rows: [string, string][] = [];
  if (note) rows.push([note, ""]);
  taken.costs.forEach((cost, i) => {
    if (taken.costs.length > 1) rows.push([`#${cost.key}`, ""]);
    rows.push(...costLines(cost, events[i] ?? null, text));
  });
  const label = text.format("DOS100.response.taken.label", { shield: n(text, taken.shieldLost), wounds: n(text, taken.woundsLost), special: taken.special ? "✦" : "0" });
  return {
    shield: taken.shieldLost,
    wounds: taken.woundsLost,
    special: taken.special,
    possible: taken.possible,
    zero: !taken.shieldLost && !taken.woundsLost,
    problem: taken.problem,
    tip: tooltip([header, ""], rows),
    label: taken.possible ? text.format("DOS100.response.taken.ifHit", { label }) : label,
  };
}
