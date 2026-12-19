import { describe, expect, it } from "vitest";
import {
  DIFFICULTIES,
  classifyRoll,
  formatRoll,
  mythicMitigation,
  parseModifiers,
  testSequence,
} from "./rules.js";

const modifiers = (
  overrides: Partial<Parameters<typeof testSequence>[1]> = {},
) => ({
  difficulty: 0,
  situational: 0,
  mythic: 0,
  count: 1,
  stackingPenalty: 0,
  ...overrides,
});

describe("Difficulty", () => {
  it("runs from Trivial +60 to Hellish −60 in steps of 10, Challenging at 0", () => {
    expect(DIFFICULTIES.map((d) => d.value)).toEqual([
      60, 50, 40, 30, 20, 10, 0, -10, -20, -30, -40, -50, -60,
    ]);
    expect(DIFFICULTIES[0]!.key).toBe("trivial");
    expect(DIFFICULTIES[6]!.key).toBe("challenging");
    expect(DIFFICULTIES[12]!.key).toBe("hellish");
  });
});

describe("testSequence", () => {
  it("isolates Mythic: B 60, D −20, S +5, M 3, P −10, N 3 is 65, 55, 45 with it and 45, 35, 25 without", () => {
    expect(
      testSequence(
        60,
        modifiers({
          difficulty: -20,
          situational: 5,
          mythic: 3,
          count: 3,
          stackingPenalty: -10,
        }),
      ).targets,
    ).toEqual([65, 55, 45]);
    expect(
      testSequence(
        60,
        modifiers({
          difficulty: -20,
          situational: 5,
          mythic: 0,
          count: 3,
          stackingPenalty: -10,
        }),
      ).targets,
    ).toEqual([45, 35, 25]);
  });

  it("caps mitigation at 10 × M when two negative inputs exceed it, and never makes a bonus", () => {
    // −30 and −20 are 50 eligible; M 2 mitigates 20.
    expect(mythicMitigation(-30, -20, 2)).toBe(20);
    expect(
      testSequence(
        50,
        modifiers({ difficulty: -30, situational: -20, mythic: 2 }),
      ).firstTarget,
    ).toBe(20);
    // Positive modifiers stay whole and leave nothing to mitigate.
    expect(mythicMitigation(20, 10, 5)).toBe(0);
    expect(
      testSequence(
        50,
        modifiers({ difficulty: 20, situational: 10, mythic: 5 }),
      ).firstTarget,
    ).toBe(80);
    // Only the negative input is eligible.
    expect(mythicMitigation(-20, 15, 5)).toBe(20);
  });

  it("gives nothing for a Characteristic without Mythic, and never offsets a stacking step", () => {
    expect(
      testSequence(40, modifiers({ difficulty: -20, mythic: 0 })).firstTarget,
    ).toBe(20);
    const { targets, mitigation } = testSequence(
      40,
      modifiers({ difficulty: 0, mythic: 5, count: 3, stackingPenalty: -20 }),
    );
    expect(mitigation).toBe(0);
    expect(targets).toEqual([40, 20, 0]);
  });

  it("ignores the Stacking Penalty for one Test, and never clamps", () => {
    expect(
      testSequence(53, modifiers({ stackingPenalty: -10 })).targets,
    ).toEqual([53]);
    expect(testSequence(53, modifiers({ stackingPenalty: -10 })).step).toBe(0);
    expect(testSequence(110, modifiers({ difficulty: 60 })).targets).toEqual([
      170,
    ]);
    expect(
      testSequence(
        10,
        modifiers({ difficulty: -60, count: 2, stackingPenalty: -10 }),
      ).targets,
    ).toEqual([-50, -60]);
  });

  it("makes nine Evasions from 84 down by 10", () => {
    expect(
      testSequence(84, modifiers({ count: 9, stackingPenalty: -10 })).targets,
    ).toEqual([84, 74, 64, 54, 44, 34, 24, 14, 4]);
  });
});

describe("classifyRoll", () => {
  it("gives the Investigation fixture 2 DoS and a margin of +21 for 32 against 53", () => {
    expect(classifyRoll(53, 32, 3)).toEqual({
      outcome: "success",
      critical: false,
      degrees: 2,
      margin: 21,
      modifierFloor: false,
    });
  });

  it("puts zero degrees and the first degree exactly at the boundaries", () => {
    expect(classifyRoll(53, 53, 3)).toMatchObject({
      outcome: "success",
      degrees: 0,
      margin: 0,
    });
    expect(classifyRoll(53, 54, 3)).toMatchObject({
      outcome: "failure",
      degrees: 0,
      margin: -1,
    });
    expect(classifyRoll(53, 43, 3)).toMatchObject({
      outcome: "success",
      degrees: 1,
    });
    expect(classifyRoll(53, 63, 3)).toMatchObject({
      outcome: "failure",
      degrees: 1,
    });
  });

  it("makes 01 a critical success with at least the Characteristic modifier, whatever the target", () => {
    expect(classifyRoll(-5, 1, 7)).toEqual({
      outcome: "success",
      critical: true,
      degrees: 7,
      margin: -6,
      modifierFloor: true,
    });
    // Ordinary degrees beat a smaller modifier.
    expect(classifyRoll(95, 1, 3)).toMatchObject({
      critical: true,
      degrees: 9,
      modifierFloor: false,
    });
    // No modifier (or a negative one) floors at zero.
    expect(classifyRoll(-5, 1, null)).toMatchObject({
      outcome: "success",
      degrees: 0,
    });
    expect(classifyRoll(-5, 1, -2)).toMatchObject({
      outcome: "success",
      degrees: 0,
    });
  });

  it("makes 100 a critical failure whatever the target", () => {
    expect(classifyRoll(120, 100, 9)).toEqual({
      outcome: "failure",
      critical: true,
      degrees: 0,
      margin: 20,
      modifierFloor: false,
    });
    expect(classifyRoll(24, 100, 9)).toMatchObject({
      outcome: "failure",
      critical: true,
      degrees: 7,
    });
  });

  it("reads ordinary rolls outside the usual target range", () => {
    expect(classifyRoll(150, 99, 0)).toMatchObject({
      outcome: "success",
      critical: false,
      degrees: 5,
    });
    expect(classifyRoll(-30, 2, 0)).toMatchObject({
      outcome: "failure",
      critical: false,
      degrees: 3,
    });
  });

  it("resolves the nine Evasions as five successes and four failures", () => {
    const targets = [84, 74, 64, 54, 44, 34, 24, 14, 4];
    const rolls = [58, 76, 64, 1, 71, 32, 100, 9, 52];
    const results = targets.map((target, i) =>
      classifyRoll(target, rolls[i]!, 7),
    );
    expect(results.filter((r) => r.outcome === "success")).toHaveLength(5);
    expect(results[3]).toMatchObject({
      outcome: "success",
      critical: true,
      degrees: 7,
    });
    expect(results[6]).toMatchObject({
      outcome: "failure",
      critical: true,
      degrees: 7,
    });
    expect(results[8]).toMatchObject({
      outcome: "failure",
      critical: false,
      degrees: 4,
    });
  });
});

describe("formatRoll", () => {
  it("pads 1–9 and leaves 100 alone", () => {
    expect([1, 9, 10, 53, 100].map(formatRoll)).toEqual([
      "01",
      "09",
      "10",
      "53",
      "100",
    ]);
  });
});

describe("parseModifiers", () => {
  const input = (
    overrides: Partial<Parameters<typeof parseModifiers>[0]> = {},
  ) => ({
    difficulty: "challenging",
    situational: "",
    applyMythic: true,
    count: "1",
    stackingPenalty: "0",
    ...overrides,
  });

  it("reads blanks as zero and accepts N 1 and 99", () => {
    expect(parseModifiers(input())).toEqual({
      ok: true,
      difficulty: 0,
      situational: 0,
      applyMythic: true,
      count: 1,
      stackingPenalty: 0,
    });
    expect(
      parseModifiers(
        input({
          count: "99",
          stackingPenalty: "-10",
          situational: "+5",
          difficulty: "hard",
        }),
      ),
    ).toEqual({
      ok: true,
      difficulty: -20,
      situational: 5,
      applyMythic: true,
      count: 99,
      stackingPenalty: -10,
    });
    expect(
      parseModifiers(input({ count: "2", stackingPenalty: "" })),
    ).toMatchObject({ ok: true, stackingPenalty: 0 });
    expect(parseModifiers(input({ situational: "-0" }))).toMatchObject({
      ok: true,
      situational: 0,
    });
  });

  it("rejects 0 and 100 Tests, fractions, non-finite and unwritten numbers", () => {
    for (const count of ["0", "100", "1.5", "", "abc", "1e1", "Infinity"])
      expect(parseModifiers(input({ count })), count).toEqual({
        ok: false,
        field: "count",
      });
    for (const situational of ["2.5", "NaN", "1e3", "1000", "-1000"])
      expect(parseModifiers(input({ situational })), situational).toEqual({
        ok: false,
        field: "situational",
      });
    expect(parseModifiers(input({ difficulty: "impossible" }))).toEqual({
      ok: false,
      field: "difficulty",
    });
  });

  it("rejects a positive or fractional step for several Tests, and ignores it for one", () => {
    expect(
      parseModifiers(input({ count: "3", stackingPenalty: "10" })),
    ).toEqual({ ok: false, field: "stackingPenalty" });
    expect(
      parseModifiers(input({ count: "3", stackingPenalty: "-2.5" })),
    ).toEqual({ ok: false, field: "stackingPenalty" });
    expect(
      parseModifiers(input({ count: "1", stackingPenalty: "10" })),
    ).toMatchObject({ ok: true, stackingPenalty: 0 });
  });
});
