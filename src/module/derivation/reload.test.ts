import { describe, expect, it } from "vitest";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { prepareReload } from "./reload.js";

const labels = derivationLabels(PLAIN_TEXT);
const scope = (agi: number | null, wfr: number | null) => new Map<string, number | null>([["agi.mod", agi], ["wfr.mod", wfr], ["str.mod", 3]]);
const sum = (contributions: { value: number }[]) => contributions.reduce((total, c) => total + c.value, 0);
const time = (base: string) => ({ type: "time" as const, base });

describe("Reload Time", () => {
  it("subtracts half the AGI and WFR modifiers, counted separately", () => {
    // 6 − floor(5/2) − floor(3/2) = 6 − 2 − 1.
    const reload = prepareReload(time("6"), "Rifle", null, scope(5, 3), labels);
    expect(reload).toMatchObject({ type: "time", value: 3 });
    if (reload.type !== "time") throw new Error();
    expect(sum(reload.contributions)).toBe(3);
    expect(reload.contributions.map((c) => c.label)).toEqual([
      "DOS100.derivation.contribution.base",
      "DOS100.derivation.contribution.terms.halfAgilityModifierReload",
      "DOS100.derivation.contribution.terms.halfWarfareRangeModifierReload",
    ]);
  });

  it("counts the modifiers separately, not combined", () => {
    // Separately: floor(3/2) + floor(3/2) = 2; combined would be 3.
    expect(prepareReload(time("6"), "Rifle", null, scope(3, 3), labels)).toMatchObject({ value: 4 });
  });

  it("applies the installed Magazine's override before the reductions", () => {
    const drum = { name: "Drum", reloadTimeOverride: { type: "add" as const, value: "2" } };
    expect(prepareReload(time("4"), "Rifle", drum, scope(0, 0), labels)).toMatchObject({ value: 6 });
    const quick = { name: "Quick", reloadTimeOverride: { type: "scale" as const, value: "0.5" } };
    expect(prepareReload(time("5"), "Rifle", quick, scope(0, 0), labels)).toMatchObject({ value: 2 });
    const fixed = { name: "Clip", reloadTimeOverride: { type: "set" as const, value: "1" } };
    expect(prepareReload(time("9"), "Rifle", fixed, scope(0, 0), labels)).toMatchObject({ value: 1 });
  });

  it("rounds down and never goes below one Half Action", () => {
    const quick = { name: "Quick", reloadTimeOverride: { type: "scale" as const, value: "0.5" } };
    const reload = prepareReload(time("5"), "Rifle", quick, scope(0, 0), labels);
    if (reload.type !== "time") throw new Error();
    expect(sum(reload.contributions)).toBe(2);
    const fast = prepareReload(time("2"), "Rifle", null, scope(8, 8), labels);
    expect(fast).toMatchObject({ value: 1 });
    if (fast.type !== "time") throw new Error();
    expect(sum(fast.contributions)).toBe(1);
  });

  it("keeps missing or invalid formulas and unavailable modifiers unavailable", () => {
    expect(prepareReload(time(""), "Rifle", null, scope(4, 4), labels)).toMatchObject({ value: null, problems: [{ error: { kind: "empty" } }] });
    expect(prepareReload(time("2 +"), "Rifle", null, scope(4, 4), labels)).toMatchObject({ value: null, problems: [{ error: { kind: "syntax" } }] });
    expect(prepareReload(time("4"), "Rifle", null, scope(null, 4), labels)).toMatchObject({ value: null });
    const broken = { name: "Drum", reloadTimeOverride: { type: "add" as const, value: "@nope" } };
    expect(prepareReload(time("4"), "Rifle", broken, scope(0, 0), labels)).toMatchObject({ value: null, problems: [{ source: "Drum" }] });
    expect(prepareReload(time("2 + @str.mod"), "Rifle", null, scope(0, 0), labels)).toMatchObject({ value: 5 });
  });

  it("is absent on a Weapon with no Reload Time", () => {
    expect(prepareReload(null, "Sword", null, scope(4, 4), labels)).toEqual({ type: "none" });
  });
});

describe("Single Loading", () => {
  const single = { type: "singleLoading" as const };

  it("loads one round per two combined modifiers, odd totals rounded down", () => {
    expect(prepareReload(single, "Shotgun", null, scope(3, 2), labels)).toMatchObject({ type: "singleLoading", value: 2 });
    expect(prepareReload(single, "Shotgun", null, scope(1, 0), labels)).toMatchObject({ value: 0 });
  });

  it("is zero at worst and four at most", () => {
    expect(prepareReload(single, "Shotgun", null, scope(-3, -2), labels)).toMatchObject({ value: 0 });
    const capped = prepareReload(single, "Shotgun", null, scope(7, 6), labels);
    expect(capped).toMatchObject({ value: 4 });
    if (capped.type !== "singleLoading") throw new Error();
    expect(sum(capped.contributions)).toBe(4);
  });

  it("ignores Magazine overrides, a time's, and stays unavailable without a modifier", () => {
    const drum = { name: "Drum", reloadTimeOverride: { type: "add" as const, value: "2" } };
    expect(prepareReload(single, "Shotgun", drum, scope(2, 2), labels)).toMatchObject({ value: 2 });
    expect(prepareReload(single, "Shotgun", null, scope(2, null), labels)).toMatchObject({ value: null });
  });
});
