import type { CharacteristicId } from "../characteristic.js";
import type { Contribution } from "../contribution.js";
import {
  DIFFICULTIES,
  type DifficultyKey,
  type Outcome,
  type TestSequence,
  classifyRoll,
  testSequence,
} from "./rules.js";
import {
  type TestNote,
  conditionalContributions,
  contributionTotal,
  standingConditionals,
} from "./conditionals.js";
import type { TestBase, TestSelection } from "./selection.js";

// ── A resolved Test and its snapshot ────────────────────────────────────
//
// One path for the dialog's preview, a quick roll and the chat card:
// resolveTest turns a prepared base and validated modifiers into the
// labelled breakdown and every target; testResults classifies the raw
// rolls against them. The card is rendered from the snapshot alone, so
// it never looks anything up again. Pure.

export type TestChoices = {
  difficulty: DifficultyKey;
  situational: number;
  applyMythic: boolean;
  count: number;
  stackingPenalty: number;
  // The Conditionals chosen for this Test, by key (conditionals.ts).
  conditionals: readonly string[];
};

export type ResolutionLabels = {
  difficulty: (key: DifficultyKey) => string;
  situational: string;
  mythic: (id: CharacteristicId) => string;
};

export type ResolvedTest = {
  base: TestBase;
  choices: TestChoices;
  // The Mythic rating applied (0 when off or hidden).
  mythic: number;
  sequence: TestSequence;
  // The first target's ordered breakdown: the base, then Difficulty,
  // Situational Modifier, each chosen Conditional (zero included) and
  // Mythic mitigation when nonzero. Sums to the first target.
  contributions: Contribution[];
};

export function resolveTest(
  base: TestBase,
  choices: TestChoices,
  labels: ResolutionLabels,
): ResolvedTest {
  const difficulty =
    DIFFICULTIES.find((entry) => entry.key === choices.difficulty)?.value ?? 0;
  // A hidden Apply Mythic contributes nothing.
  const mythic = choices.applyMythic && base.mythic !== null ? base.mythic : 0;
  // A chosen Conditional is a Contribution of its own, not a Difficulty or
  // Situational penalty Mythic could offset.
  const conditionals = conditionalContributions(
    base.notes,
    choices.conditionals,
  );
  const sequence = testSequence(base.value + contributionTotal(conditionals), {
    difficulty,
    situational: choices.situational,
    mythic,
    count: choices.count,
    stackingPenalty: choices.stackingPenalty,
  });
  const contributions = [...base.contributions];
  if (difficulty !== 0)
    contributions.push({
      label: labels.difficulty(choices.difficulty),
      value: difficulty,
    });
  if (choices.situational !== 0)
    contributions.push({
      label: labels.situational,
      value: choices.situational,
    });
  contributions.push(...conditionals);
  if (sequence.mitigation !== 0)
    contributions.push({
      label: labels.mythic(base.selection.characteristic),
      value: sequence.mitigation,
    });
  return { base, choices, mythic, sequence, contributions };
}

export type TestResult = {
  // One-based, in rolling order.
  index: number;
  roll: number;
  target: number;
  // The cumulative stacking adjustment from the first target.
  stacking: number;
  outcome: Outcome;
  critical: boolean;
  degrees: number;
  margin: number;
  modifierFloor: boolean;
};

export function testResults(
  resolved: ResolvedTest,
  rolls: readonly number[],
): TestResult[] {
  const { targets, firstTarget } = resolved.sequence;
  if (rolls.length !== targets.length)
    throw new Error(`Expected ${targets.length} rolls, got ${rolls.length}`);
  return targets.map((target, i) => {
    const roll = rolls[i]!;
    return {
      index: i + 1,
      roll,
      target,
      stacking: target - firstTarget,
      ...classifyRoll(target, roll, resolved.base.characteristicModifier),
    };
  });
}

// Everything a Test card shows, captured when it's rolled: identity, the
// basis, notes, the breakdown, modifiers and each result. Safe to keep:
// names and authored note text only, no documents.
export type TestSnapshot = {
  version: 1;
  entry: TestSelection["entry"];
  kind: TestBase["kind"];
  characteristic: CharacteristicId;
  skill: string | null;
  skillName: string | null;
  education: string | null;
  educationName: string | null;
  characteristicModifier: number | null;
  difficulty: DifficultyKey;
  situational: number;
  mythic: number;
  step: number;
  contributions: Contribution[];
  // Every note that applied, and whether it was chosen.
  notes: (TestNote & { selected: boolean })[];
  results: TestResult[];
};

export function testSnapshot(
  resolved: ResolvedTest,
  rolls: readonly number[],
): TestSnapshot {
  const { base, choices } = resolved;
  const chosen = new Set(standingConditionals(base.notes, choices.conditionals));
  return {
    version: 1,
    entry: base.selection.entry,
    kind: base.kind,
    characteristic: base.selection.characteristic,
    skill: base.selection.skill,
    skillName: base.skillName,
    education: base.selection.education,
    educationName: base.educationName,
    characteristicModifier: base.characteristicModifier,
    difficulty: choices.difficulty,
    situational: choices.situational,
    mythic: resolved.mythic,
    step: resolved.sequence.step,
    contributions: resolved.contributions.map((c) => ({ ...c })),
    notes: base.notes.map((note) => ({
      ...note,
      selected: chosen.has(note.key),
    })),
    results: testResults(resolved, rolls),
  };
}
