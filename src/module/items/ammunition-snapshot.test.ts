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
    expect(ammunitionAbbreviation({ abbreviation: "AP" })).toBe("AP");
  });

  it("treats a missing or blank Abbreviation as S, for Standard, whatever the name", () => {
    expect(ammunitionAbbreviation({ abbreviation: "" })).toBe("S");
    expect(ammunitionAbbreviation({ abbreviation: "   " })).toBe("S");
    expect(ammunitionAbbreviation({})).toBe("S");
    expect(ammunitionAbbreviation(undefined)).toBe("S");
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

  it("compares Materials and Attack Properties as sets of identities, and a genuinely different one keeps stacks apart", () => {
    const rounds = (materials: string[], attackProperties: string[] = []) => ({ ...base, materials, attackProperties });
    expect(snapshotsEquivalent(rounds(["Silver", "Lead"]), rounds(["lead", "SILVER", "Silver"]))).toBe(true);
    expect(snapshotsEquivalent(rounds(["Silver"]), rounds(["Lead"]))).toBe(false);
    expect(snapshotsEquivalent(rounds([], ["Blessed"]), rounds([]))).toBe(false);
    // Stored before Materials existed: the same as none authored.
    const legacy: Record<string, unknown> = { ...base };
    delete legacy["materials"];
    delete legacy["attackProperties"];
    expect(snapshotsEquivalent(legacy as never, rounds([]))).toBe(true);
    expect(snapshotsEquivalent(legacy as never, rounds(["Silver"]))).toBe(false);
  });

  it("keeps Senses and Defenses, ignoring only a Sense Change's per-copy id and provenance and a Defense's criteria order", () => {
    const sense = (changeId: string, from: string, name = "Glow") => ({
      id: "s1", name, description: "", activation: "passive", vision: null, detection: [],
      changes: { computed: [{ id: changeId, enabled: true, target: "per", mode: "add", formula: "5", source: { id: from, name: from } }], conditional: [] },
    });
    expect(snapshotsEquivalent({ ...base, senses: [sense("c1", "A")] } as never, { ...base, senses: [sense("c2", "B")] } as never)).toBe(true);
    expect(snapshotsEquivalent({ ...base, senses: [sense("c1", "A")] } as never, { ...base, senses: [sense("c1", "A", "Shine")] } as never)).toBe(false);
    const defense = (all: { type: string; value: string }[], value = "0.5") => ({
      id: "d1", name: "Ward", description: "", classification: "resistance", target: "damage", rule: null, exposure: "",
      operation: { kind: "numeric", type: "scale", value, stage: "beforeDr" }, match: { all, any: [], exclude: [] }, stacking: null,
    });
    const silver = { type: "material", value: "Silver" };
    const blessed = { type: "property", value: "Blessed" };
    expect(snapshotsEquivalent({ ...base, defenses: [defense([silver, blessed])] } as never, { ...base, defenses: [defense([blessed, { type: "material", value: "silver" }])] } as never)).toBe(true);
    expect(snapshotsEquivalent({ ...base, defenses: [defense([silver])] } as never, { ...base, defenses: [defense([silver], "0.25")] } as never)).toBe(false);
  });

  it("reads a Conditional stored before Modifiers as a reminder, and tells a Modifier (zero included) apart", () => {
    const rounds = (extra: object) => ({ ...base, changes: { computed: [], conditional: [{ id: "n1", enabled: true, target: "perTests", value: "Visual", source: { id: "", name: "" }, ...extra }] } }) as never;
    expect(snapshotsEquivalent(rounds({}), rounds({ modifier: null }))).toBe(true);
    expect(snapshotsEquivalent(rounds({}), rounds({ modifier: 0 }))).toBe(false);
    expect(snapshotsEquivalent(rounds({ modifier: 10 }), rounds({ modifier: -10 }))).toBe(false);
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

  it("carries Materials, Attack Properties, Senses and Defenses through loading and unloading, independent of the source", () => {
    const original = ammo("a", "Silver Rounds", 5);
    const system = original.system as unknown as Record<string, unknown>;
    system["materials"] = ["Silver"];
    system["attackProperties"] = ["Blessed"];
    system["defenses"] = [{ id: "d1", name: "Ward" }];
    const snapshot = snap(original);
    // A later edit to the loose stack doesn't reach the loaded rounds.
    (system["materials"] as string[]).push("Lead");
    expect(snapshot.materials).toEqual(["Silver"]);
    const data = reconstructAmmunition(snapshot, 3);
    expect(data.system).toMatchObject({ materials: ["Silver"], attackProperties: ["Blessed"], senses: [], defenses: [{ id: "d1", name: "Ward" }] });
    expect(itemMatchesSnapshot(data as never, snapshot)).toBe(true);
  });
});
