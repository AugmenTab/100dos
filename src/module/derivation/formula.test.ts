import { describe, expect, it } from "vitest";
import { KNOWN_REFERENCES, evaluateFormula } from "./formula.js";

const scope = new Map<string, number | null>([
  ["str.value", 45],
  ["str.mod", 4],
  ["tou.mod", 5],
  ["mythic.tou", 2],
  ["mythic.str", null],
]);

const value = (formula: string) => {
  const result = evaluateFormula(formula, scope);
  return result.ok ? result.value : result.errors;
};

describe("evaluateFormula", () => {
  it("evaluates literals, signs, precedence and parentheses", () => {
    expect(value("5")).toBe(5);
    expect(value("-5")).toBe(-5);
    expect(value("+ 2.5")).toBe(2.5);
    expect(value(".5 * 4")).toBe(2);
    expect(value("2 + 3 * 4")).toBe(14);
    expect(value("(2 + 3) * 4")).toBe(20);
    expect(value("10 / 4")).toBe(2.5);
    expect(value("--3")).toBe(3);
    expect(value("8 - 2 - 1")).toBe(5);
  });

  it("reads documented references from the scope", () => {
    expect(value("@str.value / 2 + 5")).toBe(27.5);
    expect(value("2 * (@tou.mod + @mythic.tou)")).toBe(14);
  });

  it("refuses an undocumented path, and a documented one the stage hasn't resolved", () => {
    expect(value("@characteristics.agi.value")).toEqual({ kind: "unknownReference", reference: "@characteristics.agi.value" });
    expect(value("@agi.value")).toEqual({ kind: "unavailableReference", reference: "@agi.value" });
    expect(value("@mythic.str + 1")).toEqual({ kind: "unavailableReference", reference: "@mythic.str" });
  });

  it("refuses bad syntax, empty text, division by zero and non-finite results", () => {
    expect(value("")).toEqual({ kind: "empty" });
    expect(value("   ")).toEqual({ kind: "empty" });
    expect(value("2 +")).toMatchObject({ kind: "syntax" });
    expect(value("(2")).toMatchObject({ kind: "syntax" });
    expect(value("2)")).toMatchObject({ kind: "syntax" });
    expect(value("2 3")).toMatchObject({ kind: "syntax" });
    expect(value("1d10")).toMatchObject({ kind: "syntax" });
    expect(value("Math.random()")).toMatchObject({ kind: "syntax" });
    expect(value("4 / (2 - 2)")).toEqual({ kind: "divisionByZero" });
    expect(value("9".repeat(400))).toEqual({ kind: "notFinite" });
  });

  it("documents every Characteristic's base, value and modifier, and the three Mythic values", () => {
    expect(KNOWN_REFERENCES.has("ldr.base")).toBe(true);
    expect(KNOWN_REFERENCES.has("cha.mod")).toBe(true);
    expect(KNOWN_REFERENCES.has("mythic.agi")).toBe(true);
    expect(KNOWN_REFERENCES.has("mythic.int")).toBe(false);
  });
});

describe("what an Effect's authored length asks for", () => {
  // The Flashbang's own: neither dice nor a clamp is arithmetic, so an
  // Effect keeps its formula as text for the table (effect-duration.ts).
  it("reads neither functions nor dice, and reads the target's own reference", () => {
    const scope = new Map([["tou.mod", 3]]);
    for (const formula of ["max(1, 1D5 - @tou.mod)", "max(1, 4)", "1D5 - @tou.mod"]) expect(evaluateFormula(formula, scope)).toMatchObject({ ok: false, errors: { kind: "syntax" } });
    expect(evaluateFormula("5 - @tou.mod", scope)).toMatchObject({ ok: true, value: 2 });
  });
});
