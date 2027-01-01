import { beforeAll, describe, expect, it } from "vitest";
import { applyDeliveries, objectsToThrow, releasable, spendBasis, spendFor, spendStillHolds } from "./run-action.js";
import { type SpendWrite, commitSpend } from "./spend-commit.js";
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

// A spend from the Item, as its Actor's executor makes it.
async function writeOver(item: ReturnType<typeof doc>, update: Record<string, unknown>, before: Record<string, unknown>, execution: string, since = 0): Promise<SpendWrite> {
  const actor = { id: "a", isOwner: true, type: "test", items: { get: () => item } } as unknown as Actor;
  const result = await commitSpend(actor, { itemId: "it", update, before, execution, since });
  if (!result.ok) throw new Error(`${result.error.reason}: ${result.error.detail}`);
  return result.value;
}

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

  it("takes one Actor's spends in turn, so two never read the same state", async () => {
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

  // A use's source, with an Action charge pool and a Magazine, whose
  // prepared and stored values move together as a write would move them.
  function use(rounds: number, charges: number) {
    const system = { storage: { type: "cell", value: rounds } };
    const mag = Object.assign(doc({ system }), { id: "mag", type: "magazine", name: "Cell", system: structuredClone(system) });
    const itemSystem = { actions: { uses: { per: "unlimited", value: 0 }, items: { act: { uses: { value: charges } } } }, ammunition: { type: "cell", magazineId: "mag" } };
    const item = Object.assign(doc({ system: itemSystem }), { name: "Lance", system: structuredClone(itemSystem) });
    const items = new Map<string, unknown>([["mag", mag]]);
    const action = { type: "rangedAttack", uses: { per: "day", value: charges, itemCost: { value: 0, formula: "", perAttack: false }, actionCost: { value: 0, formula: "1", perAttack: false } } };
    const source = { actionId: "act", action, item, actor: { items: { get: (id: string) => items.get(id) } } } as unknown as UseSource;
    return { source, mag, item, items, action };
  }

  it("spends from what a use was validated against, so a use spent while another's dice rolled is a conflict", async () => {
    const { source, mag, items } = use(1, 4);
    // Both validated against the last round, before their dice.
    const basisA = spendBasis(source);
    const basisB = spendBasis(source);
    const a = spendFor(basisA, { tests: 1, succeeded: 1 }, 1, false);
    expect(await writeOver(mag, a.magazine!.update, a.magazine!.before, "A")).toEqual({ state: "written", rev: 1 });
    mag.system.storage.value = 0;
    // Meanwhile a reload puts another Magazine in the Weapon.
    items.set("mag2", { id: "mag2", type: "magazine", name: "Fresh", system: { storage: { type: "cell", value: 10 } } });
    (source.item.system as { ammunition: { magazineId: string } }).ammunition.magazineId = "mag2";
    // B's roll comes back late: its round is the one A already fired, from
    // the Magazine it was validated against.
    const b = spendFor(basisB, { tests: 1, succeeded: 1 }, 1, false);
    expect(b.magazine).toMatchObject({ id: "mag", before: { "system.storage.value": 1 }, update: { "system.storage.value": 0 } });
    expect(await writeOver(mag, b.magazine!.update, b.magazine!.before, "B")).toBe("conflict");
    expect(mag.updates).toBe(1);
  });

  // The fixture's cost is authored as the sheet writes it, in its formula.
  it("does the same for a charge spent while another use rolled", async () => {
    const { source, item, action } = use(0, 4);
    const basis = spendBasis(source);
    // Another use spends a charge before this one's dice come back.
    setProperty(item._source, "system.actions.items.act.uses.value", 3);
    action.uses.value = 3;
    const spend = spendFor(basis, { tests: 1, succeeded: 1 }, 0, false);
    expect([spend.item, spend.itemBefore]).toEqual([{ "system.actions.items.act.uses.value": 3 }, { "system.actions.items.act.uses.value": 4, "system.stacking.type": undefined, "system.stacking.quantity": undefined }]);
    expect(await writeOver(item, spend.item, spend.itemBefore, "B")).toBe("conflict");
    expect(item.updates).toBe(0);
  });

  it("takes one from a stack when an object is released, whatever the Test, and nothing when none is", async () => {
    const system = { stacking: { type: "stack", quantity: 1 }, carried: true, equipped: true, actions: { uses: { per: "unlimited", value: 0 }, items: {} }, ammunition: { type: "none" } };
    const item = Object.assign(doc({ system }), { name: "Knives", system: structuredClone(system) });
    const free = { value: 0, formula: "", perAttack: false };
    const source = { actionId: "act", action: { type: "thrownAttack", uses: { per: "unlimited", value: 0, itemCost: free, actionCost: free } }, item, actor: { items: { get: () => undefined } } } as unknown as UseSource;
    expect(releasable(source)).toBe(true);
    const [a, b] = [spendBasis(source), spendBasis(source)];
    expect(spendFor(a, { tests: 1, succeeded: 1 }, 0, false).item).toEqual({});
    const hit = spendFor(a, { tests: 1, succeeded: 1 }, 0, true);
    const miss = spendFor(b, { tests: 1, succeeded: 0 }, 0, true);
    // The stack stays carried and equipped: only its quantity changes here.
    for (const spend of [hit, miss]) expect(spend).toMatchObject({ item: { "system.stacking.quantity": 0 }, itemBefore: { "system.stacking.quantity": 1 }, lines: [{ label: "Knives", text: "1 → 0" }] });
    expect(Object.keys(hit.item)).toEqual(["system.stacking.quantity"]);
    // Both rolled with the last one in hand: only one of them had it.
    expect(await writeOver(item, hit.item, hit.itemBefore, "A")).toEqual({ state: "written", rev: 1 });
    expect(await writeOver(item, miss.item, miss.itemBefore, "B")).toBe("conflict");
    expect(getProperty(item._source, "system.stacking.quantity")).toBe(0);
    item.system.stacking.quantity = 0;
    expect(releasable(source)).toBe(false);
  });

  it("counts the object thrown among those an Item cost paid in objects names, on one line", () => {
    const free = { value: 0, formula: "", perAttack: false };
    const flares = (quantity: number, cost: string, onFailure: object = {}) => {
      const system = { stacking: { type: "stack", quantity }, carried: false, equipped: false, actions: { uses: { per: "single" }, items: {} } };
      const item = Object.assign(doc({ system }), { name: "Flares", type: "gear", system: structuredClone(system) });
      return { actionId: "act", action: { type: "thrownAttack", ...onFailure, uses: { per: "unlimited", value: 0, itemCost: { value: 0, formula: cost, perAttack: false }, actionCost: free } }, item, actor: { items: { get: () => undefined } } } as unknown as UseSource;
    };
    const spent = (cost: string) => {
      const source = flares(6, cost);
      const { item, lines } = spendFor(spendBasis(source), { tests: 1, succeeded: 1 }, 0, true);
      return [item["system.stacking.quantity"], lines.map((line) => `${line.label} ${line.text}`), objectsToThrow(source, 1)];
    };
    expect(spent("3")).toEqual([3, ["Flares 6 → 3"], 3]);
    expect(spent("1")).toEqual([5, ["Flares 6 → 5"], 1]);
    // Free, it still leaves the stack. Gear needn't be carried to be thrown.
    expect(spent("0")).toEqual([5, ["Flares 6 → 5"], 1]);
    expect(releasable(flares(1, "1"))).toBe(true);
    // Paid but not thrown (dropped first): the charge alone.
    expect(spendFor(spendBasis(flares(6, "3")), { tests: 1, succeeded: 1 }, 0, false).item).toEqual({ "system.stacking.quantity": 3 });
  });

  it("still releases an individual object out of hand, and only while it is carried", () => {
    const system = { stacking: { type: "individual" }, carried: true, equipped: true, actions: { uses: { per: "unlimited", value: 0 }, items: {} }, ammunition: { type: "none" } };
    const item = Object.assign(doc({ system }), { name: "Spear", system: structuredClone(system) });
    const free = { value: 0, formula: "", perAttack: false };
    const source = { actionId: "act", action: { type: "thrownAttack", uses: { per: "unlimited", value: 0, itemCost: free, actionCost: free } }, item, actor: { items: { get: () => undefined } } } as unknown as UseSource;
    expect(releasable(source)).toBe(true);
    expect(spendFor(spendBasis(source), { tests: 1, succeeded: 0 }, 0, true).item).toEqual({ "system.carried": false, "system.equipped": false });
    item.system.carried = false;
    expect(releasable(source)).toBe(false);
  });

  it("never counts a refused or unkept update as paid", async () => {
    const item = doc({ system: { actions: { uses: { value: 4 } } } }, "refuse");
    await expect(writeOver(item, { "system.actions.uses.value": 3 }, { "system.actions.uses.value": 4 }, "A")).rejects.toThrow("rejected");
    expect(getProperty(item._source, "system.actions.uses.value")).toBe(4);
    const mag = doc({ system: { storage: { value: 4 } } }, "drop");
    await expect(writeOver(mag, { "system.storage.value": 3 }, { "system.storage.value": 4 }, "A")).rejects.toThrow("rejected");
  });

  const stack = (quantity: number, value = 5) => doc({ system: { stacking: { type: "stack", quantity }, equipped: true, actions: { uses: { value } } } });
  const count = (item: ReturnType<typeof doc>) => getProperty(item._source, "system.stacking.quantity");
  const basis = (quantity: number) => ({ "system.stacking.type": "stack", "system.stacking.quantity": quantity });

  it("takes a throw's objects from however many there are now, says how many, and spends nothing when it is sent again", async () => {
    const thrown = (item: ReturnType<typeof doc>, execution: string, cost = 1) => writeOver(item, { "system.stacking.quantity": 6 - cost }, basis(6), execution);
    // Someone's + or − landed while the dice were in the air.
    for (const [now, left] of [[7, 6], [5, 4]] as const) {
      const item = stack(now);
      const written = await thrown(item, "A");
      expect(written).toEqual({ state: "written", rev: 1, quantity: [now, left] });
      expect(count(item)).toBe(left);
      // The answer was lost: the same one, with nothing more written.
      expect(await thrown(item, "A")).toEqual(written);
      expect([item.updates, count(item)]).toEqual([1, left]);
    }
    // As it was rolled: nothing to correct on the card.
    expect(await thrown(stack(6), "A")).toEqual({ state: "written", rev: 1 });
    // Too few left for what it costs, or no longer a stack: a conflict.
    const few = stack(2);
    expect(await thrown(few, "A", 3)).toBe("conflict");
    const single = doc({ system: { stacking: { type: "individual" } } });
    expect(await thrown(single, "A")).toBe("conflict");
    expect([few.updates, single.updates]).toEqual([0, 0]);
  });

  it("never spends again when sent again after many other changes: paid while its name is kept, unknown once it may have dropped out", async () => {
    const thrown = (item: ReturnType<typeof doc>) => writeOver(item, { "system.stacking.quantity": 5 }, basis(6), "A", 200);
    for (const [edits, outcome] of [[63, { state: "written", rev: 201 }], [64, "unknown"]] as const) {
      const item = stack(6);
      setProperty(item._source, LEDGER, { rev: 200, recent: Array.from({ length: 64 }, (_, i) => ({ rev: 137 + i, execution: `old${i}` })) });
      expect(await thrown(item)).toEqual({ state: "written", rev: 201 });
      for (let i = 0; i < edits; i++) {
        const now = count(item) as number;
        await writeOver(item, { "system.stacking.quantity": now + (i % 2 ? -1 : 1) }, basis(now), `edit${i}`, 201 + i);
      }
      const [left, updates] = [count(item), item.updates];
      expect(await thrown(item)).toEqual(outcome);
      expect([count(item), item.updates]).toEqual([left, updates]);
    }
  });

  it("records the ledger's revision with what a use is validated against", () => {
    const { source, item, mag } = use(3, 4);
    setProperty(item._source, LEDGER, { rev: 7, recent: [] });
    setProperty(mag._source, LEDGER, { rev: 9, recent: [] });
    const spend = spendFor(spendBasis(source), { tests: 1, succeeded: 1 }, 1, false);
    expect([spend.itemRev, spend.magazine!.rev]).toEqual([7, 9]);
  });

  it("refuses charges rolled for one object once the stack holds another number, though the charges are the same", async () => {
    const item = stack(2);
    expect(await writeOver(item, { "system.actions.uses.value": 4 }, { ...basis(1), "system.actions.uses.value": 5 }, "A")).toBe("conflict");
    expect(item.updates).toBe(0);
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

  // An Actor that keeps what it is given, and the Effects a row can name.
  function bearer(authored: object = duration, stackingRule = "replace", tou = 0) {
    type Kept = { name: string; system: Record<string, unknown>; flags: Record<string, unknown>; getFlag(s: string, k: string): unknown; update(d: Record<string, unknown>): Promise<unknown> };
    const kept: Kept[] = [];
    const keep = (data: { name: string; system: Record<string, unknown>; flags: Record<string, unknown> }): Kept => {
      const item: Kept = {
        ...structuredClone(data),
        getFlag: (scope, key) => getProperty(item.flags, `${scope}.${key}`),
        update: async (changes) => {
          for (const [k, v] of Object.entries(changes)) setProperty(item as unknown as Record<string, unknown>, k, structuredClone(v));
          return item;
        },
      };
      kept.push(item);
      return item;
    };
    (globalThis as unknown as Record<string, unknown>).fromUuid = async (uuid: string) => {
      const system = { duration: authored, stackingRule, changes: uuid };
      return { type: "effect", system, toObject: () => ({ _id: "fx", name: uuid, system }) };
    };
    const actor = { isOwner: true, name: "Vale", derivation: { characteristics: { scope: new Map([["tou.mod", tou]]) } }, items: { filter: (f: (i: Kept) => boolean) => kept.filter(f) }, createEmbeddedDocuments: async (_: string, all: Parameters<typeof keep>[0][]) => all.map(keep) };
    const deliver = async (effect: string, execution: string, from = "i", row = "d1") =>
      (await applyDeliveries({ actor, item: { uuid: `Actor.a.Item.${from}` }, actionId: "act", action: {} } as unknown as UseSource, [{ ...application, delivery: { ...delivery, id: row, effect: { uuid: effect, name: effect } } as DeliverySource }], [], null, () => "gone", execution)).map((l) => l.state);
    return { kept, keep, deliver, names: () => kept.map((i) => [i.name, i.system["changes"], (i.getFlag("100dos", "delivered") as { effectUuid?: string }).effectUuid]) };
  }

  it("leaves one Effect alone when its delivery row comes to name another, and replaces the same one whatever delivers it", async () => {
    const { kept, deliver, names } = bearer();
    expect(await deliver("Item.a", "1")).toEqual(["applied"]);
    const first = structuredClone({ system: kept[0]!.system, flags: kept[0]!.flags });
    expect(await deliver("Item.b", "2")).toEqual(["applied"]);
    expect(names()).toEqual([["Item.a", "Item.a", "Item.a"], ["Item.b", "Item.b", "Item.b"]]);
    expect({ system: kept[0]!.system, flags: kept[0]!.flags }).toEqual(first);
    // From another Item's own row: the same Effect, still one.
    expect(await deliver("Item.a", "3", "other", "d9")).toEqual(["applied"]);
    expect(names()).toHaveLength(2);
    expect(kept[0]!.getFlag("100dos", "delivered")).toMatchObject({ sourceUuid: "Actor.a.Item.other", deliveryId: "d9" });
  });

  it("extends by what a Duration formula comes to on the recipient", async () => {
    const formula = { ...duration, formula: "@tou.mod + 2", value: null, remaining: null };
    const { kept, deliver } = bearer(formula, "extend", 4);
    await deliver("Item.a", "1");
    expect(kept.map((i) => i.system["duration"])).toEqual([formula]);
    await deliver("Item.a", "2");
    expect(kept.map((i) => i.system["duration"])).toEqual([{ ...formula, remaining: 12 }]);
  });

  it("knows a record older than the Effect's identity by its delivery row", async () => {
    const { keep, deliver, names } = bearer();
    keep({ name: "Item.a", system: { duration, changes: "Item.a" }, flags: { "100dos": { delivered: { key: "Actor.a.Item.i.act.d1" } } } });
    expect(await deliver("Item.a", "1")).toEqual(["applied"]);
    expect(names()).toEqual([["Item.a", "Item.a", "Item.a"]]);
  });
});
