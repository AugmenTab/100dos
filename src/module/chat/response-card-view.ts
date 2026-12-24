import type { DerivationText } from "../derivation/labels.js";
import type { RecipientRef, ResolutionSnapshot } from "../execution/resolution.js";
import type { RespondedRow } from "../execution/responses.js";
import { signedModifier } from "../test-resolution/conditionals.js";
import { tooltip } from "./action-card-view.js";

// ── A response's own message (Phase 19.7) ───────────────────────────────
//
// One message per defender's response, beside its native Rolls: who
// responded, against which Attack, every attempted response in firing
// order with its arithmetic and opposition, and the hits that remain
// (unopposed, failed or resisted). Its flag keeps everything 19.8 needs to
// apply the remaining damage on its own: the source event identities, the
// corrected targets, locations and TNs, the attempts and the payloads.
// Nothing on the Attack's card changes. Pure.

const P = "DOS100.response.card";

export type ResponseSource = {
  messageId: string;
  execution: string;
  actorUuid: string;
  itemUuid: string;
  actionId: string;
  itemName: string;
  actionName: string;
  actionType: string;
  shooter: string | null;
};

export type ResponseCardFlag = {
  version: 1;
  id: string;
  source: ResponseSource;
  defender: RecipientRef;
  mode: string;
  situational: number;
  // Names of the tokens the rows mention (original and corrected targets).
  names: Record<string, string>;
  rows: RespondedRow[];
  // The Attack's frozen facts this response needs to apply its damage on
  // its own (responseSnapshot). Absent on a card from before it was kept.
  snapshot?: ResolutionSnapshot;
};

export function responseSource(messageId: string, snapshot: ResolutionSnapshot): ResponseSource {
  return { messageId, execution: snapshot.execution, ...snapshot.source, shooter: snapshot.shooter?.name ?? null };
}

// What a response card keeps of its Attack's snapshot: the Attack's card
// as the response saw it (the same audience, never more), reduced to the
// Tests it covers and to its defender: no other recipient, no other
// target's location, no area's other recipients or Regions. Its source,
// shooter, rounds, rules and pending deliveries stay, so Apply Damage
// works after the Attack's message is gone, without reading the weapon.
export function responseSnapshot(snapshot: ResolutionSnapshot, defender: RecipientRef, rows: readonly RespondedRow[]): ResolutionSnapshot {
  const covered = new Set(rows.map((r) => r.test));
  const me = defender.tokenUuid;
  return {
    ...snapshot,
    recipients: snapshot.recipients.filter((r) => r.tokenUuid === me),
    tests: snapshot.tests
      .filter((t) => covered.has(t.test))
      .map((t) => (t.target === me ? t : { ...t, target: null, location: t.location?.kind === "reversed" ? t.location : null, calledAt: t.calledAt ? { label: t.calledAt.label, key: null, anatomy: null } : null })),
    areas: snapshot.areas.filter((a) => covered.has(a.test)).map((a) => ({ ...a, recipients: a.recipients.filter((r) => r.target === me), regions: [] })),
  };
}

export type ResponseCardRow = {
  index: number;
  method: string;
  tn: { text: string; tip: string };
  roll: string;
  degrees: string;
  outcome: "success" | "failure";
  result: string;
  adjusted: boolean;
  lines: string[];
  why: string;
  payload: string | null;
};

export type ResponseCardView = {
  eyebrow: string;
  title: string;
  hero: string;
  by: string;
  mode: string | null;
  labels: Record<"index" | "test" | "tn" | "roll" | "degrees" | "result", string>;
  rows: ResponseCardRow[];
  adjustedNote: string | null;
  unopposed: string[];
  unopposedLabel: string;
  missed: string | null;
  remain: string;
  incoming: { label: string; text: string }[];
  incomingLabel: string;
  beforeDefenses: string;
  applyLabel: string;
};

const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : "+0");
const pad = (roll: number) => String(roll).padStart(2, "0");
const dox = (text: DerivationText, success: boolean, degrees: number) => text.format(`DOS100.actionCard.${success ? "dos" : "dof"}`, { degrees: String(degrees) });

function whyText(row: RespondedRow, attackModifier: number | null, text: DerivationText): string {
  const a = row.attempt!;
  const o = a.opposition;
  if (a.resolution === "resistance") return text.localize(`${P}.why.${o.won ? "resisted" : "notResisted"}`);
  switch (o.reason) {
    case "degrees":
      return text.localize(`${P}.why.${o.won ? "degreesWon" : "degreesLost"}`);
    case "modifier":
      return text.format(`${P}.why.${o.won ? "modifierWon" : "modifierLost"}`, { attack: String(attackModifier ?? "—"), defense: String(a.characteristicModifier ?? "—") });
    case "rolloff":
      return text.format(`${P}.why.${o.won ? "rolloffWon" : "rolloffLost"}`, { rolls: o.rolloff.map((r) => `${r.defense}–${r.attack}`).join(", ") });
    default:
      return text.localize(`${P}.why.${o.reason}`);
  }
}

export function responseCardView(flag: ResponseCardFlag, attackModifier: number | null, modeLabel: string | null, text: DerivationText): ResponseCardView {
  const nameOf = (uuid: string | null) => (uuid ? (flag.names[uuid] ?? "—") : text.localize("DOS100.actionCard.noToken"));
  const attempted = flag.rows.filter((r) => r.attempt);
  const kinds = [...new Set(attempted.map((r) => r.attempt!.kind))];
  const labels = [...new Set(attempted.map((r) => r.attempt!.label))];
  const characteristics = [...new Set(attempted.filter((r) => r.attempt!.kind !== "named").map((r) => (r.attempt!.kind === "evade" ? "AGI" : "WFM")))];
  const evasionOnly = kinds.every((k) => k !== "named");
  const hero = evasionOnly && characteristics.length
    ? text.format(`${P}.${characteristics.length > 1 ? "heroMixed" : "heroEvade"}`, { characteristic: characteristics[0]!, characteristics: characteristics.join(" / ") })
    : labels.join(" / ");
  const single = labels.length === 1 ? labels[0]! : kinds.length === 2 && evasionOnly ? text.localize(`${P}.titleMixed`) : labels.join(" & ");
  const title = attempted.length > 1 ? text.format(`${P}.titleMany`, { method: single, count: String(attempted.length) }) : single;
  const rows = attempted.map((row): ResponseCardRow => {
    const a = row.attempt!;
    const f = row.facts;
    const conditionals = a.conditionals ?? [];
    const applied = conditionals.map((c) => ` · ${c.label} ${signedModifier(c.value)}`).join("");
    const arithmetic = `${a.base} ${signed(a.situational)} ${signed(a.modifier)} ${signed(a.penalty)}${applied} = ${a.tn}`;
    const lines = [
      `${text.localize(`${P}.arithmetic`)} · ${arithmetic}`,
      text.format(`${P}.attack`, { roll: pad(f.test.roll), tn: String(f.corrected.tn), dox: dox(text, f.corrected.hit, f.corrected.degrees) }),
      text.format(`${P}.response`, { method: a.label, roll: pad(a.roll), tn: String(a.tn), dox: dox(text, a.success, a.degrees) }),
      ...(f.redirected ? [text.format(`${P}.targetChange`, { from: nameOf(f.original.target), to: nameOf(f.corrected.target) })] : []),
      ...(f.adjusted ? [text.format(`${P}.tnChange`, { from: String(f.original.tn), to: String(f.corrected.tn) })] : []),
      ...(f.location.source === "chosen" && f.location.label ? [text.format(`${P}.locationChange`, { location: f.location.label })] : []),
    ];
    const testKey = a.critical ? (a.success ? "criticalSuccess" : "criticalFailure") : a.success ? "success" : "failure";
    return {
      index: f.test.test,
      method: a.label,
      tn: { text: String(a.tn), tip: tooltip([a.label, String(a.tn)], [[text.localize("DOS100.response.tn"), String(a.base)], [text.localize("DOS100.response.situational"), signed(a.situational)], ...conditionals.map((c): [string, string] => [c.label, signedModifier(c.value)]), [text.localize("DOS100.response.responseModifier"), signed(a.modifier)], [text.localize("DOS100.response.penalty"), signed(a.penalty)]]) },
      roll: pad(a.roll),
      degrees: dox(text, a.success, a.degrees),
      // A resistance won still takes the damage: the attempt succeeded.
      outcome: row.lands && row.outcome !== "resisted" ? "failure" : "success",
      result: `${text.localize(`${P}.outcome.${row.outcome}`)} · ${text.localize(`${P}.test.${testKey}`)}`,
      adjusted: f.adjusted || f.redirected,
      lines,
      why: whyText(row, attackModifier, text),
      payload: f.damage.total === null ? null : text.format(`${P}.payload`, { location: f.location.label ?? "—", damage: String(f.damage.total), pierce: String(f.damage.pierce ?? 0) }),
    };
  });
  const unopposed = flag.rows.filter((r) => !r.attempt && r.lands).map((r) => text.format(`${P}.unopposedItem`, { test: String(r.test), damage: String(r.facts.damage.total ?? 0) }));
  const missedRows = flag.rows.filter((r) => !r.attempt && !r.lands);
  const remaining = flag.rows.filter((r) => r.lands);
  const list = remaining.map((r) => `#${r.test}`).join(", ");
  return {
    eyebrow: flag.defender.name,
    title,
    hero,
    by: text.format(`${P}.by`, { name: flag.defender.name, source: flag.source.shooter ?? flag.source.itemName, action: [flag.source.itemName, flag.source.actionName].filter(Boolean).join(" · ") }),
    mode: modeLabel,
    labels: Object.fromEntries((["index", "test", "tn", "roll", "degrees", "result"] as const).map((k) => [k, text.localize(`${P}.columns.${k}`)])) as ResponseCardView["labels"],
    rows,
    adjustedNote: rows.some((r) => r.adjusted) ? text.localize(`${P}.adjustedNote`) : null,
    unopposed,
    unopposedLabel: text.localize(`${P}.unopposed`),
    missed: missedRows.length ? text.format(`${P}.missed`, { list: missedRows.map((r) => `#${r.test}`).join(", ") }) : null,
    remain: remaining.length === 0 ? text.localize(`${P}.noneRemain`) : remaining.length === 1 ? text.format(`${P}.remainOne`, { list }) : text.format(`${P}.remain`, { count: String(remaining.length), list }),
    incoming: remaining.map((r) => ({ label: `#${r.test} · ${r.facts.location.label ?? "—"}`, text: r.facts.damage.total === null ? text.localize("DOS100.response.noDamage") : text.format(`${P}.incomingLine`, { damage: String(r.facts.damage.total), pierce: String(r.facts.damage.pierce ?? 0) }) })),
    incomingLabel: text.localize(`${P}.incoming`),
    beforeDefenses: text.localize(`${P}.beforeDefenses`),
    applyLabel: text.localize("DOS100.damage.apply"),
  };
}
