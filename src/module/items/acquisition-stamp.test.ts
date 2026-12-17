import { describe, expect, it } from "vitest";
import { ACQUISITION_STAMP_DEFAULT_COST, acquisitionStampContext, isAcquisitionStampType, stampCost } from "./acquisition-stamp.js";

describe("Acquisition Stamps", () => {
  it("are Language and Faction Training", () => {
    expect(isAcquisitionStampType("language")).toBe(true);
    expect(isAcquisitionStampType("factionTraining")).toBe(true);
    expect(isAcquisitionStampType("skill")).toBe(false);
  });

  it("default a Language to the standard price and a Faction Training to no price", () => {
    expect(ACQUISITION_STAMP_DEFAULT_COST).toEqual({ language: 150, factionTraining: 0 });
  });

  it("read the authored cost, zero included, and fall back to the default when malformed", () => {
    expect(stampCost("language", { xpCost: 0 })).toBe(0);
    expect(stampCost("factionTraining", { xpCost: 75 })).toBe(75);
    expect(stampCost("language", {})).toBe(150);
    expect(stampCost("language", { xpCost: -1 })).toBe(150);
    expect(stampCost("factionTraining", { xpCost: 2.5 })).toBe(0);
  });

  it("give the editor its type label and hint", () => {
    const context = acquisitionStampContext({ name: "Sangheili", img: "x.svg", type: "language", system: { xpCost: 100 } }, "s");
    expect(context).toMatchObject({ xpCost: 100, typeLabelKey: "TYPES.Item.language", hintKey: "DOS100.acquisitionStamp.hint.language" });
  });
});
