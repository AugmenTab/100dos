import type { Contribution } from "../contribution.js";
import type { DerivationText } from "../derivation/labels.js";
import type { AttackExecution, ExecutedAttack, ExecutedHit } from "../execution/attack-execution.js";
import type { DamageResult } from "../execution/attack-resolution.js";
import type { Area, Zone } from "../execution/area.js";
import type { FinalArea } from "../execution/area-use.js";
import { DAMAGE_TYPES } from "../items/damage.js";
import { formatRoll } from "../test-resolution/rules.js";
import { signedNumber } from "./test-card-view.js";

// ── What an Action card shows (Phase 19.5) ──────────────────────────────
//
// Built once, in the reader's language, from what the execution actually
// did, and rendered into the message's content (chat/action-card.ts). It
// never looks anything up again, so it reads the same after its source is
// edited or deleted. Attack rows are grouped by target in order of first
// appearance, each keeping its original Test number and child order; the
// resolution order itself is in Attack Details. Every number that has a
// story explains itself on hover, focus or tap. Pure.

const P = "DOS100.actionCard";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function tooltip(header: [string, string], rows: [string, string][]): string {
  const row = (cls: string, [label, value]: [string, string]) =>
    `<div class="dos100-tooltip-${cls}"><span class="dos100-tooltip-${cls}-label">${escapeHtml(label)}</span><span class="dos100-tooltip-${cls}-value">${escapeHtml(value)}</span></div>`;
  return `<div class="dos100-tooltip">${row("header", header)}${rows.map((r) => row("row", r)).join("")}</div>`;
}

export type Inspect = { text: string; tip: string; label: string };

export type CardTarget = { name: string; img: string | null; distance: string | null; manual: boolean };

// `objects`: a stack's own count, said again as it was when the spend was
// written (another client may have changed it since the roll).
export type ResourceLine = { label: string; text: string; tip: string | null; objects?: true };

// `recipient`: the token id it went to ("user", or null when unknown), so
// a public card can leave out a hidden recipient's line.
export type DeliveryLine = { name: string; detail: string; state: "applied" | "pending" | "manual" | "failed" | "notApplied"; stateLabel: string; recipient?: string | null; definition?: string };

// What the caller knows about the use, besides the rolls.
export type ActionCardMeta = {
  source: string;
  actionName: string;
  typeLabel: string;
  // The selected Test's short label ("WFR", a Skill name), or null.
  testLabel: string | null;
  modeLabel: string | null;
  timeLabel: string;
  rangeLabel: string | null;
  standard: { formula: string; pierce: number } | null;
  resources: ResourceLine[];
  deliveries: DeliveryLine[];
  effectNotes: string[];
  footnotes: string[];
  // Extra Attack Details lines (wielding, overrides, thrown breakdown).
  details: string[];
  notes: string[];
  areas?: CardArea[];
};

// ── Areas (19.6) ────────────────────────────────────────────────────────

export type CardArea = {
  title: string;
  lines: string[];
  recipients: { name: string; img: string | null; zone: Zone; text: string }[];
  empty: string | null;
};

const metres = (value: number, text: DerivationText) => text.number(Math.round(value * 10) / 10);

export function areaShapeText(area: Area, text: DerivationText): string {
  const n = (v: number | null) => (v === null ? "—" : `${metres(v, text)} m`);
  switch (area.kind) {
    case "radii":
      return text.format(`${P}.area.shape.radii`, { blast: n(area.blast), kill: n(area.kill) }) + (area.sector !== null ? ` · ${metres(area.sector, text)}°` : "");
    case "circle":
      return text.format(`${P}.area.shape.circle`, { size: metres(area.radius, text) });
    case "cone":
      return text.format(`${P}.area.shape.cone`, { size: metres(area.length, text), angle: metres(area.angle, text) });
    case "ray":
    case "rectangle":
      return text.format(`${P}.area.shape.${area.kind}`, { size: metres(area.length, text), width: metres(area.width, text) });
  }
}

// The card's account of each final area: the original aim, the Scatter
// (face, direction, dice, multipliers, limits), any correction, and who
// the final position catches with what they take from that projectile's
// one roll. Frozen into the message: later Scene edits don't change it.
export function cardAreas(areas: readonly FinalArea[], names: ReadonlyMap<string, { name: string; img: string | null }>, wfm: boolean, text: DerivationText): CardArea[] {
  return areas.map(({ landing: l, recipients }) => {
    const title = !l.area
      ? text.format(`${P}.area.displacement`, { test: text.number(l.test) })
      : text.format(`${P}.area.${l.hit > 1 ? "titleHit" : "title"}`, { test: text.number(l.test), hit: text.number(l.hit), shape: areaShapeText(l.area, text) }) +
        (l.part ? ` · ${text.format(`${P}.area.part`, { part: text.number(l.part) })}` : "");
    const lines: string[] = [];
    if (l.succeeded) lines.push(text.localize(`${P}.area.onTarget`));
    else if (!l.scatter) lines.push(text.localize(`${P}.area.missOnTarget`));
    else {
      const s = l.scatter;
      const extras = [
        ...(s.band !== "normal" ? [text.localize(`${P}.area.multiplier.${s.band}`)] : []),
        ...(wfm ? [text.localize(`${P}.area.multiplier.wfm`)] : []),
      ];
      lines.push(
        text.format(`${P}.area.scatter`, { face: text.number(s.face), direction: text.localize(`${P}.area.direction.${s.relative}`), dice: s.dice.map((d) => text.number(d)).join(" + "), metres: metres(s.metres, text) }) +
          (extras.length ? ` · ${extras.join(" · ")}` : ""),
      );
    }
    if (l.moved) lines.push(text.localize(`${P}.area.moved`));
    // What held the final position to a throw's legal reach.
    if (l.limited) lines.push(text.localize(`${P}.area.limited.${l.limited}`));
    if (!l.succeeded && (l.scatter || l.moved)) lines.push(text.localize(`${P}.area.aim`));
    if (l.area) lines.push(l.damage === null ? text.localize(`${P}.area.noDamage`) : text.format(`${P}.area.damage`, { total: text.number(l.damage) }));
    return {
      title,
      lines,
      recipients: recipients.map((r) => ({
        name: names.get(r.id)?.name ?? r.id,
        img: names.get(r.id)?.img ?? null,
        zone: r.zone,
        text: r.amount === null
          ? text.format(`${P}.area.recipient`, { zone: text.localize(`${P}.area.zone.${r.zone}`), distance: metres(r.distance, text) })
          : text.format(`${P}.area.recipientDamage`, { zone: text.localize(`${P}.area.zone.${r.zone}`), distance: metres(r.distance, text), amount: text.number(r.amount) }),
      })),
      empty: l.area && recipients.length === 0 ? text.localize(`${P}.area.nobody`) : null,
    };
  });
}

// What a card's audience may see (19.6 review). A public card never names
// a hidden token: its areas and Effect lines leave hidden recipients out,
// and what was left out goes to the GMs alone. `secret` is empty for an
// audience that may see everything.
export type AudienceSplit = {
  areas: FinalArea[];
  deliveries: DeliveryLine[];
  // Only what was withheld; null when nothing was.
  withheld: { areas: FinalArea[]; deliveries: DeliveryLine[] } | null;
};

export function audienceSplit(areas: readonly FinalArea[] | null, deliveries: readonly DeliveryLine[], secret: ReadonlySet<string>): AudienceSplit {
  const all = areas ?? [];
  const hidden = (id: string | null | undefined) => !!id && secret.has(id);
  const withheldAreas = all
    .filter((a) => a.recipients.some((r) => hidden(r.id)))
    .map((a) => ({ ...a, recipients: a.recipients.filter((r) => hidden(r.id)) }));
  const withheldLines = deliveries.filter((d) => hidden(d.recipient));
  return {
    areas: all.map((a) => ({ ...a, recipients: a.recipients.filter((r) => !hidden(r.id)) })),
    deliveries: deliveries.filter((d) => !hidden(d.recipient)),
    withheld: withheldAreas.length || withheldLines.length ? { areas: withheldAreas, deliveries: withheldLines } : null,
  };
}

// The tokens (by id) a public card leaves out when it is posted: those
// hidden when the use froze its recipients, and any the use names that is
// hidden now (a retry after a failed post may come after a token was
// hidden). Who was caught never changes; only who may be named does. Only
// a public card withholds anyone.
export function publicHidden(mode: string, frozen: readonly string[], refs: ReadonlyMap<string, { tokenUuid: string }>, hiddenNow: (tokenUuid: string) => boolean): Set<string> {
  if (mode !== "public") return new Set();
  return new Set([...frozen, ...[...refs].filter(([, ref]) => hiddenNow(ref.tokenUuid)).map(([id]) => id)]);
}

// An execution as a public card may show it: a Test whose target is
// hidden keeps its roll, without naming (or measuring to) the target, or
// placing the hit on its anatomy (a called label or a resolved location
// can name it).
export function withoutTargets(execution: AttackExecution, hidden: ReadonlySet<string>): AttackExecution {
  if (hidden.size === 0) return execution;
  return {
    ...execution,
    rows: execution.rows.map((r) => (r.target?.id && hidden.has(r.target.id) ? { ...r, target: null, distance: null, manualDistance: false, calledLocation: null, calledKey: null, hitLocation: null } : r)),
  };
}

// The GMs' companion to a public card: only the withheld recipients, their
// Effects and the Tests aimed at hidden targets, under the same title.
export function withheldCardView(meta: ActionCardMeta, areas: CardArea[], deliveries: DeliveryLine[], text: DerivationText, targets: string[] = []): ActionCardView {
  return {
    kind: "attack",
    ...base({ ...meta, deliveries, resources: [], effectNotes: [], footnotes: [] }, text),
    title: meta.actionName,
    mode: null,
    summary: text.localize(`${P}.withheld`),
    line: [],
    groups: [],
    specialMarker: false,
    notes: targets,
    stop: null,
    test: null,
    payload: null,
    recipients: [],
    manualRecipient: false,
    areas: areas.map((a) => ({ ...a, empty: null })),
    details: [],
  };
}

export type AttackCardChild = { hit: number; round: string; location: string; damage: Inspect | null; resolved: string | null };

export type AttackCardRow = {
  index: number;
  outcome: "success" | "failure";
  hit: boolean;
  tn: Inspect;
  roll: Inspect;
  result: Inspect;
  degrees: Inspect;
  location: Inspect;
  damage: Inspect | null;
  multiple: number | null;
  children: AttackCardChild[];
  // What the hit resolved to (resolvedText), for a Test with one hit.
  resolved: string | null;
  drop: Inspect | null;
};

export type AttackCardGroup = { target: CardTarget | null; tally: string | null; rows: AttackCardRow[] };

export type ActionCardView = {
  kind: "attack" | "other";
  eyebrow: string;
  title: string;
  mode: string | null;
  summary: string | null;
  line: string[];
  groups: AttackCardGroup[];
  specialMarker: boolean;
  notes: string[];
  stop: { title: string; text: string } | null;
  // Healing and Other.
  test: { name: string; tn: Inspect; roll: Inspect; outcome: "success" | "failure"; result: string; degrees: Inspect } | null;
  payload: { title: string; detail: string; total: Inspect | null } | null;
  recipients: { name: string; img: string | null; distance: string | null; state: string | null }[];
  manualRecipient: boolean;
  // Each projectile's final area or displacement (19.6), in firing order.
  areas: CardArea[];
  deliveries: DeliveryLine[];
  resources: ResourceLine[];
  details: string[];
  effectNotes: string[];
  footnotes: string[];
  labels: Record<"index" | "tn" | "roll" | "result" | "degrees" | "location" | "damage" | "hit" | "round" | "details" | "noToken" | "special" | "effects" | "areas", string>;
};

export const contributionRows = (contributions: readonly Contribution[], text: DerivationText): [string, string][] =>
  contributions.map((c, i): [string, string] => [c.label, i === 0 ? text.number(c.value) : signedNumber(c.value, text)]);

function inspect(value: string, tip: string, label: string): Inspect {
  return { text: value, tip, label };
}

function damageInspect(hit: ExecutedHit, row: ExecutedAttack, text: DerivationText): Inspect | null {
  const damage = hit.damage;
  if (!damage) return null;
  const rows: [string, string][] = [
    [text.localize(`${P}.dice`), `[${damage.dice.join(", ")}] + ${text.number(damage.base)}`],
    [text.localize(`${P}.pierce`), text.number(damage.pierce)],
  ];
  if (hit.round.name) rows.unshift([text.localize(`${P}.round`), hit.round.position !== null ? `#${hit.round.position} ${hit.round.name}` : hit.round.name]);
  if (hit.outcome) rows.push([hit.outcome.label, formatRoll(hit.outcome.roll)]);
  if (damage.effective.some((v, i) => v !== damage.dice[i])) rows.push([text.localize(`${P}.effectiveDice`), `[${damage.effective.join(", ")}]`]);
  if (row.result.critical && row.result.hit) rows.push([text.localize(`${P}.criticalMaximum`), ""]);
  if (damage.naturalMaxima > 0) rows.push([text.localize(`${P}.specialDamage`), text.number(damage.naturalMaxima)]);
  if (hit.alternate) rows.push([text.localize(`${P}.alternate`), text.number(hit.alternate.total)]);
  if (damage.none) rows.push([text.localize(`${P}.beyondRange`), ""]);
  if (!row.result.hit) rows.push([text.localize(`${P}.missRetained`), ""]);
  const marker = damage.naturalMaxima > 0 ? "⁎" : "";
  const value = `${text.number(damage.total)}${marker}`;
  return inspect(value, tooltip([text.localize(`${P}.damage`), text.number(damage.total)], rows), text.format(`${P}.damageLabel`, { damage: value }));
}

// What one hit actually did, in words on the card itself: the weighted
// Outcome it became, else the round it fired, else the Action; its damage type and
// its Pierce, as Apply Damage takes them. Null when nothing was rolled.
function resolvedText(hit: ExecutedHit, action: string, text: DerivationText): string | null {
  if (!hit.damage) return null;
  const name = hit.outcome?.label || hit.round.name || action;
  const types = hit.types.map((t) => text.localize(DAMAGE_TYPES[t])).join(" / ");
  return [name, types, text.format(`${P}.pierceNote`, { pierce: text.number(hit.damage.pierce) })].filter(Boolean).join(" · ");
}

function locationOf(row: ExecutedAttack, text: DerivationText): Inspect {
  const r = row.result;
  if (!r.hit) return inspect("—", tooltip([text.localize(`${P}.location`), "—"], [[text.localize(`${P}.noLocation`), ""]]), text.localize(`${P}.noLocation`));
  if (r.location?.kind === "choose") return inspect(text.localize(`${P}.choose`), tooltip([text.localize(`${P}.location`), text.localize(`${P}.choose`)], [[text.localize(`${P}.attackerChooses`), ""]]), text.localize(`${P}.attackerChooses`));
  if (r.location?.kind === "called" && row.calledLocation) return inspect(row.calledLocation, tooltip([text.localize(`${P}.location`), row.calledLocation], [[text.localize(`${P}.calledShot`), row.calledLocation]]), row.calledLocation);
  // An ordinary hit: the reversed digits, read against the target's own
  // anatomy (its location's stable key is kept on the row). Without
  // ranges that resolve, the digits stand and the location is chosen by
  // hand; the digits always stay in the tooltip.
  const digits = r.location?.kind === "reversed" ? r.location.digits : formatRoll(r.roll);
  const reversed = text.format(`${P}.reversed`, { roll: formatRoll(r.roll), digits });
  const found = row.hitLocation?.kind === "resolved" ? row.hitLocation : null;
  const rows: [string, string][] = [[reversed, ""]];
  if (row.hitLocation?.kind === "manual") rows.push([text.localize(`${P}.locationManual.${row.hitLocation.reason}`), ""]);
  const shown = found ? found.label : digits;
  return inspect(shown, tooltip([text.localize(`${P}.location`), shown], rows), found ? `${found.label} (${reversed})` : reversed);
}

function attackRow(row: ExecutedAttack, action: string, text: DerivationText): AttackCardRow {
  const r = row.result;
  const outcomeKey = r.critical ? (r.hit ? "criticalSuccess" : "criticalFailure") : r.fallback ? "fallback" : r.hit ? "hit" : "miss";
  const tnRows = contributionRows(row.contributions, text);
  if (row.ordinary !== row.tn) tnRows.push([text.localize(`${P}.ordinaryTn`), text.number(row.ordinary)]);
  const rollRows: [string, string][] = [[text.localize(`${P}.margin`), signedNumber(r.margin, text)]];
  if (row.homing) rollRows.unshift([text.localize(`${P}.homing`), formatRoll(row.homing.roll)]);
  if (r.automatic) rollRows.push([text.localize(`${P}.automatic`), ""]);
  const resultTip = tooltip([text.localize(`${P}.outcome.${outcomeKey}`), ""], r.fallback ? [[text.format(`${P}.fallbackDetail`, { tn: text.number(row.tn), ordinary: text.number(row.ordinary), degrees: text.number(r.degrees) }), ""]] : []);
  const degrees = text.format(`${P}.${r.hit ? "dos" : "dof"}`, { degrees: text.number(r.degrees) });
  const hits = row.hits;
  const one = hits.length === 1 ? hits[0]! : null;
  const location = locationOf(row, text);
  const children: AttackCardChild[] = hits.length > 1
    ? hits.map((hit, i) => ({
        hit: i + 1,
        round: hit.round.name ?? "—",
        location: location.text,
        damage: damageInspect(hit, row, text),
        resolved: resolvedText(hit, action, text),
      }))
    : [];
  const resolved = one ? resolvedText(one, action, text) : null;
  const drop = row.drop
    ? inspect(
        text.format(`${P}.drop`, { roll: formatRoll(row.drop.roll), target: text.number(row.drop.target), result: text.localize(`${P}.${row.drop.passed ? "dropPassed" : "dropFailed"}`) }),
        tooltip([text.localize(`${P}.dropCheck`), text.number(row.drop.target)], [
          [text.localize(`${P}.dropPenalty`), signedNumber(-row.drop.penalty, text)],
          [text.localize(`${P}.mythicMitigation`), signedNumber(row.drop.mitigation, text)],
          [text.format(`${P}.${row.drop.passed ? "dos" : "dof"}`, { degrees: text.number(row.drop.degrees) }), ""],
        ]),
        text.localize(`${P}.dropCheck`),
      )
    : null;
  return {
    index: row.index + 1,
    outcome: r.hit ? "success" : "failure",
    hit: r.hit,
    tn: inspect(text.number(row.tn), tooltip([text.localize(`${P}.tn`), text.number(row.tn)], tnRows), text.format(`${P}.tnLabel`, { tn: text.number(row.tn) })),
    roll: inspect(`${formatRoll(r.roll)}${row.homing ? "↻" : ""}`, tooltip([text.localize(`${P}.die`), formatRoll(r.roll)], rollRows), text.format(`${P}.rollLabel`, { roll: formatRoll(r.roll) })),
    result: inspect(text.localize(`${P}.short.${outcomeKey}`), resultTip, text.localize(`${P}.outcome.${outcomeKey}`)),
    degrees: inspect(`${text.number(r.degrees)}${r.hit ? "S" : "F"}`, tooltip([degrees, ""], []), degrees),
    location,
    damage: one ? damageInspect(one, row, text) : null,
    multiple: hits.length > 1 ? hits.length : null,
    children,
    resolved,
    drop,
  };
}

// Groups by target in order of first appearance; rows keep their order.
function groupRows(execution: AttackExecution, action: string, text: DerivationText): AttackCardGroup[] {
  const order: (string | null)[] = [];
  const byKey = new Map<string | null, ExecutedAttack[]>();
  for (const row of execution.rows) {
    const key = row.target?.id ?? null;
    if (!byKey.has(key)) {
      byKey.set(key, []);
      order.push(key);
    }
    byKey.get(key)!.push(row);
  }
  const many = execution.rows.length > 1;
  return order.map((key) => {
    const rows = byKey.get(key)!;
    const first = rows[0]!;
    const hits = rows.filter((r) => r.result.hit).length;
    const target: CardTarget | null = first.target && first.target.id !== null
      ? { name: first.target.name, img: first.target.img, distance: first.distance === null ? null : text.format(`${P}.metres`, { value: text.number(first.distance) }), manual: first.manualDistance }
      : first.distance !== null
        ? { name: text.localize(`${P}.noToken`), img: null, distance: text.format(`${P}.metres`, { value: text.number(first.distance) }), manual: true }
        : null;
    return { target, tally: many ? text.format(`${P}.tally`, { hits: text.number(hits), total: text.number(rows.length) }) : null, rows: rows.map((r) => attackRow(r, action, text)) };
  });
}

const LABELS = ["index", "tn", "roll", "result", "degrees", "location", "damage", "hit", "round", "details", "noToken", "special", "effects", "areas"] as const;

function labels(text: DerivationText): ActionCardView["labels"] {
  return Object.fromEntries(LABELS.map((key) => [key, text.localize(`${P}.labels.${key}`)])) as ActionCardView["labels"];
}

// Each delivery a card names, once: two hits with the same Effect say the
// same thing. What each hit delivers is unchanged (deliveries.ts).
export function deliverySummary(lines: readonly DeliveryLine[]): DeliveryLine[] {
  const seen = new Set<string>();
  return lines.filter((line) => {
    const key = JSON.stringify([line.name, line.detail, line.state, line.stateLabel, line.recipient ?? null, line.definition ?? null]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const base = (meta: ActionCardMeta, text: DerivationText) => ({
  eyebrow: [meta.source, meta.typeLabel, meta.testLabel].filter((part): part is string => !!part).join(" · "),
  deliveries: deliverySummary(meta.deliveries),
  resources: meta.resources,
  effectNotes: meta.effectNotes,
  footnotes: meta.footnotes,
  labels: labels(text),
});

export function attackCardView(meta: ActionCardMeta, execution: AttackExecution, planned: number, text: DerivationText): ActionCardView {
  const total = execution.rows.length;
  const hits = execution.rows.filter((r) => r.result.hit).length;
  const childHits = execution.rows.reduce((sum, r) => sum + (r.result.hit ? r.hits.length : 0), 0);
  const shared = execution.rows.some((r) => r.hits.length > 1);
  const summary = shared && total === 1
    ? text.format(`${P}.sharedSummary`, { hits: text.number(childHits) })
    : text.format(`${P}.summary`, { hits: text.number(hits), misses: text.number(total - hits) });
  const notes = [...meta.notes];
  if (execution.rows.some((r) => r.result.fallback)) notes.push(text.localize(`${P}.fallbackNote`));
  if (execution.rows.some((r) => r.result.hit && r.result.critical)) notes.push(text.localize(`${P}.criticalNote`));
  const order = execution.rows.map((r) => `#${r.index + 1} ${r.target?.id ? r.target.name : text.localize(`${P}.noToken`)}`).join(" → ");
  const anyMax = execution.rows.some((r) => r.result.hit && r.hits.some((h) => (h.damage?.naturalMaxima ?? 0) > 0));
  return {
    kind: "attack",
    ...base(meta, text),
    title: total > 1 ? text.format(`${P}.titleMany`, { name: meta.actionName, count: text.number(total) }) : meta.actionName,
    mode: meta.modeLabel,
    summary,
    line: [meta.timeLabel, ...(meta.rangeLabel ? [meta.rangeLabel] : []), ...(meta.standard ? [text.format(`${P}.standard`, { formula: meta.standard.formula, pierce: text.number(meta.standard.pierce) })] : [])],
    groups: groupRows(execution, meta.actionName, text),
    specialMarker: anyMax,
    notes,
    stop: execution.dropped
      ? { title: text.format(`${P}.droppedTitle`, { test: text.number(execution.dropped.afterTest) }), text: text.format(`${P}.droppedText`, { skipped: text.number(execution.skipped), planned: text.number(planned) }) }
      : null,
    test: null,
    payload: null,
    recipients: [],
    manualRecipient: false,
    areas: meta.areas ?? [],
    details: [...meta.details, order, text.localize(`${P}.beforeDefenses`)],
  };
}

export type OtherTestResult = { name: string; roll: number; target: number; outcome: "success" | "failure"; critical: boolean; degrees: number; margin: number; contributions: Contribution[] };

export type OtherPayload =
  | { rolled: true; healing: boolean; formula: string; original: string | null; damage: DamageResult; shared: boolean }
  | { rolled: false; healing: boolean };

export function otherCardView(
  meta: ActionCardMeta,
  input: { test: OtherTestResult | null; payload: OtherPayload | null; recipients: { name: string; img: string | null; distance: number | null; state: string | null }[]; self: boolean; targeted: boolean },
  text: DerivationText,
): ActionCardView {
  const test = input.test;
  const payload = input.payload;
  let payloadView: ActionCardView["payload"] = null;
  if (payload?.rolled) {
    const d = payload.damage;
    const rows: [string, string][] = [[text.localize(`${P}.dice`), `[${d.dice.join(", ")}] + ${text.number(d.base)}`]];
    if (payload.original) rows.unshift([text.localize(`${P}.original`), payload.original]);
    const title = text.localize(`${P}.${payload.healing ? (payload.shared ? "healingShared" : "healing") : "damage"}`);
    const detail = [payload.formula, ...(payload.shared ? [text.localize(`${P}.oneRoll`)] : []), ...(payload.original ? [text.localize(`${P}.manualOverride`)] : []), ...(!payload.healing ? [text.format(`${P}.pierceNote`, { pierce: text.number(d.pierce) })] : [])].join(" · ");
    payloadView = { title, detail, total: inspect(text.number(d.total), tooltip([title, text.number(d.total)], rows), `${title} ${text.number(d.total)}`) };
  } else if (payload) {
    payloadView = { title: text.localize(`${P}.${payload.healing ? "noHealing" : "noDamage"}`), detail: text.localize(`${P}.requiresSuccess`), total: null };
  }
  return {
    kind: "other",
    ...base(meta, text),
    title: meta.actionName,
    mode: null,
    summary: null,
    line: [meta.timeLabel, ...(meta.rangeLabel ? [meta.rangeLabel] : [])],
    groups: [],
    specialMarker: false,
    notes: meta.notes,
    stop: null,
    test: test
      ? {
          name: test.name,
          tn: inspect(text.number(test.target), tooltip([text.localize(`${P}.tn`), text.number(test.target)], contributionRows(test.contributions, text)), text.format(`${P}.tnLabel`, { tn: text.number(test.target) })),
          roll: inspect(formatRoll(test.roll), tooltip([text.localize(`${P}.die`), formatRoll(test.roll)], [[text.localize(`${P}.margin`), signedNumber(test.margin, text)]]), text.format(`${P}.rollLabel`, { roll: formatRoll(test.roll) })),
          outcome: test.outcome,
          result: text.localize(`${P}.outcome.${test.critical ? (test.outcome === "success" ? "criticalSuccess" : "criticalFailure") : test.outcome}`),
          degrees: inspect(text.format(`${P}.${test.outcome === "success" ? "dos" : "dof"}`, { degrees: text.number(test.degrees) }), tooltip([text.localize(`${P}.margin`), signedNumber(test.margin, text)], []), text.localize(`${P}.labels.degrees`)),
        }
      : null,
    payload: payloadView,
    recipients: input.recipients.map((r) => ({ name: r.name, img: r.img, distance: r.distance === null ? null : text.format(`${P}.metres`, { value: text.number(r.distance) }), state: r.state })),
    // A list left empty for this audience isn't a use without a target.
    manualRecipient: !input.self && !input.targeted && input.recipients.length === 0,
    areas: [],
    details: meta.details,
  };
}
