import { describe, expect, it } from "vitest";
import type { ChangeTarget } from "../change.js";
import { PLAIN_CHANGE_LABELS, applyChanges, changesFor } from "./changes.js";
import type { ChangeIndex, CollectedChange } from "./collect.js";
import type { Diagnostics } from "./diagnostics.js";

const change = (itemId: string, id: string, mode: "add" | "set", formula: string, target = "str"): CollectedChange => ({
  id,
  itemId,
  sourceLabel: itemId,
  enabled: true,
  target: target as ChangeTarget,
  mode,
  formula,
  source: { id: "", name: "" },
});

const apply = (changes: CollectedChange[], options: { integer?: boolean; minimum?: number; allowSet?: boolean } = {}, baseline = 40) => {
  const diagnostics: Diagnostics = [];
  const result = applyChanges({ value: baseline, contributions: [{ label: "Base", value: baseline }] }, changes, {
    scope: new Map([["str.base", 40]]),
    labels: PLAIN_CHANGE_LABELS,
    diagnostics,
    ...options,
  });
  return { ...result, diagnostics };
};

const sum = (contributions: { value: number }[]) => contributions.reduce((total, entry) => total + entry.value, 0);

describe("applyChanges", () => {
  it("sums adds in a stable order, explaining each", () => {
    const result = apply([change("b", "1", "add", "5"), change("a", "2", "add", "-3")]);
    expect(result.value).toBe(42);
    expect(result.contributions).toEqual([
      { label: "Base", value: 40 },
      { label: "a", value: -3 },
      { label: "b", value: 5 },
    ]);
  });

  it("replaces the baseline with one set, then adds", () => {
    const result = apply([change("a", "1", "add", "5"), change("b", "2", "set", "60")]);
    expect(result.value).toBe(65);
    expect(result.contributions).toEqual([
      { label: "Base", value: 40 },
      { label: "b (set)", value: 20 },
      { label: "a", value: 5 },
    ]);
    expect(sum(result.contributions)).toBe(result.value);
  });

  it("treats agreeing sets as one replacement and refuses disagreeing ones", () => {
    expect(apply([change("a", "1", "set", "50"), change("b", "1", "set", "50")]).value).toBe(50);
    const conflict = apply([change("a", "1", "set", "50"), change("b", "1", "set", "70"), change("c", "1", "add", "1")]);
    expect(conflict.value).toBe(41);
    expect(conflict.diagnostics.map((d) => d.code)).toEqual(["conflictingSets", "conflictingSets"]);
  });

  it("rounds down once at the end and floors at a minimum, each explained", () => {
    const rounded = apply([change("a", "1", "add", "@str.base / 3"), change("b", "1", "add", "0.5")], { integer: true });
    expect(rounded.value).toBe(53);
    expect(sum(rounded.contributions)).toBeCloseTo(53);
    const floored = apply([change("a", "1", "add", "-60")], { minimum: 0 });
    expect(floored.value).toBe(0);
    expect(floored.contributions.at(-1)).toEqual({ label: "Minimum", value: 20 });
  });

  it("diagnoses a failing formula and leaves it out", () => {
    const result = apply([change("a", "1", "add", "@str.value"), change("b", "1", "add", "2 +")]);
    expect(result.value).toBe(40);
    expect(result.diagnostics).toEqual([
      { code: "formulaUnavailableReference", itemId: "a", changeId: "1", target: "str", detail: "@str.value" },
      { code: "formulaSyntax", itemId: "b", changeId: "1", target: "str", detail: expect.any(String) },
    ]);
  });

  it("refuses set where the target doesn't support it", () => {
    const result = apply([change("a", "1", "set", "3")], { allowSet: false });
    expect(result.value).toBe(40);
    expect(result.diagnostics[0]).toMatchObject({ code: "unsupportedChangeMode" });
  });
});

describe("changesFor", () => {
  it("gathers several keys' Changes once each, in application order", () => {
    const shared = change("a", "1", "add", "1", "allSkills");
    const index: ChangeIndex = new Map([
      ["allSkills", [shared, change("c", "1", "add", "1", "allSkills")]],
      ["strSkills", [change("b", "1", "add", "1", "strSkills")]],
    ]);
    expect(changesFor(index, ["strSkills", "allSkills", "allSkills"]).map((entry) => entry.itemId)).toEqual(["a", "b", "c"]);
  });
});
