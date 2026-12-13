import { describe, expect, it } from "vitest";
import { isSenseSelectionPlan, senseSelectionFailure } from "./sense-selection.js";

const visr = { itemId: "helmet", senseId: "visr", choice: "c1" };
const all = () => true;

describe("a Sense selection plan at the executor's turn", () => {
  it("clears exactly the selection found lost", () => {
    expect(senseSelectionFailure({ expected: visr, next: null }, visr, all)).toBeNull();
  });

  it("never clears a newer choice: another Sense, or the same Sense chosen again", () => {
    expect(senseSelectionFailure({ expected: visr, next: null }, { itemId: "tracker", senseId: "motion", choice: "c2" }, all)).not.toBeNull();
    expect(senseSelectionFailure({ expected: visr, next: null }, { ...visr, choice: "c2" }, all)).not.toBeNull();
    expect(senseSelectionFailure({ expected: visr, next: null }, null, all)).not.toBeNull();
  });

  it("selects only against the selection the user saw, and only a Sense selectable then", () => {
    const next = { itemId: "tracker", senseId: "motion", choice: "c3" };
    expect(senseSelectionFailure({ expected: null, next }, null, all)).toBeNull();
    expect(senseSelectionFailure({ expected: null, next }, visr, all)).not.toBeNull();
    expect(senseSelectionFailure({ expected: null, next }, null, () => false)).not.toBeNull();
  });

  it("accepts only well-formed plans from a query", () => {
    expect(isSenseSelectionPlan({ expected: visr, next: null })).toBe(true);
    expect(isSenseSelectionPlan({ expected: null, next: { itemId: "", senseId: "x", choice: "" } })).toBe(false);
    expect(isSenseSelectionPlan({ expected: visr })).toBe(false);
    expect(isSenseSelectionPlan(null)).toBe(false);
  });
});
