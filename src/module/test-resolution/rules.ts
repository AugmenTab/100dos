// ── Test resolution rules (alpha) ───────────────────────────────────────
//
// The arithmetic of a Characteristic, Skill or Education Test once its
// prepared target is known: modifiers, Mythic mitigation, a sequence of
// repeated Tests and each roll's outcome. Numbers in, numbers out; no
// Foundry, no localization, so every rule is tested directly.
//
// With B the prepared target (including any Education), D the signed
// Difficulty, S the signed Situational Modifier, M the nonnegative Mythic
// rating that applies and P the signed Stacking Penalty:
//
//   eligiblePenalty = max(0, -D) + max(0, -S)
//   mitigation      = Apply Mythic ? min(eligiblePenalty, 10 × M) : 0
//   firstTarget     = B + D + S + mitigation
//   target(i)       = firstTarget + (i - 1) × P          for i = 1 … N
//
// Mitigation is applied once, before the sequence: it never offsets a
// stacking step, another prepared penalty, or becomes a bonus. Targets are
// never clamped.

export type DifficultyKey =
  | "trivial"
  | "elementary"
  | "simple"
  | "easy"
  | "routine"
  | "ordinary"
  | "challenging"
  | "difficult"
  | "hard"
  | "veryHard"
  | "grueling"
  | "punishing"
  | "hellish";

// From +60 down to −60 in steps of 10, in display order.
export const DIFFICULTIES: readonly { key: DifficultyKey; value: number }[] = (
  [
    "trivial",
    "elementary",
    "simple",
    "easy",
    "routine",
    "ordinary",
    "challenging",
    "difficult",
    "hard",
    "veryHard",
    "grueling",
    "punishing",
    "hellish",
  ] as const
).map((key, index) => ({ key, value: 60 - 10 * index }));

export const DEFAULT_DIFFICULTY: DifficultyKey = "challenging";

export function difficultyValue(key: string): number | null {
  return (
    DIFFICULTIES.find((difficulty) => difficulty.key === key)?.value ?? null
  );
}

export const MIN_TESTS = 1;
export const MAX_TESTS = 99;
// Situational Modifier and Stacking Penalty bounds: wide enough for any
// table ruling, narrow enough that a stray keystroke can't produce an
// absurd target.
export const MAX_MODIFIER = 999;

export type TestModifiers = {
  difficulty: number;
  situational: number;
  // The Mythic rating that applies, or 0 when Apply Mythic is off, hidden
  // or the Characteristic has none.
  mythic: number;
  count: number;
  // Ignored for a single Test.
  stackingPenalty: number;
};

export function mythicMitigation(
  difficulty: number,
  situational: number,
  mythic: number,
): number {
  const eligible = Math.max(0, -difficulty) + Math.max(0, -situational);
  return Math.min(eligible, 10 * Math.max(0, mythic));
}

export type TestSequence = {
  mitigation: number;
  firstTarget: number;
  // The applied per-Test step: the Stacking Penalty, or 0 for one Test.
  step: number;
  targets: number[];
};

export function testSequence(
  base: number,
  modifiers: TestModifiers,
): TestSequence {
  const mitigation = mythicMitigation(
    modifiers.difficulty,
    modifiers.situational,
    modifiers.mythic,
  );
  const firstTarget =
    base + modifiers.difficulty + modifiers.situational + mitigation;
  const step = modifiers.count > 1 ? modifiers.stackingPenalty : 0;
  const targets = Array.from(
    { length: modifiers.count },
    (_, index) => firstTarget + index * step,
  );
  return { mitigation, firstTarget, step, targets };
}

export type Outcome = "success" | "failure";

export type TestOutcome = {
  outcome: Outcome;
  critical: boolean;
  degrees: number;
  // Target minus roll.
  margin: number;
  // On a critical success, whether the Characteristic modifier floor set
  // the degrees (more than ordinary success would give).
  modifierFloor: boolean;
};

// One native 1d100 against a target. 01 always succeeds critically, with
// at least the selected Characteristic's prepared modifier in degrees; 100
// always fails critically. Otherwise a roll at or under the target
// succeeds. Zero degrees is a result, never rounded up.
export function classifyRoll(
  target: number,
  roll: number,
  characteristicModifier: number | null,
): TestOutcome {
  const margin = target - roll;
  if (roll === 1) {
    const ordinary = Math.floor(Math.max(0, margin) / 10);
    const floor = Math.max(0, characteristicModifier ?? 0);
    return {
      outcome: "success",
      critical: true,
      degrees: Math.max(ordinary, floor),
      margin,
      modifierFloor: floor > ordinary,
    };
  }
  if (roll === 100)
    return {
      outcome: "failure",
      critical: true,
      degrees: Math.floor(Math.max(0, -margin) / 10),
      margin,
      modifierFloor: false,
    };
  if (roll <= target)
    return {
      outcome: "success",
      critical: false,
      degrees: Math.floor(margin / 10),
      margin,
      modifierFloor: false,
    };
  return {
    outcome: "failure",
    critical: false,
    degrees: Math.floor(-margin / 10),
    margin,
    modifierFloor: false,
  };
}

// A d100 result as the table reads it: 01–09 padded, 100 as is.
export function formatRoll(roll: number): string {
  return roll < 10 ? `0${roll}` : String(roll);
}

// ── Input validation ────────────────────────────────────────────────────

export type ModifierInput = {
  difficulty: string;
  situational: string;
  applyMythic: boolean;
  count: string;
  stackingPenalty: string;
};

export type ModifierField =
  | "difficulty"
  | "situational"
  | "count"
  | "stackingPenalty";

export type ParsedModifiers =
  | {
      ok: true;
      difficulty: number;
      situational: number;
      applyMythic: boolean;
      count: number;
      stackingPenalty: number;
    }
  | { ok: false; field: ModifierField };

// A whole number written plainly (an optional sign, then digits), so
// "1e2", "0x10", "1.0" and "" never pass as integers.
function integer(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[+-]?\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  // `+ 0` turns "-0" into 0.
  return Number.isSafeInteger(value) ? value + 0 : null;
}

// Parses what the dialog's form holds. A blank Situational Modifier is 0;
// a blank Stacking Penalty is 0. The Stacking Penalty is ignored (and so
// never rejected) for a single Test.
export function parseModifiers(input: ModifierInput): ParsedModifiers {
  const difficulty = difficultyValue(input.difficulty);
  if (difficulty === null) return { ok: false, field: "difficulty" };
  const situational =
    input.situational.trim() === "" ? 0 : integer(input.situational);
  if (situational === null || Math.abs(situational) > MAX_MODIFIER)
    return { ok: false, field: "situational" };
  const count = integer(input.count);
  if (count === null || count < MIN_TESTS || count > MAX_TESTS)
    return { ok: false, field: "count" };
  let stackingPenalty = 0;
  if (count > 1) {
    const parsed =
      input.stackingPenalty.trim() === "" ? 0 : integer(input.stackingPenalty);
    if (parsed === null || parsed > 0 || parsed < -MAX_MODIFIER)
      return { ok: false, field: "stackingPenalty" };
    stackingPenalty = parsed;
  }
  return {
    ok: true,
    difficulty,
    situational,
    applyMythic: input.applyMythic,
    count,
    stackingPenalty,
  };
}
