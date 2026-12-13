import { describe, expect, it } from "vitest";
import { addIdentity, hasIdentity, identityErrors, identityKey, identitySet, normalizeIdentities, removeIdentity, sameIdentities } from "./identity.js";

describe("identityKey", () => {
  it("ignores case, spacing and separators, and reads a camelCase Status id as words", () => {
    expect(identityKey("  Silver ")).toBe("silver");
    expect(identityKey("SILVER")).toBe("silver");
    expect(identityKey("Mind  Control")).toBe("mind control");
    expect(identityKey("mind-control")).toBe("mind control");
    expect(identityKey("mindControl")).toBe("mind control");
    expect(identityKey("bleedingOut")).toBe(identityKey("Bleeding Out"));
    expect(identityKey("   ")).toBe("");
  });
});

describe("identity collections", () => {
  it("normalizes as authored: tidied, blanks dropped, the first spelling of a repeat kept", () => {
    expect(normalizeIdentities([" Cold  Iron ", "", "silver", "Silver", "cold-iron", "Magical"])).toEqual(["Cold Iron", "silver", "Magical"]);
  });

  it("compares as sets: order, repeats and spelling variants are no difference; another identity is", () => {
    expect(sameIdentities(["Silver", "Magical"], ["magical", "SILVER", "silver"])).toBe(true);
    expect(sameIdentities(["Silver"], ["Silver", "Blessed"])).toBe(false);
    expect(sameIdentities([], [])).toBe(true);
    expect(identitySet(["b", "A", "a"])).toEqual(["a", "b"]);
  });

  it("adds without repeating, removes every spelling, and tests membership by identity", () => {
    expect(addIdentity(["Silver"], "silver")).toEqual(["Silver"]);
    expect(addIdentity(["Silver"], "Relic")).toEqual(["Silver", "Relic"]);
    expect(removeIdentity(["Silver", "Relic"], "SILVER")).toEqual(["Relic"]);
    expect(hasIdentity(["Cold Iron"], "cold-iron")).toBe(true);
    expect(hasIdentity(["Cold Iron"], "")).toBe(false);
  });

  it("refuses stored blanks and repeats", () => {
    expect(identityErrors(["Silver", "Relic"], "m")).toEqual([]);
    expect(identityErrors(["Silver", " "], "m")).toHaveLength(1);
    expect(identityErrors(["Silver", "silver"], "m")).toHaveLength(1);
    expect(identityErrors("Silver", "m")).toHaveLength(1);
  });
});
