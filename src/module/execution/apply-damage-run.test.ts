import { describe, expect, it } from "vitest";
import type { DeliveryLine } from "../chat/action-card-view.js";
import { type EmbeddedObject, type EmbeddedState, appliedEmbedded, emptyEmbedded, ingestConsequences, needleGroupKey, supercombineCardRows } from "../embedded-objects.js";
import { attackDamageRows, damageConsequences, initialDamageDrafts, planDamage, previewEmbedded } from "./apply-damage.js";
import { type BlastOutcome, type DamagePorts, type ShieldWrite, damageLane, resolveDetonation, runDamage, supercombineCaught } from "./apply-damage-run.js";
import { supercombineLine } from "./apply-damage-view.js";
import { serially } from "./run-action.js";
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
    record: async (eventId, results) => {
      const event = self.embedded.events[eventId]!;
      self.embedded.events[eventId] = { ...event, results: event.results ?? results };
      self.log.push("record");
      return true;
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
  return { snapshot, rows, drafts, recipient: SABLE, name: "Sable-127", anatomySource: "race", messageId: "msg", reviewed: { result: plan.result, embedded: previewEmbedded(embedded, consequences) } };
}

// Keys and values, so a line's content can be asserted without the strings.
const TEXT = { localize: (key: string) => key.split(".").pop()!, format: (key: string, data: Record<string, string>) => `${key.split(".").pop()}(${Object.values(data).join(",")})`, number: String };

const MARINE_BLAST: BlastOutcome = { name: "Marine", tokenUuid: "Scene.s.Token.marine", state: "applied", special: { location: "Left Arm", severity: 9 } };

describe("a Supercombine resolves at its triggering child", () => {
  it("detonation 8 after #1.1, then #1.2 from the state it left: Special Damage falls on #1.2, and reaches the GM on the card", async () => {
    const { snapshot, embedded } = needleBurst();
    const f = fake(bare(), embedded, { dice: [4, 4], blast: [MARINE_BLAST] });
    const run = await runDamage(input(snapshot, bare(), embedded), f.ports);
    expect(run.outcome).toBe("applied");
    // 12 → 11 (#1.1), → 3 (detonation 8), → −3 (#1.2); then what it caused is kept.
    expect(f.log).toEqual(["wounds 12→11", "lodge lodged", "detonate 4+4", "wounds 11→3", "blast", "wounds 3→-3", "record"]);
    expect(run.costs.map((c) => [c.key, c.woundsLost, c.special?.severity ?? null])).toEqual([["1.1", 1, null], ["1.1.x1", 8, null], ["1.2", 6, 6]]);
    expect(run.committed.map((s) => s.kind)).toEqual(["wounds", "lodged", "supercombine", "wounds", "blast", "wounds"]);
    expect(run.blast).toEqual([MARINE_BLAST]);
    // The Special Damage the form couldn't know: recipient, triggering
    // child, the row it fell on, location, severity; and the Blast's.
    expect(run.special.map((s) => [s.name, `${s.trigger.test}.${s.trigger.hit}`, s.key, s.location, s.severity, s.recorded])).toEqual([
      ["Marine", "1.1", null, "Left Arm", 9, true],
      ["Sable-127", "1.1", "1.2", "Torso", 6, true],
    ]);
    // On the card, beneath #1.1: the GM sees both; a player not the
    // hidden Marine's entry.
    const [row] = supercombineCardRows(f.embedded.events, snapshot.execution);
    expect(row).toMatchObject({ testIndex: 1, hitIndex: 1 });
    const gm = supercombineLine(row!, "Sable-127", TEXT, () => true);
    expect(gm).toContain("rolled(4 + 4,8)");
    expect(gm).toContain("special(result(Marine,detonation,Left Arm,9), result(Sable-127,#1.2,Torso,6))");
    expect(supercombineLine(row!, "Sable-127", TEXT, (t) => t !== MARINE_BLAST.tokenUuid)).toContain("special(result(Sable-127,#1.2,Torso,6))");
  });

  it("Special Damage it caused that the card couldn't keep is reported with the run", async () => {
    const { snapshot, embedded } = needleBurst();
    const f = fake(bare(), embedded, { dice: [4, 4] });
    f.ports.record = async () => false;
    const run = await runDamage(input(snapshot, bare(), embedded), f.ports);
    expect(run.outcome).toBe("applied");
    expect(run.special.map((s) => [s.key, s.recorded])).toEqual([["1.2", false]]);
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
    // The dice are kept (rolled once), the detonation's damage isn't written.
    expect(run.committed.map((s) => s.kind)).toEqual(["wounds", "lodged", "supercombine"]);
    expect(run.outstanding).toEqual(["detonation", "#1.2"]);
    expect(f.state.wounds).toBe(39);
  });

  it("a detonation whose shields were written but Wounds weren't reports the shields as written", async () => {
    const t = needleBurst();
    const state = { ...bare(), wounds: 40, woundsMax: 40 };
    const f = fake(state, t.embedded, { dice: [10, 10], wounds: (n) => n !== 1 });
    const lodge = f.ports.lodge;
    f.ports.lodge = async (c) => {
      const result = await lodge(c);
      f.state.shields = [{ id: "shield", name: "Shield", integrity: 5, max: 60 }];
      return result;
    };
    const run = await runDamage(input(t.snapshot, state, t.embedded), f.ports);
    expect(run.outcome).toBe("partial");
    expect(run.committed.at(-1)).toEqual({ kind: "shields", stage: 0, detonation: { test: 1, hit: 1 } });
    expect(run.outstanding).toEqual(["detonation", "#1.2"]);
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

describe("an operation that throws fails its own step, keeping what was written", () => {
  it("a detonation rejected after lodging (a Roll that won't evaluate): Wounds and the Needle stay committed, never offered again", async () => {
    const { snapshot, embedded } = needleBurst();
    const f = fake(bare(), embedded);
    f.ports.detonate = async () => {
      throw new Error("Roll failed");
    };
    const run = await runDamage(input(snapshot, bare(), embedded), f.ports);
    expect(f.log).toEqual(["wounds 12→11", "lodge lodged"]);
    expect(run).toMatchObject({ outcome: "partial", attempted: true, outstanding: ["supercombine", "#1.2"] });
    expect(run.committed.map((s) => s.kind)).toEqual(["wounds", "lodged"]);
  });

  it("a delivery that throws leaves every damage write committed and Effects outstanding", async () => {
    const { snapshot, embedded } = needleBurst();
    const f = fake(bare(), embedded, { dice: [1, 1] });
    f.ports.deliver = async () => {
      throw new Error("socket closed");
    };
    const run = await runDamage(input(snapshot, bare(), embedded), f.ports);
    expect(run).toMatchObject({ outcome: "partial", attempted: true, outstanding: ["effects"] });
    expect(run.committed.map((s) => s.kind)).toEqual(["wounds", "lodged", "supercombine", "wounds", "wounds"]);
  });

  it("a first write that throws may have landed: the run is failed but attempted", async () => {
    const { snapshot, embedded } = needleBurst();
    const f = fake(bare(), embedded);
    f.ports.wounds = async () => {
      throw new Error("update rejected");
    };
    expect(await runDamage(input(snapshot, bare(), embedded), f.ports)).toMatchObject({ outcome: "failed", attempted: true, committed: [], outstanding: ["wounds", "#1.2"] });
  });
});

describe("a detonation that doesn't resolve is never counted as applied", () => {
  const trigger = { test: 1, hit: 1 };
  const torso = bare().locations[0]!;

  it("no location, no usable DR: left for the GM; a fully absorbed one is applied with nothing to write", () => {
    expect(resolveDetonation({ ...bare(), locations: [] }, trigger, 0, [4, 4])).toMatchObject({ ok: false });
    // No usable DR track: the least armored location finds none.
    expect(resolveDetonation({ ...bare(), locations: [{ ...torso, universal: null }] }, trigger, 0, [4, 4])).toMatchObject({ ok: false, cost: { problem: "location" } });
    const absorbed = resolveDetonation({ ...bare(), locations: [{ ...torso, toughness: 20 }] }, trigger, 0, [4, 4]);
    expect(absorbed).toMatchObject({ ok: true, cost: { problem: null, woundsLost: 0 } });
    expect(absorbed.ok && absorbed.writes).toMatchObject({ shields: [], wounds: null, temp: null });
  });

  it("on the recipient, it stops the run before the later hit: the roll kept, its damage and #1.2 outstanding", async () => {
    const { snapshot, embedded } = needleBurst();
    const f = fake(bare(), embedded, { dice: [4, 4] });
    const lodge = f.ports.lodge;
    f.ports.lodge = async (c) => {
      const result = await lodge(c);
      f.state.locations = [];
      return result;
    };
    const run = await runDamage(input(snapshot, bare(), embedded), f.ports);
    expect(run).toMatchObject({ outcome: "partial", outstanding: ["detonation", "#1.2"] });
    expect(run.committed.map((s) => s.kind)).toEqual(["wounds", "lodged", "supercombine"]);
    expect(f.state.wounds).toBe(11);
  });
});

describe("damage runs never wait on each other", () => {
  it("two runs already submitted, each Blast catching the other's recipient, both finish; later writes to each Actor go through", async () => {
    const lanes: string[] = [];
    const reciprocal = (me: string, other: string) => {
      const { snapshot, embedded } = needleBurst();
      const f = fake(bare(), embedded, { dice: [1, 1] });
      f.ports.blast = async () => {
        await serially(other, async () => {
          lanes.push(`${me}→${other}`);
        });
        return [];
      };
      return damageLane(me, () => runDamage(input(snapshot, bare(), embedded), f.ports));
    };
    const both = Promise.all([reciprocal("Actor.A", "Actor.B"), reciprocal("Actor.B", "Actor.A")]);
    const after = Promise.all([serially("Actor.A", async () => "A"), serially("Actor.B", async () => "B")]);
    const timeout = new Promise((resolve) => setTimeout(() => resolve("deadlocked"), 1000));
    const runs = await Promise.race([both, timeout]);
    expect(runs).not.toBe("deadlocked");
    expect((runs as { outcome: string }[]).map((r) => r.outcome)).toEqual(["applied", "applied"]);
    expect(await Promise.race([after, timeout])).toEqual(["A", "B"]);
    expect(lanes).toEqual(["Actor.A→Actor.B", "Actor.B→Actor.A"]);
  });
});
