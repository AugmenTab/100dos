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

  it("ignores per-copy Change and grant row ids and Change provenance, nothing deeper", () => {
    const change = (id: string, from: string) => ({ id, enabled: true, target: "x", mode: "add", formula: "1", source: { id: from, name: from } });
    const grant = (id: string, nested: string) => ({ id, kind: "child", type: "trait", name: "Incendiary", img: "", system: { rule: { id: nested } } });
    const a = { ...base, changes: { computed: [change("c1", "Stack A")], conditional: [] }, grants: [grant("g1", "burn")] } as never;
    const b = { ...base, changes: { computed: [change("c2", "Stack B")], conditional: [] }, grants: [grant("g2", "burn")] } as never;
    expect(snapshotsEquivalent(a, b)).toBe(true);
    // An `id` inside authored granted content is meaningful.
    expect(snapshotsEquivalent(a, { ...(b as object), grants: [grant("g2", "freeze")] } as never)).toBe(false);
  });

  it("keeps nested authored overrides, including id-named fields", () => {
    const rule = (id: string) => ({ ...base, attackOverrides: { specialRules: [{ id, value: "2" }] } }) as never;
    expect(snapshotsEquivalent(rule("acid"), rule("acid"))).toBe(true);
    expect(snapshotsEquivalent(rule("acid"), rule("blast"))).toBe(false);
    expect(snapshotsEquivalent(base, { ...base, attackOverrides: { pierce: { type: "add", value: "2" } } }, )).toBe(false);
  });

  it("compares Caliber normalized", () => {
    expect(snapshotsEquivalent({ ...base, caliber: "9 mm" }, { ...base, caliber: "9mm" })).toBe(true);
    expect(snapshotsEquivalent({ ...base, caliber: "9mm" }, { ...base, caliber: "10mm" })).toBe(false);
  });

  it("treats damage types as a set but Change order as significant", () => {
    const damage = (types: string[]) => ({ ...base, attackOverrides: { damageTypes: types } }) as never;
    expect(snapshotsEquivalent(damage(["fire", "kinetic"]), damage(["kinetic", "fire", "fire"]))).toBe(true);
    const ordered = (formulas: string[]) =>
      ({ ...base, changes: { computed: formulas.map((formula, i) => ({ id: `c${i}`, enabled: true, target: "x", mode: "add", formula, source: { id: "", name: "" } })), conditional: [] } }) as never;
    expect(snapshotsEquivalent(ordered(["1", "2"]), ordered(["2", "1"]))).toBe(false);
  });

  it("keeps an authored property the projection doesn't know yet", () => {
    expect(snapshotsEquivalent({ ...base, modifications: ["hollow"] } as never, { ...base, modifications: ["match"] } as never)).toBe(false);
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
