import {
  type CharacteristicId,
  isCharacteristicId,
} from "../characteristic.js";
import {
  MYTHIC_CHARACTERISTIC_IDS,
  type MythicCharacteristicId,
} from "../base-mythic-characteristics.js";
import type { Contribution } from "../contribution.js";
import type { ActorEducationsSource } from "../education.js";
import type { ActorSkillsSource } from "../skill.js";
import type { PcDerivation } from "../derivation/prepare-pc.js";
import type { DerivationLabels } from "../derivation/labels.js";
import type { ConditionalNoteTarget } from "../change.js";
import { type TestNote, testNotes } from "./conditionals.js";
import {
  type PreparedTest,
  educationBonus,
  skillTestFor,
} from "../derivation/skills.js";

// ── What a Test is made of ──────────────────────────────────────────────
//
// A Test starts from a sheet entry (a Characteristic, a Skill or an
// Education) and becomes a selection: the underlying Skill (none for a
// direct Characteristic Test), its Characteristic and at most one
// Education. The selection's prepared base reuses the Actor's finished
// derivation: a direct Test takes the Characteristic's prepared Test, a
// Skill Test resolves that Skill with the chosen Characteristic
// (skillTestFor, as the sheet does for the selected one), and an
// Education adds its bonus once. Records are found by their stable
// identifiers, never by a name. Pure: no Foundry, nothing written.

export type TestEntry =
  | { kind: "characteristic"; id: CharacteristicId }
  | { kind: "skill"; identifier: string }
  | { kind: "education"; identifier: string };

export type TestSelection = {
  entry: TestEntry;
  // The underlying Skill's identifier, or null for a direct
  // Characteristic Test.
  skill: string | null;
  characteristic: CharacteristicId;
  education: string | null;
};

// What the Actor offers a Test: its records and the latest derivation.
export type TestActorView = {
  skills: ActorSkillsSource;
  educations: ActorEducationsSource;
  derivation: Pick<
    PcDerivation,
    "tests" | "characteristics" | "load" | "collection"
  >;
  labels: DerivationLabels;
};

// Every owned Education can be tested through direct Intellect.
export const EDUCATION_FALLBACK_CHARACTERISTIC: CharacteristicId = "int";

const own = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

// The sheet's order: by name, then identifier for equal names.
function bySheetOrder<T extends { identifier: string; name: string }>(
  entries: T[],
): T[] {
  return entries.sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      (a.identifier < b.identifier ? -1 : a.identifier > b.identifier ? 1 : 0),
  );
}

export function characteristicTest(
  view: TestActorView,
  id: CharacteristicId,
): PreparedTest {
  return view.derivation.tests.characteristicTests[id];
}

function characteristicAvailable(
  view: TestActorView,
  id: CharacteristicId,
): boolean {
  return characteristicTest(view, id).value !== null;
}

// A Skill's prepared Test with any Characteristic, or null when the Actor
// has no such Skill.
export function skillTest(
  view: TestActorView,
  identifier: string,
  id: CharacteristicId,
): PreparedTest | null {
  const skill = own(view.skills, identifier);
  if (!skill) return null;
  const { tests, load, collection, characteristics } = view.derivation;
  return skillTestFor(identifier, skill, id, {
    characteristicTests: tests.characteristicTests,
    load,
    changes: collection.changes,
    scope: characteristics.scope,
    labels: view.labels,
    // A Test never reports a problem the sheet already shows.
    diagnostics: [],
  });
}

// The Characteristics a Skill can be tested with now: the ones it allows
// whose Test resolves, in its own order.
export function skillCharacteristics(
  view: TestActorView,
  identifier: string,
): CharacteristicId[] {
  const skill = own(view.skills, identifier);
  if (!skill) return [];
  return [...new Set(skill.characteristics)].filter(
    (id) => skillTest(view, identifier, id)?.value != null,
  );
}

function testableSkill(view: TestActorView, identifier: string): boolean {
  return skillCharacteristics(view, identifier).length > 0;
}

export type EducationRoute =
  | { kind: "skill"; identifier: string; name: string }
  | { kind: "characteristic"; id: CharacteristicId };

export function routeKey(
  route:
    | EducationRoute
    | { skill: string | null; characteristic: CharacteristicId },
): string {
  if ("kind" in route)
    return route.kind === "skill"
      ? `skill:${route.identifier}`
      : `characteristic:${route.id}`;
  return route.skill !== null
    ? `skill:${route.skill}`
    : `characteristic:${route.characteristic}`;
}

// The ways an Education can be tested now: each associated Skill the
// Actor owns and can test, in sheet order, then each associated
// Characteristic and direct Intellect, when they resolve.
export function educationRoutes(
  view: TestActorView,
  identifier: string,
): EducationRoute[] {
  const education = own(view.educations, identifier);
  if (!education) return [];
  const skills = bySheetOrder(
    [...new Set(education.skills.map((skill) => skill.identifier))]
      .filter((id) => testableSkill(view, id))
      .map((id) => ({ identifier: id, name: own(view.skills, id)!.name })),
  ).map(
    ({ identifier: id, name }): EducationRoute => ({
      kind: "skill",
      identifier: id,
      name,
    }),
  );
  const characteristics = [
    ...new Set([
      ...education.characteristics,
      EDUCATION_FALLBACK_CHARACTERISTIC,
    ]),
  ]
    .filter((id) => characteristicAvailable(view, id))
    .map((id): EducationRoute => ({ kind: "characteristic", id }));
  return [...skills, ...characteristics];
}

// The Characteristics the selection's underlying Test can use.
export function selectableCharacteristics(
  view: TestActorView,
  selection: Pick<TestSelection, "skill" | "characteristic" | "entry">,
): CharacteristicId[] {
  if (selection.skill !== null)
    return skillCharacteristics(view, selection.skill);
  if (selection.entry.kind === "characteristic")
    return characteristicAvailable(view, selection.entry.id)
      ? [selection.entry.id]
      : [];
  // A direct route of an Education is one Characteristic.
  return characteristicAvailable(view, selection.characteristic)
    ? [selection.characteristic]
    : [];
}

export type EducationChoice = {
  identifier: string;
  name: string;
  bonus: number;
};

// The Educations that may augment a direct Characteristic or Skill Test:
// one associated with that Characteristic or Skill, or any for direct
// Intellect. An Education entry's own Education is fixed, not a choice.
export function educationChoices(
  view: TestActorView,
  selection: Pick<TestSelection, "entry" | "skill" | "characteristic">,
): EducationChoice[] {
  if (selection.entry.kind === "education") return [];
  const applies = (education: ActorEducationsSource[string]) =>
    selection.skill !== null
      ? education.skills.some((skill) => skill.identifier === selection.skill)
      : selection.characteristic === EDUCATION_FALLBACK_CHARACTERISTIC ||
        education.characteristics.includes(selection.characteristic);
  return bySheetOrder(
    Object.entries(view.educations)
      .filter(([, education]) => applies(education))
      .map(([identifier, education]) => ({
        identifier,
        name: education.name,
        bonus: educationBonus(education),
      })),
  );
}

function skillDefault(
  view: TestActorView,
  identifier: string,
): CharacteristicId | null {
  const allowed = skillCharacteristics(view, identifier);
  const selected = own(view.skills, identifier)?.characteristic;
  return selected && allowed.includes(selected)
    ? selected
    : (allowed[0] ?? null);
}

// The selection a fresh dialog and a quick roll both start from, or null
// when the entry can't be tested now (a missing record, or nothing that
// resolves).
export function defaultSelection(
  view: TestActorView,
  entry: TestEntry,
): TestSelection | null {
  switch (entry.kind) {
    case "characteristic":
      return characteristicAvailable(view, entry.id)
        ? { entry, skill: null, characteristic: entry.id, education: null }
        : null;
    case "skill": {
      const characteristic = skillDefault(view, entry.identifier);
      return characteristic
        ? { entry, skill: entry.identifier, characteristic, education: null }
        : null;
    }
    case "education": {
      const education = own(view.educations, entry.identifier);
      if (!education) return null;
      const routes = educationRoutes(view, entry.identifier);
      // The record's own selection when it's a route that resolves, else
      // the first associated Skill, else direct Intellect.
      const selected = education.selected;
      const route =
        routes.find((r) =>
          r.kind === "skill"
            ? r.identifier === selected
            : isCharacteristicId(selected) && r.id === selected,
        ) ??
        routes.find((r) => r.kind === "skill") ??
        routes.find(
          (r) =>
            r.kind === "characteristic" &&
            r.id === EDUCATION_FALLBACK_CHARACTERISTIC,
        );
      return route ? selectionForRoute(view, entry, route) : null;
    }
  }
}

// An Education entry's selection for one route, with that route's default
// Characteristic.
export function selectionForRoute(
  view: TestActorView,
  entry: TestEntry & { kind: "education" },
  route: EducationRoute,
): TestSelection | null {
  if (route.kind === "characteristic")
    return {
      entry,
      skill: null,
      characteristic: route.id,
      education: entry.identifier,
    };
  const characteristic = skillDefault(view, route.identifier);
  return characteristic
    ? {
        entry,
        skill: route.identifier,
        characteristic,
        education: entry.identifier,
      }
    : null;
}

// Whether every part of a selection is still what the Actor offers: the
// records exist, the route and Characteristic are allowed and resolve, and
// the Education applies. Checked again on submission; a stale part is
// never replaced by another.
export function selectionValid(
  view: TestActorView,
  selection: TestSelection,
): boolean {
  const { entry } = selection;
  if (
    entry.kind === "characteristic" &&
    (selection.skill !== null || selection.characteristic !== entry.id)
  )
    return false;
  if (entry.kind === "skill" && selection.skill !== entry.identifier)
    return false;
  if (entry.kind === "education") {
    if (selection.education !== entry.identifier) return false;
    if (
      !educationRoutes(view, entry.identifier).some(
        (route) => routeKey(route) === routeKey(selection),
      )
    )
      return false;
  }
  if (
    !selectableCharacteristics(view, selection).includes(
      selection.characteristic,
    )
  )
    return false;
  if (
    entry.kind !== "education" &&
    selection.education !== null &&
    !educationChoices(view, selection).some(
      (choice) => choice.identifier === selection.education,
    )
  )
    return false;
  return true;
}

// A selection's prepared base: the target B before Difficulty, Situational
// Modifier and Mythic, its ordered Contributions, and what the rest of the
// Test needs to know about it.
export type TestBase = {
  selection: TestSelection;
  // The underlying Test's kind: a Skill Test, or a direct Characteristic
  // Test (an Education augments either).
  kind: "skill" | "characteristic";
  // The underlying Skill's name, or null for a direct Test.
  skillName: string | null;
  educationName: string | null;
  value: number;
  contributions: Contribution[];
  // The keys Conditionals are matched by, and each that applies once:
  // never part of the base; the player may choose one with a Modifier.
  noteTargets: ConditionalNoteTarget[];
  notes: TestNote[];
  characteristicModifier: number | null;
  // The selected Characteristic's Mythic rating, or null when it has none
  // (or it's zero: nothing to mitigate with).
  mythic: number | null;
};

const isMythicId = (id: CharacteristicId): id is MythicCharacteristicId =>
  (MYTHIC_CHARACTERISTIC_IDS as CharacteristicId[]).includes(id);

export function prepareTestBase(
  view: TestActorView,
  selection: TestSelection,
): TestBase | null {
  if (!selectionValid(view, selection)) return null;
  const test =
    selection.skill !== null
      ? skillTest(view, selection.skill, selection.characteristic)
      : characteristicTest(view, selection.characteristic);
  if (!test || test.value === null) return null;
  const contributions = [...test.contributions];
  let value = test.value;
  const education =
    selection.education !== null
      ? own(view.educations, selection.education)
      : undefined;
  if (education) {
    const bonus = educationBonus(education);
    contributions.push({ label: education.name, value: bonus });
    value += bonus;
  }
  const notes = testNotes(
    view.derivation.collection.conditionalNotes,
    test.noteTargets,
  );
  const prepared = view.derivation.characteristics;
  const mythic = isMythicId(selection.characteristic)
    ? (prepared.mythic[selection.characteristic]?.value ?? null)
    : null;
  return {
    selection,
    kind: selection.skill !== null ? "skill" : "characteristic",
    skillName:
      selection.skill !== null
        ? (own(view.skills, selection.skill)?.name ?? "")
        : null,
    educationName: education?.name ?? null,
    value,
    contributions,
    noteTargets: [...test.noteTargets],
    notes,
    characteristicModifier:
      prepared.characteristics[selection.characteristic].mod.value,
    mythic: mythic !== null && mythic > 0 ? mythic : null,
  };
}
