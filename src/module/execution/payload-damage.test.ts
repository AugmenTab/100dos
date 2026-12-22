import { describe, expect, it, vi } from "vitest";
import type { DefenderState } from "./damage-engine.js";
import type { NamedAttempt } from "./named-response.js";
import { type PayloadDraft, type PayloadPorts, initialPayloadDraft, payloadEvents, planPayload, resetPayloadDraft, rolledDamage, runPayloadDamage } from "./payload-damage.js";
import { payloadDamageView } from "./payload-damage-view.js";
import type { ResolutionSnapshot, RolledPayload } from "./resolution.js";

const payload: RolledPayload = { state: "rolled", kind: "damage", formula: "2D10", original: null, total: 17, dice: [9, 8], die: "d10", base: 0, pierce: 3, types: [], specialDamage: 0 };
// DR 6 on the Torso: Armor 1, TOU Mod 5.
const torso = { key: "torso", label: "Torso", type: "torso", universal: 6, piercing: 6, slashing: 6, bludgeoning: 6, toughness: 5, mythic: 0 };
const state = (patch: Partial<DefenderState> = {}): DefenderState => ({ shields: [{ id: "s", name: "Harness", integrity: 6, max: 60 }], wounds: 43, woundsMax: 43, temp: 3, locations: [torso], ...patch });
const draft = (patch: Partial<PayloadDraft> = {}): PayloadDraft => ({ ...initialPayloadDraft(payload, true), ...patch });
const pools = (s: DefenderState) => [s.shields.reduce((sum, x) => sum + x.integrity, 0), s.temp, s.wounds];
const after = (d: Partial<PayloadDraft>, s = state(), p = payload) => pools(planPayload(s, p, draft(d)).result.end);
const located = { mode: "location" as const, location: "torso" };

describe("damage nothing aimed", () => {
  it("Direct passes shields and DR and takes Temporary Wounds first; Location resolves like a hit", () => {
    expect(after({})).toEqual([6, 0, 29]);
    expect(after(located)).toEqual([0, 0, 41]);
    // Pierce never counts in Direct, corrected in Location or not.
    expect(after({ pierce: "99" })).toEqual([6, 0, 29]);
    expect(after({ damage: "60" })).toEqual([6, 0, -14]);
    // No shields: Pierce 3 leaves 3 of the 6 DR.
    expect(after(located, state({ shields: [] }))).toEqual([0, 0, 32]);
    expect(after({ ...located, damage: "4" })).toEqual([2, 3, 43]);
    expect(after({ ...located, damage: "9" })).toEqual([0, 3, 43]);
  });

  it("Direct has no location and no Special Damage, even from a maximum die; Location keeps the dice as rolled", () => {
    const maxed = { ...payload, dice: [10, 7] };
    const cost = (d: Partial<PayloadDraft>) => planPayload(state({ shields: [] }), maxed, draft(d)).result.costs[0]!;
    expect([cost({}).special, cost({}).location]).toEqual([null, null]);
    expect(cost({ ...located, damage: "12" }).special).toMatchObject({ natural: true, severity: 12 });
  });

  it("applies the payload's own Special Rules at a location, and Nonlethal either way", () => {
    const ruled = (id: string) => ({ ...payload, rules: [{ id, value: null }] });
    // Penetrating: 3 Pierce to the shield, then 17 into the 3 left.
    expect(after(located, state(), ruled("penetrating"))).toEqual([0, 0, 38]);
    expect(after({ damage: "60" }, state(), ruled("nonlethal"))).toEqual([6, 0, 0]);
  });

  it("blocks what it can't place, without falling back to Direct or guessing the Torso", () => {
    const problem = (d: Partial<PayloadDraft>, s = state()) => planPayload(s, payload, draft(d));
    expect([problem({ mode: "location" }).problem, problem(located, state({ locations: [] })).problem, problem(located, state({ locations: [{ ...torso, universal: null }] })).problem]).toEqual(["location", "anatomy", "unprotected"]);
    expect([problem({ include: false }).problem, problem({ damage: "1.5" }).problem, problem({ ...located, pierce: "-1" }).problem]).toEqual(["excluded", "damage", "pierce"]);
    expect(pools(problem({ mode: "location" }).result.end)).toEqual([6, 3, 43]);
  });

  it("confirms damage only when Wounds were lost, and never a hit", () => {
    const events = (d: Partial<PayloadDraft>) => payloadEvents(planPayload(state(), payload, draft(d)), "T.sable");
    expect(events({})).toEqual([{ kind: "damage", test: 1, hit: 1, target: "T.sable", round: null }]);
    expect([events({ ...located, damage: "4" }), events({ include: false }), events({ damage: "0" })]).toEqual([[], [], []]);
  });

  it("is offered for a damage roll that happened, and resets to its frozen figures", () => {
    const of = (p: ResolutionSnapshot["payload"]) => rolledDamage({ payload: p } as ResolutionSnapshot);
    expect([of(payload)?.total, of({ ...payload, kind: "healing" }), of({ state: "withheld", kind: "damage" }), of(null), of(undefined)]).toEqual([17, null, null, null, null]);
    expect(resetPayloadDraft(draft({ ...located, damage: "2", pierce: "9" }), payload)).toEqual(draft(located));
  });
});

describe("the form", () => {
  const text = { localize: (key: string) => key.split(".").at(-1)!, format: (key: string, data: Record<string, unknown> = {}) => `${key.split(".").at(-1)}:${Object.values(data).join(" ")}`, number: String };
  const ref = (name: string) => ({ key: name, ref: { tokenUuid: name, actorUuid: name, name } });
  const snapshot = { source: { actionName: "Dread Voice" } } as ResolutionSnapshot;
  const view = (patch: object = {}) => payloadDamageView({ snapshot, payload, attempt: null, candidates: [ref("Sable-127")], chosen: "Sable-127", state: state(), draft: draft(), ...patch }, text);

  it("shows every pool before and after, why it is included, and the arithmetic", () => {
    expect(view()).toMatchObject({
      assumption: "noResponse",
      context: "Dread Voice · Sable-127",
      recipients: null,
      pools: [{ before: 6, after: 6, change: "noChange" }, { before: 3, after: 0, change: "loss:3" }, { before: 43, after: 29, change: "loss:14" }],
      include: { checked: true, label: "include:noResponse" },
      location: null,
      lines: [["damage", "17"], ["bypass", "bypassed"], ["temp", "3"], ["wounds", "14"]],
      canApply: true,
    });
    const won = { outcome: "won", responder: { name: "Sable-127" } } as NamedAttempt;
    expect(view({ attempt: won, draft: draft({ include: false }) })).toMatchObject({ assumption: "afterResponse", include: { checked: false, label: "include:won:Sable-127" }, notices: ["excluded:Sable-127"], canApply: false });
  });

  it("starts a location unchosen, and never assumes one of several recipients", () => {
    expect(view({ draft: draft({ mode: "location" }) })).toMatchObject({ location: { options: [{ value: "", selected: true }, { value: "torso", selected: false }] }, notices: ["location:Sable-127"], canApply: false });
    expect(view({ candidates: [ref("a"), ref("b")], chosen: null, state: null })).toMatchObject({ recipients: [{ value: "", selected: true }, { selected: false }, { selected: false }], pools: [], canApply: false });
  });
});

describe("applying it", () => {
  function world(start = state()) {
    const now = { state: start };
    const ports: PayloadPorts = {
      read: () => now.state,
      shields: vi.fn(async () => "applied" as const),
      wounds: vi.fn(async () => true),
      deliver: vi.fn(async () => []),
    };
    const run = (d: Partial<PayloadDraft>, reviewed = planPayload(start, payload, draft(d)).result) => runPayloadDamage({ payload, draft: draft(d), reviewed, recipient: "T.sable", owesEffects: () => true }, ports);
    return { now, ports, run };
  }

  it("writes the reviewed pools once, then delivers the damage's Effects", async () => {
    const w = world();
    expect((await w.run(located)).outcome).toBe("applied");
    expect(w.ports.shields).toHaveBeenCalledWith([{ itemId: "s", from: 6, to: 0 }]);
    expect(w.ports.wounds).toHaveBeenCalledWith(expect.objectContaining({ wounds: { from: 43, to: 41 }, temp: { from: 3, to: 0 } }));
    expect(w.ports.deliver).toHaveBeenCalledTimes(1);
    const direct = world();
    await direct.run({});
    expect(direct.ports.shields).not.toHaveBeenCalled();
  });

  it("writes nothing for a stale review, an exclusion or an unplaced location, and delivers nothing for a shield-only loss", async () => {
    const stale = world();
    const reviewed = planPayload(state(), payload, draft()).result;
    stale.now.state = state({ temp: 2 });
    expect((await stale.run({}, reviewed)).outcome).toBe("stale");
    expect((await stale.run({ include: false })).outcome).toBe("nothing");
    expect((await stale.run({ mode: "location" })).outcome).toBe("location");
    expect([stale.ports.shields, stale.ports.wounds, stale.ports.deliver].every((p) => !vi.mocked(p).mock.calls.length)).toBe(true);
    const shielded = world();
    expect((await shielded.run({ ...located, damage: "4" })).outcome).toBe("applied");
    expect([shielded.ports.wounds, shielded.ports.deliver].every((p) => !vi.mocked(p).mock.calls.length)).toBe(true);
  });

  it("reports what was and wasn't written when a write fails", async () => {
    const w = world();
    vi.mocked(w.ports.wounds).mockResolvedValue(false);
    expect(await w.run(located)).toMatchObject({ outcome: "partial", committed: [{ kind: "shields" }], outstanding: ["wounds", "effects"], attempted: true });
    const first = world();
    vi.mocked(first.ports.shields).mockResolvedValue("failed");
    expect(await first.run(located)).toMatchObject({ outcome: "failed", committed: [], outstanding: ["shields", "wounds", "effects"] });
    // Wounds refused outright, with no shields before them: nothing was
    // written. One that throws may have been.
    const refused = world();
    vi.mocked(refused.ports.wounds).mockResolvedValue(false);
    expect(await refused.run({})).toMatchObject({ outcome: "failed", committed: [], attempted: false });
    vi.mocked(refused.ports.wounds).mockRejectedValue(new Error("update rejected"));
    expect(await refused.run({})).toMatchObject({ outcome: "failed", committed: [], attempted: true });
  });
});
