import { costLines, roundAbbr, shieldBox, woundsBox } from "../chat/damage-view.js";
import type { DerivationText } from "../derivation/labels.js";
import { DAMAGE_TYPES } from "../items/damage.js";
import { type DamageDraft, type DamageRow, type EmbeddedPreview, draftedEvent, planDamage } from "./apply-damage.js";
import type { DefenderView } from "./responses.js";

// ── What the Apply Damage form shows (Phase 19.8) ──────────────────────
//
// The integrated v7 form, from one route's rows, the recipient's current
// defenses and the form's edits: before → after Shield Integrity and
// Wounds, the selection count, one row per damage-bearing child with its
// costs (— excluded, 0 applied for nothing), each row's calculation and
// location correction when expanded, Special Damage by location, and what
// lodging would do (a Supercombine shown apart, as contingent). Pure:
// rendered by templates/actors/dialogs/apply-damage.hbs.

const D = "DOS100.damage";

export type DamageViewInput = {
  defender: DefenderView;
  rows: DamageRow[];
  drafts: DamageDraft[];
  open: ReadonlySet<string>;
  origin: "attack" | "response";
  // "Fire Weapon", the Action's name.
  action: string;
  embedded: EmbeddedPreview[];
};

type Option = { value: string; label: string; selected: boolean };

export type DamageRowView = {
  key: string;
  label: string;
  selected: boolean;
  open: boolean;
  status: { text: string; kind: "hit" | "miss" | "avoided" };
  round: { abbr: string; title: string };
  location: { text: string; choose: boolean; corrected: boolean };
  damage: string;
  pierce: string;
  shieldLost: { text: string; tip: string };
  woundsLost: { text: string; tip: string };
  special: string;
  expansion: { locations: Option[] | null; lines: [string, string][]; consequences: string[]; contingent: string[] } | null;
};

export type PoolChange = { label: string; before: number; after: number; max: number | null; change: string } | { label: string; none: true };

export type DamageView = {
  title: string;
  context: string;
  assumption: string;
  pools: PoolChange[];
  count: string;
  rows: DamageRowView[];
  specials: string[];
  notices: string[];
  canApply: boolean;
};

const STATUS: Record<string, string> = {
  hit: "DOS100.response.result.hit",
  miss: "DOS100.response.result.miss",
  area: `${D}.area`,
};

export function damageView(input: DamageViewInput, text: DerivationText): DamageView {
  const { defender, rows, drafts } = input;
  const state = defender.state;
  const plan = planDamage(state, rows, drafts);
  const byKey = new Map(drafts.map((d) => [d.key, d] as const));
  const n = (value: number) => text.number(value);

  const pool = (label: string, before: { value: number; max: number | null } | null, after: { value: number } | null): PoolChange => {
    if (!before || !after) return { label, none: true };
    const lost = before.value - after.value;
    return { label, before: before.value, after: after.value, max: before.max, change: lost === 0 ? text.localize(`${D}.noChange`) : lost > 0 ? text.format(`${D}.loss`, { value: n(lost) }) : `+${n(-lost)}` };
  };

  const kindLabel = (kind: string | null) => (kind ? text.localize(`DOS100.embedded.kinds.${kind}`) : "");
  const consequencesOf = (row: DamageRow): { consequences: string[]; contingent: string[] } => {
    const preview = input.embedded.find((p) => p.test === row.test && p.hit === row.hit);
    if (!preview) return { consequences: [], contingent: [] };
    const { outcome } = preview;
    const kind = kindLabel(outcome.kind);
    const consequences = outcome.outcome === "lodged"
      ? [text.format(`${D}.consequence.lodged`, { kind })]
      : outcome.outcome === "duplicate"
        ? [text.format(`${D}.consequence.duplicate`, { kind })]
        : outcome.outcome === "notLodged"
          ? [text.format(`${D}.consequence.notLodged`, { kind, reason: text.localize(`${D}.consequence.reason.${outcome.reason ?? "noRule"}`) })]
          : [];
    return { consequences, contingent: preview.supercombines.map((s) => text.format(`${D}.consequence.contingent`, { dice: n(s.dice) })) };
  };

  const views = rows.map((row): DamageRowView => {
    const draft = byKey.get(row.key);
    const selected = !!draft?.selected;
    const cost = plan.costs.get(row.key) ?? null;
    const event = draftedEvent(row, draft);
    const corrected = !row.fixed && !!draft?.location && draft.location !== row.location.key;
    const at = cost?.location ?? (event.location && event.location !== "leastArmored" ? state.locations.find((l) => l.key === event.location) ?? null : null);
    // Blast and Kill: the least armored location once costed, the zone before.
    const locationText = at?.label ?? (row.fixed ? text.localize(`DOS100.actionCard.area.zone.${row.event.zone ?? "blast"}`) : "—");
    const round = roundAbbr(row.round?.name ? row.round : null) ?? { abbr: text.localize(DAMAGE_TYPES[row.event.types[0] ?? "universal"]), title: row.event.types.map((t) => text.localize(DAMAGE_TYPES[t])).join(" / ") };
    const statusKey = STATUS[row.status] ?? `DOS100.response.card.outcome.${row.status}`;
    const kind = row.status === "miss" || row.status === "area" ? "miss" : ["evaded", "parried", "avoided", "resisted"].includes(row.status) ? "avoided" : "hit";
    const excludedTip = text.localize(`${D}.excludedTip`);
    const cell = (value: number | undefined) => (cost && cost.problem === null && value !== undefined ? { text: n(value), tip: value === 0 ? text.localize(`${D}.zeroTip`) : n(value) } : { text: "—", tip: excludedTip });
    const lodging = consequencesOf(row);
    return {
      key: row.key,
      label: row.label,
      selected,
      open: input.open.has(row.key),
      status: { text: text.localize(statusKey), kind },
      round,
      location: { text: locationText, choose: selected && cost?.problem === "location", corrected },
      damage: n(row.event.damage),
      pierce: n(row.event.pierce),
      shieldLost: cell(cost?.shieldLost),
      woundsLost: cell(cost?.woundsLost),
      special: cost?.special ? n(cost.special.severity) : "—",
      expansion: input.open.has(row.key)
        ? {
            locations: row.fixed ? null : [
              ...(at ? [] : [{ value: "", label: text.localize("DOS100.response.chooseLocation"), selected: true }]),
              ...state.locations.map((l) => ({ value: l.key, label: l.label, selected: l.key === at?.key })),
            ],
            lines: cost ? costLines(cost, event, text) : [[excludedTip, ""]],
            ...(selected ? lodging : { consequences: [], contingent: [] }),
          }
        : null,
    };
  });

  const specials = plan.selected.flatMap((row) => {
    const cost = plan.costs.get(row.key);
    return cost?.special ? [text.format(`${D}.specialSummary`, { key: views.find((v) => v.key === row.key)!.label, location: cost.location?.label ?? "—", severity: n(cost.special.severity) })] : [];
  });

  const notices: string[] = [];
  if (plan.problems.length) notices.push(text.localize(`${D}.warning.location`));
  // A Supercombine the selection would trigger, apart from the definite costs.
  for (const p of input.embedded) {
    if (!plan.selected.some((r) => r.test === p.test && r.hit === p.hit)) continue;
    for (const s of p.supercombines) notices.push(text.format(`${D}.consequence.contingent`, { dice: n(s.dice) }));
  }

  return {
    title: text.format(`${D}.title`, { name: defender.ref.name }),
    context: `${input.action} · ${text.localize(input.origin === "attack" ? `${D}.fromAttack` : `${D}.fromResponse`)}`,
    assumption: text.localize(input.origin === "attack" ? `${D}.noDefenses` : `${D}.afterDefenses`),
    pools: [
      pool(text.localize(`${D}.shieldIntegrity`), shieldBox(plan.result.start), shieldBox(plan.result.end)),
      pool(text.localize(`${D}.wounds`), woundsBox(plan.result.start), woundsBox(plan.result.end)),
    ],
    count: text.format(`${D}.selected`, { selected: n(plan.selected.length), total: n(rows.length) }),
    rows: views,
    specials,
    notices,
    canApply: plan.selected.length > 0 && plan.problems.length === 0,
  };
}
