import { describe, expect, it } from "vitest";
import { type EffectDuration, authorDuration, authoredDuration, durationReading, unusedFormula } from "./effect-duration.js";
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
  const blank = { value: null, formula: "" };

  it("stores a whole number, zero included, as the count, and blank as unknown", () => {
    expect(authorDuration(" 3 ", blank)).toEqual({ value: 3, formula: "" });
    expect(authorDuration("0", blank)).toEqual({ value: 0, formula: "" });
    expect(authorDuration("  ", { value: 3, formula: "" })).toEqual(blank);
  });

  it("keeps any formula as written: dice, functions, references and prose", () => {
    for (const formula of ["max(1, 1D5 - @tou.mod)", "1d10", "2D5 + 1", "@tou.mod + 2", "until the smoke clears"]) {
      expect(authorDuration(formula, blank), formula).toEqual({ value: null, formula });
      expect(authoredDuration({ value: null, formula })).toBe(formula);
    }
  });

  it("refuses a number that isn't a count", () => {
    for (const text of ["-1", "1.5", ".5", "99999999999999999999"]) expect(authorDuration(text, blank), text).toBeNull();
  });

  it("replaces only what the field shows: an older formula beside a number outlives an edit of the number", () => {
    const both = { value: 0, formula: "10" };
    expect([authoredDuration(both), unusedFormula(both)]).toEqual(["0", "10"]);
    expect(authorDuration("4", both)).toEqual({ value: 4, formula: "10" });
    expect(authorDuration("", both)).toEqual({ value: null, formula: "10" });
    expect(authorDuration("1D5", both)).toEqual({ value: null, formula: "1D5" });
    // A formula the field was showing is what a number replaces.
    expect(authorDuration("4", { value: null, formula: "1D5" })).toEqual({ value: 4, formula: "" });
    // The same thing twice conflicts with nothing.
    expect(unusedFormula({ value: 1, formula: "1" })).toBeNull();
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

  it("reads a formula as written, whatever it holds", () => {
    for (const formula of ["max(1, 1D5 - @tou.mod)", "@tou.mod + 2", "10"]) expect(durationReading(duration({ formula }))).toEqual({ kind: "formula", formula, unit: "round", boundary: null });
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
