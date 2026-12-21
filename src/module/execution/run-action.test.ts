import { beforeAll, describe, expect, it } from "vitest";
import { applyDeliveries, spendStillHolds, writeOver } from "./run-action.js";
import type { Application, DeliverySource } from "./deliveries.js";
import type { UseSource } from "./use-context.js";

// The few Foundry globals these writes read.
const getProperty = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), o);
const setProperty = (o: Record<string, unknown>, path: string, value: unknown) => {
  const keys = path.split(".");
  let at = o;
  for (const k of keys.slice(0, -1)) at = (at[k] ??= {}) as Record<string, unknown>;
  at[keys.at(-1)!] = value;
};

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.foundry = { utils: { getProperty, deepClone: (v: unknown) => (v === undefined ? v : structuredClone(v)) } };
  g.game = { system: { id: "100dos" }, i18n: { localize: (k: string) => k, format: (k: string) => k } };
});

// A document whose updates land in its source, unless refused, and whose
// stored values can be replaced as a write from another client would.
function doc(source: Record<string, unknown>, refuse: "none" | "refuse" | "drop" = "none") {
  const d = {
    uuid: "Actor.a.Item.mag",
    _source: structuredClone(source),
    updates: 0,
    async update(data: Record<string, unknown>) {
      d.updates++;
      if (refuse === "refuse") return undefined;
      // "drop": accepted, but the ledger never persisted.
      for (const [k, v] of Object.entries(data)) if (!(refuse === "drop" && k.startsWith("flags."))) setProperty(d._source, k, structuredClone(v));
      return d;
    },
  };
  return d;
}

const LEDGER = "flags.100dos.spend";

describe("spending a resource", () => {
  it("lets only one of two uses that rolled against the last round spend it, and a replay of that one spend nothing", async () => {
    const mag = doc({ system: { storage: { value: 1 } } });
    const before = { "system.storage.value": 1 };
    const update = { "system.storage.value": 0 };
    // Both rolled with one round left; A reserves first.
    expect(await writeOver(mag, update, before, "A")).toEqual({ state: "written", rev: 1 });
    // B's matching "after" value is not B's payment: a conflict.
    expect(await writeOver(mag, update, before, "B")).toBe("conflict");
    // A replayed (its checkpoint failed) finds its own name: nothing written.
    expect(await writeOver(mag, update, before, "A")).toEqual({ state: "written", rev: 1 });
    expect(mag.updates).toBe(1);
    expect(getProperty(mag._source, "system.storage.value")).toBe(0);
  });

  it("serialises two uses in one client, so they never read the same state", async () => {
    const mag = doc({ system: { storage: { value: 1 } } });
    const before = { "system.storage.value": 1 };
    const update = { "system.storage.value": 0 };
    const results = await Promise.all([writeOver(mag, update, before, "A"), writeOver(mag, update, before, "B")]);
    expect(results).toEqual([{ state: "written", rev: 1 }, "conflict"]);
  });

  it("hands a spend to the use that wrote last when two clients wrote the same revision", async () => {
    const mag = doc({ system: { storage: { value: 5 } } });
    const a = await writeOver(mag, { "system.storage.value": 4 }, { "system.storage.value": 5 }, "A");
    // B, on another client, read 5 at revision 0 too and wrote after A.
    setProperty(mag._source, "system.storage.value", 4);
    setProperty(mag._source, LEDGER, { rev: 1, recent: [{ rev: 1, execution: "B" }] });
    expect([spendStillHolds(mag, "A", a), spendStillHolds(mag, "B", { state: "written", rev: 1 })]).toEqual([false, true]);
    // Retried, A finds the Magazine changed: a conflict, never a second round.
    expect(await writeOver(mag, { "system.storage.value": 4 }, { "system.storage.value": 5 }, "A")).toBe("conflict");
    // A gone Magazine doesn't hold; a spend with nothing to write always does.
    expect([spendStillHolds(null, "A", a), spendStillHolds(null, "A", { state: "written", rev: null })]).toEqual([false, true]);
  });

  it("never counts a refused or unkept update as paid", async () => {
    const item = doc({ system: { actions: { uses: { value: 4 } } } }, "refuse");
    await expect(writeOver(item, { "system.actions.uses.value": 3 }, { "system.actions.uses.value": 4 }, "A")).rejects.toThrow("refused");
    expect(getProperty(item._source, "system.actions.uses.value")).toBe(4);
    const mag = doc({ system: { storage: { value: 4 } } }, "drop");
    await expect(writeOver(mag, { "system.storage.value": 3 }, { "system.storage.value": 4 }, "A")).rejects.toThrow("wasn't kept");
  });
});

describe("delivering an Effect", () => {
  const delivery = { id: "d1", origin: "action", round: null, source: "Strike", trigger: "use", effect: { uuid: "Item.fx", name: "Dazed" }, duration: { choice: "default", amount: "", expiration: null, anchor: "user" } } as unknown as DeliverySource;
  const application: Application = { delivery, recipient: "user", event: "use" };
  const duration = { kind: "counted", unit: "round", value: 2, remaining: 2, expiration: null, event: null, formula: "" };

  function setup(made: unknown[]) {
    (globalThis as unknown as Record<string, unknown>).fromUuid = async () => ({ type: "effect", system: { duration, stackingRule: "extend" }, toObject: () => ({ _id: "fx", system: { duration } }) });
    const actor = { isOwner: true, name: "Vale", items: { filter: () => [] }, createEmbeddedDocuments: async () => made };
    return { actor, item: { uuid: "Actor.a.Item.i" }, actionId: "act", action: {} } as unknown as UseSource;
  }

  it("reports an Effect whose creation was refused as failed, never applied", async () => {
    const lines = await applyDeliveries(setup([]), [application], [], null, () => "gone", "exec");
    expect(lines.map((l) => l.state)).toEqual(["failed"]);
    const made = await applyDeliveries(setup([{ id: "new" }]), [application], [], null, () => "gone", "exec");
    expect(made.map((l) => l.state)).toEqual(["applied"]);
  });
});
