import { describe, expect, it } from "vitest";
import type { PreparedSense } from "./derivation/senses.js";
import { applyCanvasSenses, canvasSenses, foundryDetectionMode } from "./sense-canvas.js";

const unlimited = { formula: null, value: null } as const;
const metres = (value: number) => ({ formula: String(value), value });
const failed = { formula: "@nothing", value: null, unavailable: true } as const;

function sense(id: string, overrides: Partial<PreparedSense> = {}): PreparedSense {
  return { itemId: "i", sourceLabel: "Item", id, name: id, description: "", activation: "passive", effective: true, vision: null, detection: [], computedChanges: 0, conditionalNotes: 0, ...overrides };
}

type Resolution = PreparedSense["detection"][number]["resolution"];
const detect = (mode: "general" | "tremor" | "invisibility", obstruction: "respectWalls" | "ignoreWalls", range: PreparedSense["detection"][number]["range"], resolution: Resolution = "full") => ({ id: `${mode}-${obstruction}`, mode, obstruction, resolution, range });

describe("foundryDetectionMode", () => {
  it("maps each supported behaviour to Foundry 14's detection mode, and the unsupported one to none", () => {
    expect(foundryDetectionMode("general", "respectWalls")).toBe("seeAll");
    expect(foundryDetectionMode("general", "ignoreWalls")).toBe("senseAll");
    expect(foundryDetectionMode("invisibility", "respectWalls")).toBe("seeInvisibility");
    expect(foundryDetectionMode("invisibility", "ignoreWalls")).toBe("senseInvisibility");
    expect(foundryDetectionMode("tremor", "ignoreWalls")).toBe("feelTremor");
    expect(foundryDetectionMode("tremor", "respectWalls")).toBeNull();
  });
});

describe("canvasSenses", () => {
  it("asks nothing of a descriptive or ineffective Sense", () => {
    expect(canvasSenses([sense("smell"), sense("echo", { effective: false, detection: [detect("general", "respectWalls", metres(10))] })])).toEqual({ vision: null, detection: {} });
  });

  it("gives null ranges unlimited reach, and never applies an unavailable range", () => {
    const result = canvasSenses([
      sense("a", { detection: [detect("general", "ignoreWalls", unlimited), detect("tremor", "ignoreWalls", failed)] }),
      sense("b", { vision: { mode: "darkvision", range: failed } }),
    ]);
    expect(result).toEqual({ vision: null, detection: { senseAll: Infinity } });
  });

  it("prefers the selected Sense's vision, and takes each detection mode's longest range", () => {
    const result = canvasSenses([
      sense("dark", { vision: { mode: "darkvision", range: metres(20) }, detection: [detect("general", "respectWalls", metres(5))] }),
      sense("amp", { activation: "selectable", vision: { mode: "lightAmplification", range: unlimited }, detection: [detect("general", "respectWalls", metres(12))] }),
    ]);
    expect(result).toEqual({ vision: { mode: "lightAmplification", range: null }, detection: { seeAll: 12 } });
  });

  it("applies only resolutions a token can show (full detail, position); presence and silhouette stay descriptive", () => {
    const result = canvasSenses([
      sense("a", { detection: [detect("general", "respectWalls", metres(10), "position"), detect("general", "ignoreWalls", metres(10), "presence")] }),
      sense("b", { detection: [detect("invisibility", "respectWalls", metres(10), "silhouette"), detect("tremor", "ignoreWalls", metres(8), "full")] }),
    ]);
    expect(result.detection).toEqual({ seeAll: 10, feelTremor: 8 });
  });
});

describe("applyCanvasSenses", () => {
  // A mode the token disables by hand stays disabled (only widened).
  it("sets the prepared vision mode and radius, adds detection modes, and widens ones the token has", () => {
    const token = { sight: { range: Infinity, visionMode: "basic" }, detectionModes: { seeAll: { enabled: false, range: 3 } } as Record<string, { enabled?: boolean; range?: number | null }> };
    applyCanvasSenses(token, { vision: { mode: "darkvision", range: 18 }, detection: { seeAll: 10, feelTremor: Infinity } });
    expect(token.sight).toEqual({ range: 18, visionMode: "darkvision" });
    expect(token.detectionModes).toEqual({ seeAll: { enabled: false, range: 10 }, feelTremor: { enabled: true, range: Infinity } });
  });

  it("leaves the token's own vision radius when a vision Sense has no range, and changes nothing without Senses", () => {
    const token = { sight: { range: 30, visionMode: "basic" }, detectionModes: {} };
    applyCanvasSenses(token, { vision: { mode: "darkvision", range: null }, detection: {} });
    expect(token.sight).toEqual({ range: 30, visionMode: "darkvision" });
    const plain = { sight: { range: 30, visionMode: "basic" }, detectionModes: {} };
    applyCanvasSenses(plain, { vision: null, detection: {} });
    expect(plain).toEqual({ sight: { range: 30, visionMode: "basic" }, detectionModes: {} });
  });
});
