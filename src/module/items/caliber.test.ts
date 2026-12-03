import { describe, expect, it } from "vitest";
import { calibersMatch, normalizeCaliber } from "./caliber.js";

describe("normalizeCaliber", () => {
  it("ignores case and collapses whitespace", () => {
    expect(normalizeCaliber("  12   Gauge ")).toBe("12 gauge");
    expect(normalizeCaliber("Plasma")).toBe("plasma");
  });

  it("normalizes multiplication signs and the implicit mm suffix", () => {
    for (const authored of ["7.62x39mm", "7.62 × 39 mm", "7.62X39", "7.62 ✕ 39", "7.62*39mm"]) {
      expect(normalizeCaliber(authored), authored).toBe("7.62x39mm");
    }
  });

  it("keeps a single number's suffix only as authored", () => {
    expect(normalizeCaliber("9 mm")).toBe("9mm");
    expect(normalizeCaliber("9")).toBe("9");
  });
});

describe("calibersMatch", () => {
  it("matches equivalent spellings", () => {
    expect(calibersMatch("5.56x45mm", "5.56 × 45")).toBe(true);
  });

  it("infers no aliases", () => {
    expect(calibersMatch("9mm", "9x19mm")).toBe(false);
  });

  it("never matches an empty Caliber", () => {
    expect(calibersMatch("", "")).toBe(false);
    expect(calibersMatch(" ", "9mm")).toBe(false);
  });
});
