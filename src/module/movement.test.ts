import { describe, expect, it } from "vitest";
import { type MovementMode, availableMovementModes, movementModeCorrection } from "./movement.js";

const mode = { half: { formula: "" }, full: { formula: "" } };
const stored = (current: MovementMode, modes: Partial<Record<"climb" | "swim" | "fly" | "burrow", object>> = {}) => ({
  mode: current,
  climb: null,
  swim: null,
  fly: null,
  burrow: null,
  ...modes,
});

describe("movement modes", () => {
  it("lists land first, then each authored alternate mode", () => {
    expect(availableMovementModes(stored("land"))).toEqual(["land"]);
    expect(availableMovementModes(stored("land", { burrow: mode, fly: mode }))).toEqual(["land", "fly", "burrow"]);
  });

  it("returns the Actor to land when the capability of its current mode is removed", () => {
    expect(movementModeCorrection(stored("fly", { fly: mode }), { fly: null })).toBe("land");
    // Removing another mode, or touching a speed, leaves the mode alone.
    expect(movementModeCorrection(stored("fly", { fly: mode, swim: mode }), { swim: null })).toBeNull();
    expect(movementModeCorrection(stored("fly", { fly: mode }), { fly: { half: { formula: "3" } } })).toBeNull();
    expect(movementModeCorrection(stored("land"), { fly: null })).toBeNull();
  });

  it("refuses a mode the Actor doesn't have, including one removed in the same write", () => {
    expect(movementModeCorrection(stored("land"), { mode: "swim" })).toBe("land");
    expect(movementModeCorrection(stored("land", { swim: mode }), { mode: "swim" })).toBeNull();
    expect(movementModeCorrection(stored("land", { swim: mode }), { mode: "swim", swim: null })).toBe("land");
    // Adding a capability and entering it in one write is allowed.
    expect(movementModeCorrection(stored("land"), { mode: "fly", fly: mode })).toBeNull();
  });

  it("corrects stranded data on the next movement write, and ignores writes elsewhere", () => {
    expect(movementModeCorrection(stored("burrow"), { base: {} })).toBe("land");
    expect(movementModeCorrection(stored("burrow"), undefined)).toBeNull();
  });
});
