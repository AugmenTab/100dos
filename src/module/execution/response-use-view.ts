import { recipientKey } from "./recipients.js";
import { tooltip } from "../chat/action-card-view.js";
import { type PoolBox, type TakenCell, roundAbbr, shieldBox, takenCell, woundsBox } from "../chat/damage-view.js";
import type { DerivationText } from "../derivation/labels.js";
import type { DefenderState } from "./damage-engine.js";
import type { RecipientRef, ResolutionSnapshot } from "./resolution.js";
import type { NoteRow } from "../test-resolution/conditionals.js";
import { type DefenderView, type PlannedResponse, type ResponseMethod, type RowDraft, methodTarget, planResponses, project, rowFacts } from "./responses.js";

// ── What the response dialog shows (Phase 19.7) ────────────────────────
//
// The integrated studies' dialog, from the frozen snapshot, the defender's
// current defenses and the dialog's edits: every executed Test in firing
// order with its corrections, the response TNs (a range while an earlier
// Parry is unresolved), each row's Taken and the three projected outcomes.
// Pure: rendered by templates/actors/dialogs/response.hbs.

const P = "DOS100.response";

export type DisplayMethod = ResponseMethod & {
  // "AGI", "WFM", or a named response's chosen Test.
  short: string;
};

export type ResponseViewInput = {
  snapshot: ResolutionSnapshot;
  defenders: { ref: RecipientRef; label: string }[];
  defender: DefenderView;
  methods: DisplayMethod[];
  drafts: RowDraft[];
  // The Conditionals of every method the rows use, each once.
  notes: NoteRow[];
  situational: number;
  open: number | null;
  mode: string;
  modeOptions: { value: string; label: string }[];
  testUsing: { value: string; label: string; selected: boolean }[] | null;
  educations: { value: string; label: string; selected: boolean }[] | null;
};

type Option = { value: string; label: string; selected: boolean };

export type ResponseRowView = {
  test: number;
  selected: boolean;
  open: boolean;
  target: string;
  redirected: boolean;
  round: { abbr: string; title: string; extra: number; special: boolean } | null;
  methods: { id: string; label: string; title: string; pressed: boolean }[] | null;
  result: { text: string; kind: "hit" | "miss" | "crit"; adjusted: boolean; title: string };
  degrees: string;
  location: { text: string; possible: boolean; choose: boolean };
  damage: string;
  pierce: string;
  taken: TakenCell | null;
  tn: { text: string; tip: string; range: boolean } | null;
  expansion: {
    targets: Option[];
    locations: Option[];
    attackModifier: number;
    responseModifier: number;
    lines: string[];
  } | null;
};

export type Scenario = { name: string; shield: PoolBox | null; wounds: PoolBox; shots: string };

export type ResponseView = {
  title: string;
  subtitle: string;
  itemName: string;
  sourceLine: string;
  bases: { value: string; label: string; tip: string }[];
  defenders: Option[];
  bulk: { options: (Option & { disabled?: boolean })[] } | null;
  testUsing: Option[] | null;
  educations: Option[] | null;
  situational: number;
  notes: NoteRow[];
  picker: boolean;
  columns: { round: string; tn: string };
  rows: ResponseRowView[];
  ruleKey: string | null;
  explain: string;
  caption: string;
  scenarios: Scenario[];
  notices: string[];
  count: string;
  rollLabel: string;
  canRoll: boolean;
  modeOptions: Option[];
};

const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : "0");

const nameOf = (snapshot: ResolutionSnapshot, defender: DefenderView, uuid: string | null, text: DerivationText): string => {
  if (uuid === null) return text.localize("DOS100.actionCard.noToken");
  if (uuid === recipientKey(defender.ref)) return defender.ref.name;
  return snapshot.recipients.find((r) => recipientKey(r) === uuid)?.name ?? text.localize("DOS100.actionCard.noToken");
};

export function evadeOnly(methods: readonly DisplayMethod[]): boolean {
  return methods.length > 0 && methods.every((m) => m.kind === "evade");
}

function titleOf(snapshot: ResolutionSnapshot, methods: readonly DisplayMethod[], text: DerivationText): string {
  const type = snapshot.source.actionType;
  if (evadeOnly(methods)) return text.localize(`${P}.title.${type === "rangedAttack" ? "evadeRanged" : "evade"}`);
  return text.localize(`${P}.title.${type === "meleeAttack" ? "melee" : "respond"}`);
}

function tnCell(plan: PlannedResponse, method: DisplayMethod, situational: number, modifier: number, text: DerivationText): ResponseRowView["tn"] {
  if (plan.low === null || plan.high === null) return { text: "—", tip: tooltip([method.label, "—"], []), range: false };
  const range = plan.low !== plan.high;
  const penalty = range ? `${signed(plan.penalty.low)} … ${signed(plan.penalty.high)}` : signed(plan.penalty.high);
  const rows: [string, string][] = [
    ...method.contributions.map((c): [string, string] => [c.label, signed(c.value)]),
    [text.localize(`${P}.situational`), signed(situational)],
    ...(method.conditionals ?? []).map((c): [string, string] => [c.label, signed(c.value)]),
    [text.localize(`${P}.responseModifier`), signed(modifier)],
    [text.localize(`${P}.penalty`), penalty],
  ];
  const value = range ? `${plan.low}–${plan.high}` : String(plan.high);
  return { text: value, tip: tooltip([`${method.label} · ${method.short}`, value], rows), range };
}

export function responseView(input: ResponseViewInput, text: DerivationText): ResponseView {
  const { snapshot, defender, drafts, situational } = input;
  const me = recipientKey(defender.ref);
  const methods = new Map(input.methods.map((m) => [m.id, m] as const));
  const facts = drafts.map((d) => rowFacts(snapshot, d, defender));
  const projection = project(defender.state, facts, drafts);
  const plans = new Map(planResponses(drafts, methods, situational).map((p) => [p.test, p]));
  const evadeWords = evadeOnly(input.methods);
  const picker = input.methods.length > 1;
  const recipients = [...snapshot.recipients];
  if (!recipients.some((r) => recipientKey(r) === me)) recipients.push(defender.ref);

  const rows = drafts.map((draft, i): ResponseRowView => {
    const f = facts[i]!;
    const test = f.test;
    const c = f.corrected;
    const kind = c.critical && c.hit ? "crit" : c.hit ? "hit" : "miss";
    const first = test.hits[0] ?? null;
    const abbr = roundAbbr(first?.round ?? null);
    const method = methods.get(draft.method);
    const plan = plans.get(test.test);
    const taken = projection.taken[i] ?? null;
    const note = !f.own && draft.selected ? text.format(`${P}.taken.failOnly`, { name: defender.ref.name })
      : !f.own ? (draft.target === me ? text.localize(`${P}.taken.missExcluded`) : text.format(`${P}.taken.preview`, { name: defender.ref.name }))
      : !draft.selected ? text.localize(`${P}.taken.unopposed`) : text.localize(`${P}.taken.assumes`);
    const costLocation = taken?.costs[0]?.location?.label ?? null;
    const locationText = f.location.label ?? costLocation;
    const choose = !locationText && f.events.length > 0;
    const open = input.open === test.test;
    return {
      test: test.test,
      selected: draft.selected,
      open,
      target: nameOf(snapshot, defender, draft.target, text),
      redirected: f.redirected,
      round: abbr ? { ...abbr, extra: Math.max(0, test.hits.length - 1), special: !first?.round.standard } : null,
      methods: picker ? input.methods.map((m) => ({ id: m.id, label: m.label, title: `${m.label} · ${m.short}`, pressed: m.id === draft.method })) : null,
      result: {
        text: text.localize(`${P}.result.${kind === "crit" ? "critical" : kind}`),
        kind,
        adjusted: f.adjusted,
        title: text.format(`${P}.rollVs`, { roll: String(test.roll).padStart(2, "0"), tn: String(c.tn) }),
      },
      degrees: c.hit ? String(c.degrees) : c.degrees === 0 ? "0" : `−${c.degrees}`,
      location: { text: locationText ?? text.localize(`${P}.chooseLocation`), possible: !c.hit || !f.own, choose },
      damage: f.damage.total === null ? "—" : String(f.damage.total),
      pierce: f.damage.pierce === null ? "—" : String(f.damage.pierce),
      taken: takenCell(taken, f.events, note, text.format(`${P}.expand`, { test: String(test.test) }), text),
      tn: draft.selected && method && plan ? tnCell(plan, method, situational, draft.responseModifier, text) : null,
      expansion: open
        ? {
            targets: recipients.map((r) => ({ value: recipientKey(r), label: r.name, selected: recipientKey(r) === draft.target })),
            locations: [
              { value: "", label: f.location.source === "chosen" || !f.location.label ? text.localize(`${P}.chooseLocation`) : f.location.label, selected: f.location.source !== "chosen" },
              ...defender.state.locations.map((l) => ({ value: l.key, label: l.label, selected: f.location.source === "chosen" && l.key === draft.location })),
            ],
            attackModifier: draft.attackModifier,
            responseModifier: draft.responseModifier,
            lines: [
              text.format(`${P}.originalTarget`, { name: nameOf(snapshot, defender, test.open ? null : test.target, text) }),
              text.format(`${P}.rollLine`, { roll: String(test.roll).padStart(2, "0"), from: String(test.tn), to: String(c.tn) }),
              f.damage.total === null ? text.localize(`${P}.noDamage`) : text.format(`${P}.payloadLine`, { round: abbr?.title ?? "", damage: String(f.damage.total), pierce: String(f.damage.pierce ?? 0) }),
            ],
          }
        : null,
    };
  });

  const selected = drafts.filter((d) => d.selected);
  const count = selected.length;
  const byKind = (kind: string) => selected.filter((d) => methods.get(d.method)?.kind === kind).length;
  const resolves = selected.every((d) => methods.get(d.method)?.value !== null && methods.has(d.method));
  const name = defender.ref.name;
  const scenario = (key: string, state: DefenderState, shots: number[] | null): Scenario => ({
    name: text.localize(`${P}.projection.${key}`),
    shield: shieldBox(state),
    wounds: woundsBox(state),
    shots: shots === null ? text.localize(`${P}.projection.before`) : shots.length ? text.format(`${P}.projection.shots`, { list: shots.join(", ") }) : text.localize(`${P}.projection.noShots`),
  });
  const words = evadeWords ? "Evade" : "Respond";
  const others = selected.filter((d) => d.target !== me && facts[drafts.indexOf(d)]?.exposure !== "area").length;
  const notices = [
    selected.some((d) => !facts[drafts.indexOf(d)]?.corrected.hit && facts[drafts.indexOf(d)]?.exposure !== "area") ? text.localize(`${P}.notice.checkedMisses`) : null,
    others ? text.format(`${P}.notice.otherTarget`, { count: String(others), name }) : null,
    ...selected.flatMap((d) => {
      const f = facts[drafts.indexOf(d)];
      return f && f.own && f.corrected.critical && f.corrected.hit ? [text.format(`${P}.notice.critical`, { test: String(d.test) })] : [];
    }),
    ...rows.filter((r, i) => r.location.choose && (drafts[i]!.selected || facts[i]?.own)).map((r) => text.format(`${P}.notice.location`, { test: String(r.test) })),
    ...input.methods.filter((m) => m.value === null && selected.some((d) => d.method === m.id)).map((m) => text.format(`${P}.notice.unavailable`, { method: m.label, name })),
    rows.some((r) => r.result.adjusted || r.redirected) ? text.localize(`${P}.notice.adjusted`) : null,
    // An area never placed reached nobody automatically.
    ...facts.flatMap((f, i) => (f && f.unplaced.length && drafts[i]!.target === me ? [text.format("DOS100.damage.unplaced", { test: String(f.test.test) })] : [])),
  ].filter((s): s is string => !!s);
  if (!notices.length) notices.push(text.localize(`${P}.notice.penalty`));
  const common = drafts.every((d) => d.method === drafts[0]?.method) ? drafts[0]?.method : null;

  return {
    title: titleOf(snapshot, input.methods, text),
    subtitle: text.format(`${P}.subtitle`, { method: input.methods.map((m) => `${m.label} (${m.short})`).join(" / ") }),
    itemName: snapshot.source.itemName,
    sourceLine: [snapshot.shooter?.name, snapshot.source.actionName].filter(Boolean).join(" · "),
    bases: input.methods.map((m) => {
      const value = String(methodTarget(m) ?? "—");
      return { value, label: `${m.label} · ${m.short}`, tip: tooltip([`${m.label} · ${m.short}`, value], [...m.contributions, ...(m.conditionals ?? [])].map((c) => [c.label, signed(c.value)])) };
    }),
    defenders: input.defenders.map((d) => ({ value: recipientKey(d.ref), label: d.label, selected: recipientKey(d.ref) === me })),
    bulk: picker
      ? { options: [{ value: "mixed", label: text.localize(`${P}.mixed`), selected: common === null, disabled: true }, ...input.methods.map((m) => ({ value: m.id, label: `${m.label} · ${m.short}`, selected: common === m.id }))] }
      : null,
    testUsing: picker ? null : input.testUsing,
    educations: input.educations,
    situational,
    notes: input.notes,
    picker,
    columns: { round: text.localize(`${P}.columns.${picker ? "response" : "round"}`), tn: picker ? text.localize(`${P}.columns.testTn`) : text.format(`${P}.columns.tn`, { method: input.methods[0]?.label ?? "" }) },
    rows,
    ruleKey: picker && input.methods.some((m) => m.kind === "parry") ? text.localize(`${P}.ruleMixed`) : evadeWords && snapshot.source.actionType !== "rangedAttack" && snapshot.source.actionType !== "thrownAttack" ? text.localize(`${P}.ruleEvadeOnly`) : null,
    explain: text.localize(`${P}.explain${words}`),
    caption: text.format(`${P}.projection.caption`, { name }),
    scenarios: [scenario("current", projection.current, null), scenario(`fail${words}`, projection.fail, projection.failRows), scenario(`succeed${words}`, projection.succeed, projection.succeedRows)],
    notices,
    count: picker ? text.format(`${P}.countMixed`, { selected: String(count), total: String(drafts.length), evade: String(byKind("evade")), parry: String(byKind("parry")) }) : text.format(`${P}.count`, { selected: String(count), total: String(drafts.length) }),
    rollLabel: count === 1 ? text.localize(`${P}.roll${words}One`) : text.format(`${P}.roll${words}`, { count: String(count) }),
    canRoll: count > 0 && resolves,
    modeOptions: input.modeOptions.map((o) => ({ ...o, selected: o.value === input.mode })),
  };
}
