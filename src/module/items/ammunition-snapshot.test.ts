import { describe, expect, it } from "vitest";
import { ammo, snap } from "../inventory/test-fixtures.js";
import {
  ammunitionAbbreviation,
  findEquivalentSnapshot,
  itemMatchesSnapshot,
  reconstructAmmunition,
  snapshotFingerprint,
  snapshotsEquivalent,
} from "./ammunition-snapshot.js";

describe("ammunitionAbbreviation", () => {
  it("prefers the authored abbreviation", () => {
    expect(ammunitionAbbreviation({ name: "Armor Piercing", abbreviation: "AP" })).toBe("AP");
  });

  it("falls back to up to three initials, then ?", () => {
    expect(ammunitionAbbreviation({ name: "full metal jacket round" })).toBe("FMJ");
    expect(ammunitionAbbreviation({ name: "[Sim 0] Tracer" })).toBe("S0T");
    expect(ammunitionAbbreviation({ name: "(armor-piercing)" })).toBe("A");
    expect(ammunitionAbbreviation({ name: "" })).toBe("?");
    expect(ammunitionAbbreviation(undefined)).toBe("?");
  });
});

describe("snapshot equivalence", () => {
  const base = snap(ammo("a", "Tracer", 5));

  it("ignores inventory state like quantity and document id", () => {
    expect(snapshotsEquivalent(base, snap(ammo("b", "Tracer", 99)))).toBe(true);
    expect(snapshotFingerprint(base)).toBe(snapshotFingerprint(snap(ammo("b", "Tracer", 99))));
  });

  it("treats tag order as insignificant", () => {
    expect(snapshotsEquivalent({ ...base, tags: ["a", "b"] }, { ...base, tags: ["b", "a", "a"] })).toBe(true);
  });

  it("distinguishes any authored difference", () => {
    expect(snapshotsEquivalent(base, { ...base, name: "Tracer II" })).toBe(false);
    expect(snapshotsEquivalent(base, { ...base, price: { base: 2 } })).toBe(false);
    expect(snapshotsEquivalent(base, { ...base, attackOverrides: { pierce: { type: "add", value: "2" } } })).toBe(false);
  });

  it("finds an equivalent entry in a snapshot table", () => {
    expect(findEquivalentSnapshot({ x: { ...base, name: "Other" }, y: base }, base)).toBe("y");
    expect(findEquivalentSnapshot({}, base)).toBeNull();
  });
});

describe("reconstructAmmunition", () => {
  it("round-trips a snapshot back to an equivalent stack", () => {
    const original = ammo("a", "Tracer", 5, { abbreviation: "T", weight: 0.02, price: 3 });
    const data = reconstructAmmunition(snap(original), 7);
    expect(data).toMatchObject({ name: "Tracer", type: "ammunition", system: { quantity: 7 } });
    expect(itemMatchesSnapshot(data as never, snap(original))).toBe(true);
  });
});
