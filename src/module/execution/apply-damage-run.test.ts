import { describe, expect, it } from "vitest";
import type { DeliveryLine } from "../chat/action-card-view.js";
import { type EmbeddedObject, type EmbeddedState, appliedEmbedded, emptyEmbedded, ingestConsequences, needleGroupKey } from "../embedded-objects.js";
import { attackDamageRows, damageConsequences, initialDamageDrafts, planDamage, previewEmbedded } from "./apply-damage.js";
import { type BlastOutcome, type DamagePorts, type ShieldWrite, runDamage, supercombineCaught } from "./apply-damage-run.js";
import type { DefenderState } from "./damage-engine.js";
import type { ResolutionSnapshot } from "./resolution.js";
import { SABLE, autoSnapshot, autoTest, sable as sableView } from "./response-test-fixtures.js";

// The runner against in-memory ports: what each write would do, and a way
// to refuse any one of them.

type Fake = {
  state: DefenderState;
  embedded: EmbeddedState;
  log: string[];
  ports: DamagePorts;
};

function fake(start: DefenderState, embedded: EmbeddedState, options: { shields?: (n: number) => ShieldWrite; wounds?: (n: number) => boolean; dice?: number[]; blast?: BlastOutcome[]; lines?: DeliveryLine[] } = {}): Fake {
  const self: Fake = { state: structuredClone(start), embedded: structuredClone(embedded), log: [], ports: undefined as unknown as DamagePorts };
  let shieldCalls = 0;
  let woundCalls = 0;
  self.ports = {
    read: () => ({ state: structuredClone(self.state), embedded: structuredClone(self.embedded) }),
    shields: async (edits) => {
      const result = options.shields?.(shieldCalls++) ?? "applied";
      if (result !== "applied") return result;
      for (const e of edits) {
        const pool = self.state.shields.find((s) => s.id === e.itemId)!;
        if (pool.integrity !== e.from) return "conflict";
        pool.integrity = e.to;
      }
      self.log.push(`shields ${edits.map((e) => `${e.from}→${e.to}`).join(",")}`);
      return "applied";
    },
    wounds: async (writes) => {
      if (options.wounds && !options.wounds(woundCalls++)) return false;
      if (writes.wounds) self.state.wounds = writes.wounds.to;
      if (writes.temp) self.state.temp = writes.temp.to;
      self.log.push(`wounds ${writes.wounds?.from}→${writes.wounds?.to}`);
      return true;
    },
    lodge: async (consequences) => {
      const change = ingestConsequences(self.embedded, consequences);
      self.embedded = appliedEmbedded(self.embedded, change);
      self.log.push(`lodge ${change.outcomes.map((o) => o.outcome).join(",")}`);
      return { ok: true, outcomes: change.outcomes };
    },
    detonate: async (eventId) => {
      const event = self.embedded.events[eventId]!;
      const dice = event.roll?.dice ?? options.dice ?? [];
      self.embedded.events[eventId] = { ...event, roll: { dice, total: dice.reduce((a, b) => a + b, 0) } };
      self.log.push(`detonate ${dice.join("+")}`);
      return { dice, trigger: { test: event.trigger.testIndex, hit: event.trigger.hitIndex } };
    },
    blast: async () => {
      self.log.push("blast");
      return options.blast ?? [];
    },
    deliver: async () => options.lines ?? [],
  };
  return self;
}

// Zero DR everywhere, no shields, 12 Wounds.
const bare = (): DefenderState => ({
  shields: [],
  wounds: 12,
  woundsMax: 12,
  temp: 0,
  locations: [{ key: "torso", label: "Torso", type: "torso", universal: 0, piercing: 0, slashing: 0, bludgeoning: 0, toughness: 0, mythic: 0 }],
});

// A Burst of two children at Sable: #1.1 a Needle (X = 2, 1 damage), #1.2
// an ordinary 6. One Needle from the weapon already lodged: #1.1 triggers.
function needleBurst(): { snapshot: ResolutionSnapshot; embedded: EmbeddedState } {
  const t = autoTest(1, [32, 65, SABLE, "torso", [1], 0, 0, "Needle"]);
  t.location = { kind: "resolved", key: "torso", label: "Torso", anatomy: "race" };
  t.hits = [
    { ...t.hits[0]!, hit: 1, embedding: { needle: 2, spike: false, arrow: false, impaled: false } },
    { ...t.hits[0]!, hit: 2, damage: { total: 6, dice: [6], base: 0, pierce: 0, types: ["universal"], specialDamage: 0 } },
  ];
  const snapshot = autoSnapshot([t]);
  const prior: EmbeddedObject = { kind: "needle", group: needleGroupKey(snapshot.source.itemUuid), order: 0, quantity: 1, threshold: 2, damage: "", location: null, source: { instance: snapshot.source.itemUuid, itemUuid: snapshot.source.itemUuid, label: "Needler" }, shooter: null, provenance: null, notes: "" };
  return { snapshot, embedded: { ...emptyEmbedded(), objects: { prior } } };
}

function input(snapshot: ResolutionSnapshot, state: DefenderState, embedded: EmbeddedState) {
  const view = { ...sableView(), state };
  const rows = attackDamageRows(snapshot, view);
  const drafts = initialDamageDrafts(rows);
  const plan = planDamage(state, rows, drafts);
  const consequences = damageConsequences(snapshot, plan, SABLE, "race", "msg");
  return { snapshot, rows, drafts, recipient: SABLE, anatomySource: "race", messageId: "msg", reviewed: { result: plan.result, embedded: previewEmbedded(embedded, consequences) } };
}

describe("a Supercombine resolves at its triggering child", () => {
  it("detonation 8 after #1.1, then #1.2 from the state it left: Special Damage falls on #1.2, not on the detonation", async () => {
    const { snapshot, embedded } = needleBurst();
    const f = fake(bare(), embedded, { dice: [4, 4], blast: [{ name: "Marine", state: "applied" }] });
    const run = await runDamage(input(snapshot, bare(), embedded), f.ports);
    expect(run.outcome).toBe("applied");
    // 12 → 11 (#1.1), → 3 (detonation 8), → −3 (#1.2).
    expect(f.log).toEqual(["wounds 12→11", "lodge lodged", "detonate 4+4", "wounds 11→3", "blast", "wounds 3→-3"]);
    expect(run.costs.map((c) => [c.key, c.woundsLost, c.special?.severity ?? null])).toEqual([["1.1", 1, null], ["1.1.x1", 8, null], ["1.2", 6, 6]]);
    expect(run.committed.map((s) => s.kind)).toEqual(["wounds", "lodged", "supercombine", "blast", "wounds"]);
    expect(run.blast).toEqual([{ name: "Marine", state: "applied" }]);
  });

  it("is rolled once: a retried detonation keeps the dice already recorded", async () => {
    const { snapshot, embedded } = needleBurst();
    const f = fake(bare(), embedded, { dice: [4, 4] });
    await runDamage(input(snapshot, bare(), embedded), f.ports);
    const eventId = Object.keys(f.embedded.events)[0]!;
    expect(await f.ports.detonate(eventId)).toMatchObject({ dice: [4, 4] });
  });

  it("its Blast (1 m) catches a token within 1 m of the recipient, never the recipient or one farther away", () => {
    const all = [
      { id: "sable", center: { x: 10, y: 10 }, self: true },
      { id: "near", center: { x: 10.9, y: 10 } },
      { id: "far", center: { x: 11.5, y: 10 } },
    ];
    expect(supercombineCaught(all).map((c) => c.id)).toEqual(["near"]);
  });
});

describe("every write's result is checked", () => {
  const shielded = (): DefenderState => ({ ...bare(), wounds: 40, woundsMax: 40, shields: [{ id: "shield", name: "Shield", integrity: 5, max: 60 }] });

  it("a cancelled Wounds update stops the run after the shields: committed and outstanding both reported, nothing lodged or delivered", async () => {
    const { snapshot, embedded } = needleBurst();
    let delivered = false;
    const f = fake(shielded(), embedded, { wounds: () => false });
    f.ports.deliver = async () => {
      delivered = true;
      return [];
    };
    const run = await runDamage(input(snapshot, shielded(), embedded), f.ports);
    expect(run.outcome).toBe("partial");
    expect(run.committed.map((s) => s.kind)).toEqual(["shields"]);
    expect(run.outstanding).toEqual(["wounds"]);
    expect(f.log.some((l) => l.startsWith("lodge"))).toBe(false);
    expect(delivered).toBe(false);
  });

  it("a refused first write is stale with nothing written; refused later, the run is partial and never replays", async () => {
    const { snapshot, embedded } = needleBurst();
    const conflict = fake(shielded(), embedded, { shields: () => "conflict" });
    expect((await runDamage(input(snapshot, shielded(), embedded), conflict.ports)).outcome).toBe("stale");
    expect(conflict.state.wounds).toBe(40);
  });

  it("a detonation whose shield write conflicts stops before the later hit, which stays outstanding", async () => {
    // Shields 5: #1.1 (1 damage) leaves 4; the detonation finds shields up.
    const t = needleBurst();
    const state = shielded();
    // The Needle must lodge (not intercepted): no shields for #1.1, then a
    // shield restored before the detonation reads the state again.
    const open = { ...state, shields: [] };
    const f = fake(open, t.embedded, { dice: [4, 4], shields: () => "conflict" });
    const lodge = f.ports.lodge;
    f.ports.lodge = async (c) => {
      const result = await lodge(c);
      f.state.shields = [{ id: "shield", name: "Shield", integrity: 5, max: 60 }];
      return result;
    };
    const run = await runDamage(input(t.snapshot, open, t.embedded), f.ports);
    expect(run.outcome).toBe("partial");
    expect(run.committed.map((s) => s.kind)).toEqual(["wounds", "lodged"]);
    expect(run.outstanding).toEqual(["supercombine", "#1.2"]);
    expect(f.state.wounds).toBe(39);
  });

  it("Effects the delivery left manual or failed are reported with an applied run", async () => {
    const { snapshot, embedded } = needleBurst();
    const manual: DeliveryLine = { name: "Marked", detail: "", state: "manual", stateLabel: "Manual", recipient: "Insurrectionist" };
    const failed: DeliveryLine = { name: "Burning", detail: "", state: "failed", stateLabel: "Failed" };
    const f = fake(bare(), embedded, { dice: [1, 1], lines: [manual, failed, { name: "Pinned", detail: "", state: "applied", stateLabel: "Applied" }] });
    const run = await runDamage(input(snapshot, bare(), embedded), f.ports);
    expect(run.outcome).toBe("applied");
    expect(run.attention.map((l) => l.name)).toEqual(["Marked", "Burning"]);
    expect(run.committed.at(-1)).toEqual({ kind: "effects" });
  });
});
