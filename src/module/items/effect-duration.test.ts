import { describe, expect, it } from "vitest";
import { type EffectDuration, durationReading } from "./effect-duration.js";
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

describe("durationReading", () => {
  it("tells unknown, zero, a formula and indefinite apart", () => {
    expect(durationReading(duration())).toEqual({ kind: "unknown", unit: "round" });
    expect(durationReading(duration({ value: 0 }))).toEqual({ kind: "counted", value: 0, unit: "round", boundary: null, remaining: false });
    expect(durationReading(duration({ formula: " 1d10 " }))).toEqual({ kind: "formula", formula: "1d10", unit: "round", boundary: null });
    expect(durationReading(duration({ kind: "indefinite", value: 3 }))).toEqual({ kind: "indefinite" });
    expect(durationReading(duration({ kind: "treatment" }))).toEqual({ kind: "treatment" });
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

  it("reads a pre-Phase 18 duration (no kind, a value and a unit) unchanged", () => {
    const legacy = { formula: "", value: 3, unit: "hour", expiration: null } as unknown as EffectDuration;
    expect(durationReading(legacy)).toEqual({ kind: "counted", value: 3, unit: "hour", boundary: null, remaining: false });
    expect(durationReading({ ...legacy, value: 0 })).toMatchObject({ kind: "counted", value: 0 });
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
