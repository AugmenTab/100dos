// Fingerprints are an indexing aid, never proof of equivalence. These
// force every definition to the same fingerprint and check nothing is
// overwritten, merged wrongly, or resolved to the wrong snapshot.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findEquivalentSnapshot, newSnapshotId, setFingerprintFunction, snapshotsEquivalent } from "../items/ammunition-snapshot.js";
import { type DiscreteStorage, pruneSnapshots } from "../items/storage.js";
import { ammunitionOptions, draftPattern, initialDraft } from "../sheets/workbench/workbench-context.js";
import type { InventoryPlan, PlanResult } from "./plan.js";
import { planRefill, planUnload } from "./planners.js";
import { ammo, loaded, magazine, snap, view } from "./test-fixtures.js";

function ok(result: PlanResult): InventoryPlan {
  if (!result.ok) throw new Error(`expected a plan, got ${result.error.reason}`);
  return result.value;
}

function namesOf(storage: DiscreteStorage): string[] {
  return storage.sequence.flatMap((run) => Array<string>(run.quantity).fill(storage.ammunition[run.ammunitionId]!.name));
}

const fmj = ammo("fmj", "Full Metal Jacket", 20);
const tracer = ammo("tr", "Tracer", 20);

beforeEach(() => setFingerprintFunction(() => "00000000"));
afterEach(() => setFingerprintFunction(null));

describe("under a forced fingerprint collision", () => {
  it("allocates distinct ids and still deduplicates genuine equivalents", () => {
    const table = { "00000000": snap(fmj) };
    expect(findEquivalentSnapshot(table, snap(tracer))).toBeNull();
    expect(newSnapshotId(table, snap(tracer))).toBe("00000000-2");
    expect(findEquivalentSnapshot(table, snap(ammo("other", "Full Metal Jacket", 3)))).toBe("00000000");
    expect(snapshotsEquivalent(snap(fmj), snap(tracer))).toBe(false);
  });

  it("refills with both definitions kept apart in sequence and pattern", () => {
    const v = view({ ammunition: [fmj, tracer], magazines: [magazine("m", loaded([]), { capacity: 6 })] });
    const plan = ok(planRefill(v, "m", [{ snapshot: snap(fmj), quantity: 2 }, { snapshot: snap(tracer), quantity: 1 }]));
    const storage = plan.updates[0]!.set["system.storage"] as DiscreteStorage;
    expect(Object.keys(storage.ammunition).sort()).toEqual(["00000000", "00000000-2"]);
    expect(namesOf(storage)).toEqual(["Full Metal Jacket", "Full Metal Jacket", "Tracer", "Full Metal Jacket", "Full Metal Jacket", "Tracer"]);
    expect(storage.pattern!.entries.map((e) => storage.ammunition[e.ammunitionId]!.name)).toEqual(["Full Metal Jacket", "Tracer"]);
  });

  it("unloads each definition into its own stack, reconstructing the missing one", () => {
    // Only FMJ has a loose stack; the Tracer rounds must not merge into it.
    const storage = loaded([[fmj, 2], [tracer, 3]]);
    const v = view({ ammunition: [fmj], magazines: [magazine("m", storage)] });
    const plan = ok(planUnload(v, "m"));
    expect(plan.updates).toContainEqual({ _id: "fmj", set: { "system.quantity": 22 } });
    expect(plan.creates).toHaveLength(1);
    expect(plan.creates[0]!.data).toMatchObject({ name: "Tracer", system: { quantity: 3 } });
  });

  it("keeps a snapshot a pattern still references when pruning", () => {
    const storage = loaded([[fmj, 2]], [[fmj, 1], [tracer, 1]]);
    expect(Object.keys(pruneSnapshots({ ...storage, sequence: [] }).ammunition).sort()).toEqual(["s-fmj", "s-tr"]);
  });

  it("gives the Workbench's choices distinct keys that resolve to the right definition", () => {
    const m = magazine("m", loaded([], [[tracer, 1]]));
    const v = view({ ammunition: [fmj, tracer], magazines: [m] });
    const options = ammunitionOptions(v, m);
    expect(new Set(options.map((o) => o.key)).size).toBe(2);
    const draft = initialDraft(m, options);
    expect(draftPattern(draft, options)!.map((entry) => entry.snapshot.name)).toEqual(["Tracer"]);
  });
});
