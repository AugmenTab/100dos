import { describe, expect, it } from "vitest";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { applyNumericOverride, floorResolved, minimumResolved, resolveFormula, resolvedValue } from "./numeric-override.js";

const labels = derivationLabels(PLAIN_TEXT);
const scope = new Map<string, number | null>([["str.mod", 4], ["agi.mod", null]]);
const sum = (contributions: { value: number }[]) => contributions.reduce((total, c) => total + c.value, 0);

describe("resolved values", () => {
  it("evaluate an authored formula with its source, or stay unresolved with the problem", () => {
    expect(resolveFormula("10 + @str.mod", scope, "Rifle")).toEqual({ value: 14, contributions: [{ label: "Rifle", value: 14 }], problems: [] });
    const missing = resolveFormula("@agi.mod", scope, "Rifle");
    expect(missing.value).toBeNull();
    expect(missing.problems).toEqual([{ source: "Rifle", formula: "@agi.mod", error: { kind: "unavailableReference", reference: "@agi.mod" } }]);
    // Zero is a value, not a missing one.
    expect(resolveFormula("0", scope, "Rifle")).toEqual({ value: 0, contributions: [], problems: [] });
  });

  it("apply add, scale and set, each explained so the breakdown sums to the value", () => {
    const base = resolvedValue(5, "Rifle");
    const added = applyNumericOverride(base, { type: "add", value: "3" }, "Magazine", scope, labels);
    expect(added.value).toBe(8);
    const scaled = applyNumericOverride(added, { type: "scale", value: "2" }, "AP", scope, labels);
    expect(scaled.value).toBe(16);
    expect(scaled.contributions.at(-1)).toEqual({ label: "DOS100.derivation.contribution.terms.scaled", value: 8 });
    const set = applyNumericOverride(scaled, { type: "set", value: "4" }, "Slug", scope, labels);
    expect(set.value).toBe(4);
    expect(sum(set.contributions)).toBe(4);
    expect(applyNumericOverride(base, null, "None", scope, labels)).toBe(base);
  });

  it("never substitutes an operand that can't be evaluated", () => {
    const failed = applyNumericOverride(resolvedValue(5, "Rifle"), { type: "add", value: "@agi.mod" }, "Magazine", scope, labels);
    expect(failed.value).toBeNull();
    expect(failed.problems).toHaveLength(1);
    // A later add can't resolve it; a set replaces it.
    expect(applyNumericOverride(failed, { type: "add", value: "1" }, "AP", scope, labels).value).toBeNull();
    expect(applyNumericOverride(failed, { type: "set", value: "7" }, "AP", scope, labels).value).toBe(7);
  });

  it("leave a sum or product that isn't finite unresolved, and never tidy a large value into Infinity", () => {
    const near = 1.7e308;
    const summed = applyNumericOverride(resolvedValue(near, "Rifle"), { type: "add", value: `17${"0".repeat(307)}` }, "AP", scope, labels);
    expect(summed).toMatchObject({ value: null, problems: [{ source: "AP", error: { kind: "notFinite" } }] });
    const scaled = applyNumericOverride(resolvedValue(near, "Rifle"), { type: "scale", value: "2" }, "AP", scope, labels);
    expect(scaled).toMatchObject({ value: null, problems: [{ error: { kind: "notFinite" } }] });
    // Large but finite stays exactly that.
    expect(applyNumericOverride(resolvedValue(1e300, "Rifle"), { type: "add", value: "1" }, "AP", scope, labels).value).toBe(1e300);
  });

  it("never give a finite result an infinite Contribution", () => {
    const big = `1${"0".repeat(308)}`;
    // Set from -1e308 to 1e308: the change can't be represented, so the
    // replacement is the whole breakdown.
    const set = applyNumericOverride(resolvedValue(-1e308, "Rifle"), { type: "set", value: big }, "AP", scope, labels);
    expect(set.value).toBe(1e308);
    expect(set.contributions).toEqual([{ label: labels.changes.set("AP"), value: 1e308 }]);
    expect(set.contributions.every((c) => Number.isFinite(c.value))).toBe(true);
    // An ordinary set still shows its change after what it replaced.
    expect(applyNumericOverride(resolvedValue(3, "Rifle"), { type: "set", value: "5" }, "AP", scope, labels).contributions).toEqual([
      { label: "Rifle", value: 3 },
      { label: labels.changes.set("AP"), value: 2 },
    ]);
    // Scaling 1e308 by -1 is finite, but its change isn't: diagnosed.
    const scaled = applyNumericOverride(resolvedValue(1e308, "Rifle"), { type: "scale", value: "-1" }, "AP", scope, labels);
    expect(scaled).toMatchObject({ value: null, problems: [{ source: "AP", error: { kind: "notFinite" } }] });
  });

  it("round down and apply a floor as their own Contributions", () => {
    const rounded = floorResolved(resolvedValue(2.5, "x"), labels);
    expect(rounded.value).toBe(2);
    expect(sum(rounded.contributions)).toBe(2);
    const floored = minimumResolved(resolvedValue(-3, "x"), 1, labels);
    expect(floored.value).toBe(1);
    expect(sum(floored.contributions)).toBe(1);
  });
});
