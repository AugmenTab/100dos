import type { DerivationText } from "../derivation/labels.js";
import { type NamedAttempt, type NamedResponseFlag, type TestedSide, responseSucceeded } from "../execution/named-response.js";
import { DELIVERY_TRIGGERS } from "../items/action-authoring.js";
import { rolledDamage } from "../execution/payload-damage.js";
import type { RecipientRef, ResolutionSnapshot } from "../execution/resolution.js";
import type { NoteRow } from "../test-resolution/conditionals.js";
import { formatRoll } from "../test-resolution/rules.js";
import { type DeliveryLine, type Inspect, contributionRows, tooltip } from "./action-card-view.js";
import { signedNumber } from "./test-card-view.js";

// ── A named response: its form and its own message (Phase 19.9) ─────────
//
// The card shows the Tests side by side, the initiator's first: TN, Roll
// and whole Degrees each in their own result's color, and what decided the
// opposition marked. The modifiers show only when Degrees tied, the D10s
// only when those tied too. Passing a Test and winning are different things
// and read as such; when both fail nobody won. A Resistance response is one
// row alone. Exact margins stay in tooltips. Pure.

const R = "DOS100.namedResponse";
const P = "DOS100.actionCard";

export type CompareRow = {
  name: string;
  outcome: "success" | "failure";
  tn: Inspect | { text: string; tip: null };
  roll: string;
  degrees: Inspect;
  modifier: string | null;
  // The cell that decided it, on the winner's row.
  decisive: "roll" | "degrees" | "modifier" | null;
};

export type NamedCardView = {
  eyebrow: string;
  title: string;
  facts: string[];
  line: string[];
  columns: { actor: string; tn: string; roll: string; degrees: string; modifier: string | null };
  rows: CompareRow[];
  rolloff: { title: string; round: string; names: [string, string]; rounds: { round: string; dice: { text: string; decisive: boolean }[] }[] } | null;
  result: string;
  deliveries: DeliveryLine[];
  effects: string;
};

const degreesText = (side: TestedSide, text: DerivationText) => text.format(`${P}.${side.success ? "dos" : "dof"}`, { degrees: text.number(side.degrees) });

// Two sides with one display name are told apart by their part in it.
export function sideNames(attempt: NamedAttempt, text: DerivationText): { initiator: string; responder: string } {
  const initiator = attempt.initiator?.name ?? "";
  const responder = attempt.responder.name;
  if (!attempt.initiator || initiator !== responder) return { initiator, responder };
  return { initiator: text.format(`${R}.initiating`, { name: initiator }), responder: text.format(`${R}.responding`, { name: responder }) };
}

function decisiveCell(attempt: NamedAttempt): { side: "initiator" | "responder"; cell: CompareRow["decisive"] } | null {
  if (!attempt.initiator || attempt.outcome === "neither") return null;
  const side = attempt.outcome === "won" ? "responder" : "initiator";
  switch (attempt.reason) {
    case "modifier":
      return { side, cell: "modifier" };
    case "critical":
    case "criticalHit":
      return { side, cell: "roll" };
    case "rolloff":
      return null;
    default:
      return { side, cell: "degrees" };
  }
}

export function namedCardView(flag: Pick<NamedResponseFlag, "attempt" | "snapshot">, modeLabel: string | null, deliveries: DeliveryLine[], text: DerivationText): NamedCardView {
  const { attempt, snapshot } = flag;
  const names = sideNames(attempt, text);
  const decisive = decisiveCell(attempt);
  // Shown only when Degrees alone didn't settle it.
  const withModifiers = attempt.reason === "modifier" || attempt.reason === "rolloff";
  const row = (part: "initiator" | "responder", side: TestedSide): CompareRow => {
    const degrees = degreesText(side, text);
    const tn = text.number(side.tn);
    return {
      name: names[part],
      outcome: side.success ? "success" : "failure",
      // The initiator's arithmetic is on its own card.
      tn: part === "responder" ? { text: tn, tip: tooltip([text.localize(`${P}.tn`), tn], contributionRows(attempt.contributions, text)), label: text.format(`${P}.tnLabel`, { tn }) } : { text: tn, tip: null },
      roll: formatRoll(side.roll),
      degrees: { text: degrees, tip: tooltip([text.localize(`${P}.margin`), signedNumber(side.margin, text)], side.critical ? [[text.localize(`${P}.outcome.${side.success ? "criticalSuccess" : "criticalFailure"}`), ""]] : []), label: `${names[part]} ${degrees}` },
      modifier: withModifiers ? (side.modifier === null ? "—" : text.number(side.modifier)) : null,
      decisive: decisive?.side === part ? decisive.cell : null,
    };
  };
  const damage = rolledDamage(snapshot);
  const last = attempt.rolloff.length - 1;
  return {
    eyebrow: text.localize(`${R}.${attempt.resolution}`),
    title: attempt.name,
    facts: [snapshot.source.actionName, ...(damage ? [text.format(`${R}.damage`, { total: text.number(damage.total) })] : []), ...(modeLabel ? [modeLabel] : [])],
    line: [attempt.test],
    columns: {
      actor: text.localize(`${R}.columns.actor`),
      tn: text.localize(`${P}.labels.tn`),
      roll: text.localize(`${P}.labels.roll`),
      degrees: text.localize(`${R}.columns.degrees`),
      modifier: withModifiers ? text.localize(`${R}.columns.modifier`) : null,
    },
    rows: [...(attempt.initiator ? [row("initiator", attempt.initiator)] : []), row("responder", attempt.responder)],
    rolloff: attempt.rolloff.length
      ? {
          title: text.localize(`${R}.rolloff`),
          round: text.localize(`${R}.round`),
          names: [names.initiator, names.responder],
          rounds: attempt.rolloff.map((r, i) => ({
            round: text.number(i + 1),
            dice: [{ text: text.number(r.initiator), decisive: i === last && r.initiator > r.responder }, { text: text.number(r.responder), decisive: i === last && r.responder > r.initiator }],
          })),
        }
      : null,
    result: text.format(`${R}.outcome.${attempt.outcome}`, { name: names.responder }),
    deliveries,
    effects: text.localize(`${P}.labels.effects`),
  };
}

// The Effects this response would have delivered on its other result: said
// on the card, never applied.
export function untriggeredLines(snapshot: ResolutionSnapshot, attempt: Pick<NamedAttempt, "responseId" | "outcome">, text: DerivationText): DeliveryLine[] {
  const other = responseSucceeded(attempt) ? "responseFailure" : "responseSuccess";
  return snapshot.pending
    .filter((p) => p.reason === "response" && p.responseId === attempt.responseId && p.trigger === other)
    .map((p) => ({ name: p.effect.name, detail: text.localize(DELIVERY_TRIGGERS[other]), state: "notApplied" as const, stateLabel: text.localize(`${P}.notApplied`) }));
}

// ── The form ─────────────────────────────────────────────────────────────

type Option = { value: string; label: string; selected: boolean };

export type NamedFormInput = {
  snapshot: ResolutionSnapshot;
  response: { id: string; name: string; resolution: "opposed" | "resistance" };
  // Who may respond, and who does: null while one of several is unchosen.
  candidates: readonly { key: string; ref: RecipientRef }[];
  chosen: string | null;
  // The responder's Test as prepared now, or null when none is eligible.
  test: { tn: number | null; tip: string; using: Option[]; characteristics: Option[]; educations: Option[]; notes: NoteRow[] } | null;
  situational: number;
  modes: Option[];
  initiator: TestedSide | null;
  // Rolled, but its message couldn't be posted yet.
  rolled: boolean;
  busy: boolean;
};

export type NamedFormView = {
  title: string;
  subtitle: string;
  name: string;
  hint: string;
  tn: { value: string; tip: string } | null;
  responders: Option[];
  using: Option[] | null;
  characteristics: Option[] | null;
  educations: Option[] | null;
  situational: number;
  notes: NoteRow[];
  problem: string | null;
  modes: Option[];
  locked: boolean;
  canRoll: boolean;
  rollLabel: string;
};

const several = (options: Option[] | undefined) => (options && options.length > 1 ? options : null);

export function namedFormView(input: NamedFormInput, text: DerivationText): NamedFormView {
  const { snapshot, response, test, initiator } = input;
  const damage = rolledDamage(snapshot);
  // The Effects this response's result would deliver.
  const effects = snapshot.pending
    .filter((p) => p.reason === "response" && p.responseId === response.id)
    .map((p) => text.format(`${R}.${p.trigger === "responseSuccess" ? "onSuccess" : "onFailure"}`, { effect: p.effect.name }));
  const hint = [
    ...(initiator ? [...(snapshot.testLabel ? [snapshot.testLabel] : []), `${formatRoll(initiator.roll)} / ${text.number(initiator.tn)}`, degreesText(initiator, text)] : []),
    ...(damage ? [text.format(`${R}.damage`, { total: text.number(damage.total) })] : []),
    ...effects,
  ].join(" · ");
  const chosen = input.candidates.find((c) => c.key === input.chosen) ?? null;
  const problem = input.rolled ? text.localize(`${R}.unposted`) : !chosen ? text.localize(`${R}.chooseResponder`) : !test || test.tn === null ? text.format(`${R}.noTest`, { name: chosen.ref.name, response: response.name }) : null;
  return {
    title: text.localize(`${R}.${response.resolution}`),
    subtitle: [snapshot.source.actionName, snapshot.shooter?.name].filter(Boolean).join(" · "),
    name: response.name,
    hint,
    tn: test && test.tn !== null ? { value: text.number(test.tn), tip: test.tip } : null,
    responders: [...(chosen ? [] : [{ value: "", label: text.localize(`${R}.chooseResponder`), selected: true }]), ...input.candidates.map((c) => ({ value: c.key, label: c.ref.name, selected: c.key === input.chosen }))],
    using: several(test?.using),
    characteristics: several(test?.characteristics),
    educations: several(test?.educations),
    situational: input.situational,
    notes: test?.notes ?? [],
    problem,
    modes: input.modes,
    locked: input.rolled || input.busy,
    canRoll: !input.busy && (input.rolled || (!!chosen && !!test && test.tn !== null)),
    rollLabel: text.localize(`${R}.${input.rolled ? "post" : "roll"}`),
  };
}
