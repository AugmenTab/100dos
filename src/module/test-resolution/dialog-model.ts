import {
  type CharacteristicId,
  isCharacteristicId,
} from "../characteristic.js";
import type { DerivationText } from "../derivation/labels.js";
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  type DifficultyKey,
  type ModifierField,
  parseModifiers,
} from "./rules.js";
import {
  type NoteRow,
  noteRows,
  standingConditionals,
} from "./conditionals.js";
import {
  type ResolutionLabels,
  type ResolvedTest,
  type TestChoices,
  resolveTest,
} from "./resolve.js";
import {
  type TestActorView,
  type TestBase,
  type TestEntry,
  type TestSelection,
  defaultSelection,
  educationChoices,
  educationRoutes,
  prepareTestBase,
  routeKey,
  selectableCharacteristics,
  selectionForRoute,
} from "./selection.js";

// ── The Test dialog's state and what it shows ───────────────────────────
//
// The dialog holds only transient choices (TestDialogState): nothing here
// edits the Actor, its records or any setting. testDialogModel turns the
// state and a fresh view of the Actor into everything the form displays
// and, when valid, the resolved Test a submission rolls. A quick roll
// resolves the same default state without showing it. Pure.

const P = "DOS100.test";

export type TestDialogState = {
  // An Education entry's route (routeKey), else null.
  route: string | null;
  // "" when a previously chosen Characteristic no longer applies.
  characteristic: CharacteristicId | "";
  // An Education's identifier, or "" for none.
  education: string;
  difficulty: DifficultyKey;
  situational: string;
  applyMythic: boolean;
  count: string;
  stackingPenalty: string;
  // The Conditionals chosen for this Test, by key; none on opening.
  conditionals: string[];
};

// A fresh opening's state, or null when the entry can't be tested.
export function initialDialogState(
  view: TestActorView,
  entry: TestEntry,
): TestDialogState | null {
  const selection = defaultSelection(view, entry);
  if (!selection) return null;
  return {
    route: entry.kind === "education" ? routeKey(selection) : null,
    characteristic: selection.characteristic,
    education: entry.kind === "education" ? "" : (selection.education ?? ""),
    difficulty: DEFAULT_DIFFICULTY,
    situational: "",
    applyMythic: true,
    count: "1",
    stackingPenalty: "0",
    conditionals: [],
  };
}

// The selection the state names, or null when part of it is missing.
export function stateSelection(
  view: TestActorView,
  entry: TestEntry,
  state: TestDialogState,
): TestSelection | null {
  if (!state.characteristic) return null;
  const education = state.education === "" ? null : state.education;
  switch (entry.kind) {
    case "characteristic":
      return {
        entry,
        skill: null,
        characteristic: state.characteristic,
        education,
      };
    case "skill":
      return {
        entry,
        skill: entry.identifier,
        characteristic: state.characteristic,
        education,
      };
    case "education": {
      const [kind, id] = (state.route ?? "").split(/:(.*)/s);
      if (kind === "skill" && id)
        return {
          entry,
          skill: id,
          characteristic: state.characteristic,
          education: entry.identifier,
        };
      if (kind === "characteristic" && id && isCharacteristicId(id))
        return {
          entry,
          skill: null,
          characteristic: id,
          education: entry.identifier,
        };
      return null;
    }
  }
}

// After the user changes the route, its own default Characteristic; after
// any change, a dependent choice that no longer applies is cleared, never
// swapped for another.
export function changeDialogState(
  view: TestActorView,
  entry: TestEntry,
  state: TestDialogState,
  patch: Partial<TestDialogState>,
): TestDialogState {
  const next = { ...state, ...patch };
  if (
    entry.kind === "education" &&
    patch.route !== undefined &&
    patch.route !== state.route
  ) {
    const route = educationRoutes(view, entry.identifier).find(
      (r) => routeKey(r) === patch.route,
    );
    const selection = route ? selectionForRoute(view, entry, route) : null;
    next.characteristic = selection?.characteristic ?? "";
  }
  const selection = stateSelection(view, entry, {
    ...next,
    characteristic: next.characteristic || "int",
  });
  if (
    selection &&
    next.characteristic &&
    !selectableCharacteristics(view, selection).includes(next.characteristic)
  )
    next.characteristic = "";
  if (
    selection &&
    next.education &&
    entry.kind !== "education" &&
    !educationChoices(view, selection).some(
      (c) => c.identifier === next.education,
    )
  )
    next.education = "";
  // A Conditional the Test no longer takes is dropped, and stays off when
  // it applies again.
  if (next.conditionals.length > 0) {
    const chosen = stateSelection(view, entry, next);
    const base = chosen ? prepareTestBase(view, chosen) : null;
    next.conditionals = standingConditionals(
      base?.notes ?? [],
      next.conditionals,
    );
  }
  return next;
}

export type Option = { value: string; label: string };

export type TestDialogModel = {
  title: string;
  routeOptions: Option[] | null;
  characteristicOptions: Option[];
  // Whether there's more than one Characteristic to choose (else it's
  // shown fixed).
  characteristicChoice: boolean;
  educationOptions: Option[];
  // The fixed Education of an Education entry.
  fixedEducation: string | null;
  difficultyOptions: Option[];
  // Apply Mythic's label, or null when the Characteristic has no Mythic.
  mythicLabel: string | null;
  multiple: boolean;
  caption: string;
  basis: string;
  // The first target, or null while the form is invalid.
  target: number | null;
  tooltipHtml: string;
  notes: NoteRow[];
  targets: number[];
  rollLabel: string;
  // What's wrong, field by field ("selection" for a missing choice).
  invalid: ModifierField | "selection" | null;
  resolved: ResolvedTest | null;
};

export function resolutionLabels(text: DerivationText): ResolutionLabels {
  return {
    difficulty: (key) =>
      text.format(`${P}.contribution.difficulty`, {
        difficulty: text.localize(`${P}.difficulty.${key}`),
      }),
    situational: text.localize(`${P}.situational`),
    mythic: (id) =>
      text.format(`${P}.contribution.mythic`, {
        characteristic: text.localize(`DOS100.characteristic.${id}.abbr`),
      }),
  };
}

const escape = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const signed = (value: number, text: DerivationText) =>
  value > 0 ? `+${text.number(value)}` : text.number(value);

// The breakdown tooltip: each Contribution signed, then the total.
function breakdownHtml(
  resolved: ResolvedTest,
  text: DerivationText,
  caption: string,
): string {
  const row = (label: string, value: string) =>
    `<div class="dos100-tooltip-row"><span class="dos100-tooltip-row-label">${escape(label)}</span><span class="dos100-tooltip-row-value">${escape(value)}</span></div>`;
  const total = text.number(resolved.sequence.firstTarget);
  return (
    `<div class="dos100-tooltip"><div class="dos100-tooltip-header"><span class="dos100-tooltip-header-label">${escape(caption)}</span><span class="dos100-tooltip-header-value">${escape(total)}</span></div>` +
    resolved.contributions
      .map((c) => row(c.label, signed(c.value, text)))
      .join("") +
    `</div>`
  );
}

function testTitle(
  view: TestActorView,
  entry: TestEntry,
  text: DerivationText,
): string {
  const name =
    entry.kind === "characteristic"
      ? text.localize(`DOS100.characteristic.${entry.id}.full`)
      : entry.kind === "skill"
        ? (view.skills[entry.identifier]?.name ?? "")
        : (view.educations[entry.identifier]?.name ?? "");
  return text.format(`${P}.title`, { name });
}

function basisText(base: TestBase, text: DerivationText): string {
  return [
    text.localize(
      `DOS100.characteristic.${base.selection.characteristic}.abbr`,
    ),
    base.skillName,
    base.educationName,
  ]
    .filter((part) => part)
    .join(" + ");
}

export function testDialogModel(
  view: TestActorView,
  entry: TestEntry,
  state: TestDialogState,
  text: DerivationText,
): TestDialogModel {
  const abbr = (id: CharacteristicId) =>
    text.localize(`DOS100.characteristic.${id}.abbr`);
  const full = (id: CharacteristicId) =>
    text.localize(`DOS100.characteristic.${id}.full`);
  const selection = stateSelection(view, entry, state);
  // Options are listed even while the Characteristic is cleared.
  const listing =
    selection ??
    stateSelection(view, entry, { ...state, characteristic: "int" });
  const characteristics = listing
    ? selectableCharacteristics(view, listing)
    : [];
  const educations = listing ? educationChoices(view, listing) : [];
  const parsed = parseModifiers(state);
  const base = selection ? prepareTestBase(view, selection) : null;
  const choices: TestChoices | null = parsed.ok
    ? {
        difficulty: state.difficulty,
        situational: parsed.situational,
        applyMythic: parsed.applyMythic,
        count: parsed.count,
        stackingPenalty: parsed.stackingPenalty,
        conditionals: state.conditionals,
      }
    : null;
  const resolved =
    base && choices ? resolveTest(base, choices, resolutionLabels(text)) : null;
  const count = parsed.ok ? parsed.count : Number(state.count);
  const multiple = Number.isFinite(count) && count > 1;
  const caption = text.localize(multiple ? `${P}.firstTarget` : `${P}.target`);
  const education =
    entry.kind === "education" ? view.educations[entry.identifier] : undefined;
  return {
    title: testTitle(view, entry, text),
    routeOptions:
      entry.kind === "education"
        ? educationRoutes(view, entry.identifier).map((route) => ({
            value: routeKey(route),
            label: route.kind === "skill" ? route.name : full(route.id),
          }))
        : null,
    characteristicOptions: characteristics.map((id) => ({
      value: id,
      label: full(id),
    })),
    characteristicChoice: characteristics.length > 1,
    educationOptions: educations.map((choice) => ({
      value: choice.identifier,
      label: text.format(`${P}.educationOption`, {
        name: choice.name,
        bonus: text.number(choice.bonus),
      }),
    })),
    fixedEducation: education ? education.name : null,
    difficultyOptions: DIFFICULTIES.map((d) => ({
      value: d.key,
      label: text.format(`${P}.difficultyOption`, {
        difficulty: text.localize(`${P}.difficulty.${d.key}`),
        value: signed(d.value, text),
      }),
    })),
    mythicLabel:
      base?.mythic != null
        ? text.format(`${P}.applyMythic`, {
            characteristic: abbr(base.selection.characteristic),
            rating: text.number(base.mythic),
          })
        : null,
    multiple,
    caption,
    basis: base ? basisText(base, text) : "",
    target: resolved ? resolved.sequence.firstTarget : null,
    tooltipHtml: resolved ? breakdownHtml(resolved, text, caption) : "",
    notes: base ? noteRows(base.notes, state.conditionals) : [],
    targets: resolved ? resolved.sequence.targets : [],
    rollLabel:
      multiple && parsed.ok
        ? text.format(`${P}.rollMany`, { count: text.number(parsed.count) })
        : text.localize(`${P}.rollOne`),
    invalid: !base ? "selection" : parsed.ok ? null : parsed.field,
    resolved,
  };
}
