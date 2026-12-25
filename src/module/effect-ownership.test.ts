import { describe, expect, it } from "vitest";
import { effectEnded, effectOwnership } from "./effect-ownership.js";

const own = (patch: Partial<Parameters<typeof effectOwnership>[0]> = {}) => effectOwnership({ linked: false, deleteOnExpire: false, delivered: false, ...patch });

describe("effectOwnership", () => {
  it("reads a grant as linked, whatever else it carries", () => {
    expect(own({ linked: true, deleteOnExpire: true, delivered: true })).toBe("linked");
  });

  it("reads an Effect added on purpose as permanent, and a delivered or temporary one as temporary", () => {
    expect(own()).toBe("permanent");
    expect(own({ deleteOnExpire: true })).toBe("temporary");
    // Delivered before deliveries were marked for deletion.
    expect(own({ delivered: true })).toBe("temporary");
  });
});

describe("effectEnded", () => {
  const counted = { kind: "counted" } as const;

  it("ends a temporary Effect switched off, whatever its duration", () => {
    for (const kind of ["counted", "indefinite", "treatment", "event"] as const) expect(effectEnded("temporary", { active: false }, { kind })).toBe(true);
    expect(effectEnded("temporary", { active: true }, counted)).toBe(false);
    expect(effectEnded("temporary", {}, counted)).toBe(false);
  });

  it("ends a counted one at zero remaining, not at an unknown count", () => {
    expect(effectEnded("temporary", { remaining: 0 }, counted)).toBe(true);
    expect(effectEnded("temporary", { remaining: 1 }, counted)).toBe(false);
    expect(effectEnded("temporary", { remaining: null }, counted)).toBe(false);
    // A count left over from another kind ends nothing.
    expect(effectEnded("temporary", { remaining: 0 }, { kind: "treatment" })).toBe(false);
  });

  it("never ends a permanent or linked Effect", () => {
    for (const ownership of ["permanent", "linked"] as const) {
      expect(effectEnded(ownership, { active: false }, counted)).toBe(false);
      expect(effectEnded(ownership, { remaining: 0 }, counted)).toBe(false);
    }
  });
});
