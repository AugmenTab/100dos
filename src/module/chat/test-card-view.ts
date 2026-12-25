import type { DerivationText } from "../derivation/labels.js";
import { postedNoteText, signedModifier } from "../test-resolution/conditionals.js";
import { formatRoll } from "../test-resolution/rules.js";
import type { TestResult, TestSnapshot } from "../test-resolution/resolve.js";

// What a Test card shows, in the reader's language, built once from the
// snapshot when the card is posted (chat/test-card.ts). Every authored
// string is escaped here or by the template; tooltip markup is escaped
// here and once more as an attribute, as contributionTooltipHtml does.
// Pure, for unit tests.

const P = "DOS100.test";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function signedNumber(value: number, text: DerivationText): string {
  return value > 0 ? `+${text.number(value)}` : text.number(value);
}

// The tooltip markup the sheet's breakdowns use (handlebars-helpers.ts).
function tooltip(header: [string, string], rows: [string, string][]): string {
  const row = (cls: string, [label, value]: [string, string]) =>
    `<div class="dos100-tooltip-${cls}"><span class="dos100-tooltip-${cls}-label">${escapeHtml(label)}</span><span class="dos100-tooltip-${cls}-value">${escapeHtml(value)}</span></div>`;
  return `<div class="dos100-tooltip">${row("header", header)}${rows.map((r) => row("row", r)).join("")}</div>`;
}

export type TestCardCell = {
  roll: string;
  rollLabel: string;
  rollTooltip: string;
  target: string;
  targetLabel: string;
  targetTooltip: string;
  outcome: "success" | "failure" | null;
  outcomeLabel: string;
  degreesLabel: string;
};

export type TestCardRow = TestCardCell & { index: number };

export type TestCardView = {
  // Header: the underlying Test kind, Characteristic abbreviation and any
  // Education, over the Test's name (× N for several).
  kindLabel: string;
  characteristicAbbr: string;
  educationName: string | null;
  title: string;
  count: number;
  single: TestCardCell | null;
  multiple: {
    successes: string;
    step: string;
    failures: string;
    rows: TestCardRow[];
  } | null;
  // `applied`: a chosen Conditional's identity (its Item and row).
  notes: { source: string; text: string; applied: string | null }[];
  labels: {
    roll: string;
    target: string;
    result: string;
    degrees: string;
    index: string;
    notes: string;
  };
};

function rollTooltip(
  result: TestResult,
  snapshot: TestSnapshot,
  text: DerivationText,
): string {
  const rows: [string, string][] = [
    [text.localize(`${P}.card.margin`), signedNumber(result.margin, text)],
  ];
  if (result.critical && result.outcome === "success") {
    rows.push([text.localize(`${P}.card.criticalSuccessRule`), ""]);
    if (result.modifierFloor)
      rows.push([
        text.format(`${P}.card.modifierFloor`, {
          characteristic: text.localize(
            `DOS100.characteristic.${snapshot.characteristic}.full`,
          ),
        }),
        text.number(snapshot.characteristicModifier ?? 0),
      ]);
  } else if (result.critical)
    rows.push([text.localize(`${P}.card.criticalFailureRule`), ""]);
  return tooltip(
    [text.localize(`${P}.card.die`), text.number(result.roll)],
    rows,
  );
}

function targetTooltip(
  result: TestResult,
  snapshot: TestSnapshot,
  text: DerivationText,
): string {
  const rows = snapshot.contributions.map((c, i): [string, string] => [
    c.label,
    i === 0 ? text.number(c.value) : signedNumber(c.value, text),
  ]);
  if (result.stacking !== 0)
    rows.push([
      text.localize(`${P}.card.stacking`),
      signedNumber(result.stacking, text),
    ]);
  return tooltip(
    [text.localize(`${P}.card.target`), text.number(result.target)],
    rows,
  );
}

function cell(
  result: TestResult,
  snapshot: TestSnapshot,
  text: DerivationText,
): TestCardCell {
  const roll = formatRoll(result.roll);
  const target = text.number(result.target);
  const outcome = result.outcome;
  const outcomeKey = !result.critical
    ? outcome
    : outcome === "success"
      ? "criticalSuccess"
      : "criticalFailure";
  return {
    roll,
    rollLabel: text.format(`${P}.card.rollLabel`, { roll }),
    rollTooltip: rollTooltip(result, snapshot, text),
    target,
    targetLabel: text.format(`${P}.card.targetLabel`, { target }),
    targetTooltip: targetTooltip(result, snapshot, text),
    outcome,
    outcomeLabel: text.localize(`${P}.outcome.${outcomeKey}`),
    degreesLabel: text.format(
      `${P}.degrees.${outcome === "success" ? "dos" : "dof"}`,
      { degrees: text.number(result.degrees) },
    ),
  };
}

// An Initiative roll in the same card: 1d10 and the prepared modifier, and
// their total where a Test has its outcome (it neither passes nor fails).
export function initiativeCardView(
  die: number,
  initiative: { value: number; contributions: readonly { label: string; value: number }[] },
  text: DerivationText,
): TestCardView {
  const label = text.localize("DOS100.initiative");
  const I = "DOS100.initiativeCard";
  const roll = text.number(die);
  const modifier = signedNumber(initiative.value, text);
  const total = text.number(die + initiative.value);
  return {
    kindLabel: label,
    characteristicAbbr: text.localize("DOS100.characteristic.agi.abbr"),
    educationName: null,
    title: text.localize(`${I}.title`),
    count: 1,
    single: {
      roll,
      rollLabel: text.format(`${P}.card.rollLabel`, { roll }),
      rollTooltip: tooltip([text.localize(`${I}.die`), roll], []),
      target: modifier,
      targetLabel: text.format(`${I}.modifierLabel`, { modifier }),
      targetTooltip: tooltip(
        [label, modifier],
        initiative.contributions.map((c) => [c.label, signedNumber(c.value, text)]),
      ),
      outcome: null,
      outcomeLabel: text.localize(`${I}.total`),
      degreesLabel: total,
    },
    multiple: null,
    notes: [],
    labels: {
      roll: text.localize(`${P}.card.roll`),
      target: text.localize(`${I}.modifier`),
      result: "",
      degrees: "",
      index: "",
      notes: "",
    },
  };
}

// The Test's own name: the underlying Skill's, else the Characteristic's.
export function testName(
  snapshot: Pick<TestSnapshot, "skillName" | "characteristic">,
  text: DerivationText,
): string {
  return (
    snapshot.skillName ??
    text.localize(`DOS100.characteristic.${snapshot.characteristic}.full`)
  );
}

export function testCardView(
  snapshot: TestSnapshot,
  text: DerivationText,
): TestCardView {
  const count = snapshot.results.length;
  const name = text.format(`${P}.title`, { name: testName(snapshot, text) });
  const successes = snapshot.results.filter(
    (r) => r.outcome === "success",
  ).length;
  const failures = count - successes;
  return {
    kindLabel: text.localize(`${P}.kind.${snapshot.kind}`),
    characteristicAbbr: text.localize(
      `DOS100.characteristic.${snapshot.characteristic}.abbr`,
    ),
    educationName: snapshot.educationName,
    title:
      count > 1
        ? text.format(`${P}.card.titleMany`, {
            title: name,
            count: text.number(count),
          })
        : name,
    count,
    single: count === 1 ? cell(snapshot.results[0]!, snapshot, text) : null,
    multiple:
      count > 1
        ? {
            successes: text.format(
              `${P}.card.successes.${successes === 1 ? "one" : "other"}`,
              { count: text.number(successes) },
            ),
            step: text.format(`${P}.card.step`, {
              step: signedNumber(snapshot.step, text),
            }),
            failures: text.format(
              `${P}.card.failures.${failures === 1 ? "one" : "other"}`,
              { count: text.number(failures) },
            ),
            rows: snapshot.results.map((r) => ({
              index: r.index,
              ...cell(r, snapshot, text),
            })),
          }
        : null,
    notes: snapshot.notes.map((note) => ({
      source: note.source,
      text: postedNoteText({
        text: note.text,
        value: note.modifier === null ? null : signedModifier(note.modifier),
        selected: note.selected,
      }),
      applied: note.selected ? note.key : null,
    })),
    labels: {
      roll: text.localize(`${P}.card.roll`),
      target: text.localize(`${P}.card.target`),
      result: text.localize(`${P}.card.result`),
      degrees: text.localize(`${P}.card.degreesColumn`),
      index: text.localize(`${P}.card.index`),
      notes: text.localize(`${P}.card.notes`),
    },
  };
}
