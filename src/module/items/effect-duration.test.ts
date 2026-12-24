import { describe, expect, it } from "vitest";
import { type EffectDuration, authoredDuration, durationCount, durationHint, durationReading, parseDuration, unusedFormula } from "./effect-duration.js";
import { durationText } from "../duration-text.js";

const duration = (patch: Partial<EffectDuration> = {}): EffectDuration => ({
  kind: "counted",
  formula: "",
  value: null,
  unit: "round",
  expiration: null,
  event: null,
  remaining: null,
  ...patch,
});

const text = {
  localize: (key: string) => key.replace("DOS100.effect.duration.", ""),
  format: (key: string, data: Record<string, string>) => `${key.replace("DOS100.effect.duration.", "")}(${Object.values(data).join("|")})`,
  number: (value: number) => String(value),
};

describe("the authored Duration", () => {
  it("takes a whole number, zero included, blank, or an expression the evaluator supports", () => {
    expect(parseDuration(" 3 ")).toEqual({ value: 3, formula: "" });
    expect(parseDuration("0")).toEqual({ value: 0, formula: "" });
    expect(parseDuration("  ")).toEqual({ value: null, formula: "" });
    for (const formula of ["@tou.mod + 2", "(@mythic.tou + 1) * 2", "7 / 2", "10 / (@tou.mod - 1)", "1 - @tou.mod"]) expect(parseDuration(formula), formula).toEqual({ value: null, formula });
  });

  it("refuses dice, functions, unknown references, malformed text and a negative number", () => {
    for (const text of ["1d5", "max(1, @tou.mod)", "@tou", "@perceptiveRange", "@nope.mod", "2 +", "three", "-1", "1 / 0"]) expect(parseDuration(text), text).toBeNull();
  });

  it("works a formula out in its Actor's scope, rounded down and never below 0; a number is itself", () => {
    const scope = new Map([["tou.mod", 5]]);
    expect(durationCount({ value: null, formula: "@tou.mod / 2" }, scope)).toBe(2);
    expect(durationCount({ value: null, formula: "3 - @tou.mod" }, scope)).toBe(0);
    expect(durationCount({ value: 0, formula: "@tou.mod" }, scope)).toBe(0);
    expect(durationCount({ value: null, formula: "@tou.mod" })).toBeNull();
    expect(durationCount({ value: null, formula: "" }, scope)).toBeNull();
    expect(durationCount({ value: null, formula: "1d5" }, scope)).toBeNull();
  });

  it("shows older data as it applies, naming a formula left unused and one it can't work out", () => {
    expect([authoredDuration({ value: 0, formula: "10" }), unusedFormula({ value: 0, formula: "10" })]).toEqual(["0", "10"]);
    // The same thing twice conflicts with nothing.
    expect([authoredDuration({ value: 1, formula: "1" }), unusedFormula({ value: 1, formula: "1" })]).toEqual(["1", null]);
    expect(authoredDuration({ value: null, formula: " 1d5 " })).toBe("1d5");
    const key = (value: number | null, formula: string) => durationHint({ value, formula }).key.split(".").pop();
    expect([key(3, ""), key(null, "@tou.mod"), key(null, "1d5"), key(0, "10")]).toEqual(["authoredHint", "authoredHint", "unsupportedHint", "unusedHint"]);
  });
});

describe("durationReading", () => {
  it("tells unknown, zero, a formula and indefinite apart", () => {
    expect(durationReading(duration())).toEqual({ kind: "unknown", unit: "round" });
    expect(durationReading(duration({ value: 0 }))).toEqual({ kind: "counted", value: 0, unit: "round", boundary: null, remaining: false });
    expect(durationReading(duration({ formula: " 1d10 " }))).toEqual({ kind: "formula", formula: "1d10", unit: "round", boundary: null });
    expect(durationReading(duration({ kind: "indefinite", value: 3 }))).toEqual({ kind: "indefinite" });
    expect(durationReading(duration({ kind: "treatment" }))).toEqual({ kind: "treatment" });
  });

  it("works a formula out for the owning Actor, and reads it as written where it can't", () => {
    const authored = duration({ formula: "@tou.mod + 2" });
    expect(durationReading(authored, new Map([["tou.mod", 4]]))).toEqual({ kind: "counted", value: 6, unit: "round", boundary: null, remaining: false });
    expect(durationReading(authored)).toMatchObject({ kind: "formula", formula: "@tou.mod + 2" });
    expect(durationReading(duration({ formula: "@tou.mod", remaining: 1 }), new Map([["tou.mod", 4]]))).toMatchObject({ value: 1, remaining: true });
  });

  it("reads an occurrence's remaining time over the configured value, keeping both", () => {
    const stored = duration({ formula: "1d10", value: 6, unit: "minute", remaining: 2, expiration: "endOfTurn" });
    expect(durationReading(stored)).toEqual({ kind: "counted", value: 2, unit: "minute", boundary: "endOfTurn", remaining: true });
    expect(stored).toMatchObject({ formula: "1d10", value: 6, remaining: 2 });
    expect(durationReading(duration({ value: 6, remaining: 0 }))).toMatchObject({ value: 0, remaining: true });
  });

  it("reads an event-only end with no count", () => {
    expect(durationReading(duration({ kind: "event", event: "endOfCombat", value: 4 }))).toEqual({ kind: "event", event: "endOfCombat" });
    expect(durationReading(duration({ kind: "event" }))).toEqual({ kind: "event", event: null });
  });

  it("covers every unit", () => {
    for (const unit of ["halfAction", "turn", "round", "minute", "hour", "day"] as const) {
      expect(durationReading(duration({ value: 1, unit }))).toMatchObject({ unit });
    }
  });
});

describe("durationText", () => {
  it("writes each reading", () => {
    expect(durationText(null, text)).toBe("");
    expect(durationText(durationReading(duration({ value: 0 })), text)).toBe("0 abbr.round");
    expect(durationText(durationReading(duration({ value: 2, expiration: "startOfTurn" })), text)).toBe("countedBoundary(2 abbr.round|expiration.startOfTurn)");
    expect(durationText(durationReading(duration({ formula: "1d5", unit: "day" })), text)).toBe("1d5 abbr.day");
    expect(durationText(durationReading(duration()), text)).toBe("unknown");
    expect(durationText(durationReading(duration({ kind: "indefinite" })), text)).toBe("kind.indefinite");
    expect(durationText(durationReading(duration({ kind: "treatment" })), text)).toBe("untilTreated");
    expect(durationText(durationReading(duration({ kind: "event", event: "endOfTurn" })), text)).toBe("until(event.endOfTurn)");
  });
});
