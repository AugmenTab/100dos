import { describe, expect, it } from "vitest";
import { type EffectDuration, authorDuration, authoredDuration, durationCount, durationReading, unusedFormula } from "./effect-duration.js";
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
    expect(authorDuration(" 3 ")).toEqual({ value: 3, formula: "" });
    expect(authorDuration("0")).toEqual({ value: 0, formula: "" });
    expect(authorDuration("  ")).toEqual(blank);
  });

  it("keeps any formula as written: dice, functions, references and prose", () => {
    for (const formula of ["max(1, 1D5 - @tou.mod)", "1d10", "2D5 + 1", "@tou.mod + 2", "until the smoke clears"]) {
      expect(authorDuration(formula), formula).toEqual({ value: null, formula });
      expect(authoredDuration({ value: null, formula })).toBe(formula);
    }
  });

  it("refuses a number that isn't a count", () => {
    for (const text of ["-1", "1.5", ".5", "99999999999999999999"]) expect(authorDuration(text), text).toBeNull();
  });

  it("replaces the whole Duration, so an unused older formula is named and never comes to apply by itself", () => {
    const both = { value: 0, formula: "10" };
    expect([authoredDuration(both), unusedFormula(both)]).toEqual(["0", "10"]);
    // The same thing twice conflicts with nothing.
    expect(unusedFormula({ value: 1, formula: "1" })).toBeNull();
    // Cleared, changed or switched: only what was entered is left.
    for (const [text, stored] of [["", blank], ["4", { value: 4, formula: "" }], ["1D5", { value: null, formula: "1D5" }]] as const) {
      const authored = authorDuration(text)!;
      expect(authored, text).toEqual(stored);
      expect([authoredDuration(authored), unusedFormula(authored)]).toEqual([text, null]);
    }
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

  it("calculates a formula for its Actor, rounded down and never below 0, and reads dice and functions as written", () => {
    const tou = new Map([["tou.mod", 5]]);
    expect(durationReading(duration({ formula: "@tou.mod + 2" }), tou)).toEqual({ kind: "counted", value: 7, unit: "round", boundary: null, remaining: false });
    expect(["@tou.mod / 2", "3 - @tou.mod", "10"].map((formula) => durationCount({ value: null, formula }, tou))).toEqual([2, 0, 10]);
    // A number applies over an unused formula, and what remains over both.
    expect(durationCount({ value: 0, formula: "@tou.mod" }, tou)).toBe(0);
    expect(durationReading(duration({ formula: "@tou.mod", remaining: 1 }), tou)).toMatchObject({ value: 1, remaining: true });
    for (const formula of ["max(1, 1D5 - @tou.mod)", "1d10", "@tou"]) expect(durationReading(duration({ formula }), tou), formula).toEqual({ kind: "formula", formula, unit: "round", boundary: null });
    // On an Item no Actor has, there is no Toughness to read.
    expect(durationReading(duration({ formula: "@tou.mod + 2" }))).toMatchObject({ kind: "formula", formula: "@tou.mod + 2" });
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
