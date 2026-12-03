import { describe, expect, it } from "vitest";
import { ammo, loaded, snap } from "../inventory/test-fixtures.js";
import {
  coalesceSequence,
  consumeRounds,
  contentsTotals,
  emptyStorage,
  expandPattern,
  patternAt,
  pruneSnapshots,
  storageErrors,
  storageJointErrors,
  storageTypeChangeError,
  storedCount,
} from "./storage.js";

const fmj = ammo("f", "FMJ", 10, { weight: 0.01, price: 2 });
const tracer = ammo("t", "Tracer", 10, { weight: 0.02, price: 5 });

describe("sequences and patterns", () => {
  it("coalesces adjacent runs and drops empty ones", () => {
    expect(coalesceSequence([{ ammunitionId: "a", quantity: 1 }, { ammunitionId: "a", quantity: 2 }, { ammunitionId: "b", quantity: 0 }, { ammunitionId: "c", quantity: 1 }]))
      .toEqual([{ ammunitionId: "a", quantity: 3 }, { ammunitionId: "c", quantity: 1 }]);
  });

  it("indexes the pattern cycle modulo its length", () => {
    const entries = [{ ammunitionId: "a", quantity: 2 }, { ammunitionId: "b", quantity: 1 }];
    expect([0, 1, 2, 3, -1].map((i) => patternAt(entries, i))).toEqual(["a", "a", "b", "a", "b"]);
    expect(expandPattern(entries, 5)).toEqual([{ ammunitionId: "a", quantity: 2 }, { ammunitionId: "b", quantity: 1 }, { ammunitionId: "a", quantity: 2 }]);
  });

  it("advances the pattern's phase as rounds are consumed", () => {
    const storage = loaded([[fmj, 2], [tracer, 1]], [[fmj, 2], [tracer, 1]]);
    const after = consumeRounds(storage, 2);
    expect(after.sequence).toEqual([{ ammunitionId: "s-t", quantity: 1 }]);
    expect(after.pattern?.position).toBe(2);
  });

  it("prunes snapshots referenced by neither sequence nor pattern", () => {
    const storage = { ...loaded([[fmj, 1]]), ammunition: { "s-f": snap(fmj), "s-t": snap(tracer) } };
    expect(Object.keys(pruneSnapshots(storage).ammunition)).toEqual(["s-f"]);
  });
});

describe("contentsTotals", () => {
  it("sums stored rounds' unit weight and price", () => {
    const totals = contentsTotals(loaded([[fmj, 3], [tracer, 1]]));
    expect(totals.weight).toBeCloseTo(0.05);
    expect(totals.price).toBe(11);
  });

  it("gives batteries no physical contents", () => {
    expect(contentsTotals({ type: "battery", value: 50 })).toEqual({ weight: 0, feltWeight: 0, price: 0 });
  });
});

describe("validation", () => {
  it("accepts each empty storage", () => {
    for (const type of ["magazine", "belt", "tube", "battery", "tank"] as const) {
      expect(storageErrors(emptyStorage(type)), type).toEqual([]);
    }
  });

  it("rejects mixed variants and dangling references", () => {
    expect(storageErrors({ type: "battery", value: 1, sequence: [] })).not.toEqual([]);
    expect(storageErrors({ type: "tank", ammunition: null, value: 3 })).not.toEqual([]);
    expect(storageErrors({ type: "magazine", ammunition: {}, sequence: [{ ammunitionId: "x", quantity: 1 }], pattern: null })).not.toEqual([]);
  });

  it("checks capacity and Caliber against contents", () => {
    const storage = loaded([[fmj, 3]]);
    expect(storageJointErrors(storage, 3, "9 mm")).toEqual([]);
    expect(storageJointErrors(storage, 2, "9mm")).toHaveLength(1);
    expect(storageJointErrors(storage, 3, "5.56x45mm")).toHaveLength(1);
  });

  it("refuses changing a populated storage's type", () => {
    expect(storageTypeChangeError(loaded([[fmj, 1]]), emptyStorage("battery"))).not.toBeNull();
    expect(storageTypeChangeError(loaded([]), emptyStorage("battery"))).toBeNull();
    expect(storedCount(emptyStorage("tank"))).toBe(0);
  });
});
