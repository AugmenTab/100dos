import { describe, expect, it } from "vitest";
import { type DeliverySource, attackEvent, confirmedDeliveries, immediateDeliveries, selfDeliveries, targetsSelf } from "./deliveries.js";
import { chargesSpent, poolAllows, spendFrom } from "./spending.js";

describe("chargesSpent", () => {
  it("spends a kit charge on a failed Treat Wounds, and none on a failed Force Entry", () => {
    const failed = { tests: 1, succeeded: 0 };
    expect(chargesSpent({ amount: 1, perAttack: false }, failed, true)).toBe(1);
    expect(chargesSpent({ amount: 1, perAttack: false }, failed, false)).toBe(0);
    expect(chargesSpent({ amount: 1, perAttack: false }, { tests: 1, succeeded: 1 }, false)).toBe(1);
  });
  it("spends per Test performed, never per hit, and nothing for unperformed work", () => {
    // One Burst (3) Test: one per-Attack unit.
    expect(chargesSpent({ amount: 1, perAttack: true }, { tests: 1, succeeded: 0 }, true)).toBe(1);
    // A Drop after Test 3 of 9.
    expect(chargesSpent({ amount: 1, perAttack: true }, { tests: 3, succeeded: 2 }, true)).toBe(3);
    expect(chargesSpent({ amount: 2, perAttack: true }, { tests: 3, succeeded: 2 }, false)).toBe(4);
    expect(chargesSpent({ amount: 1, perAttack: false }, { tests: 9, succeeded: 9 }, true)).toBe(1);
    expect(chargesSpent({ amount: 1, perAttack: true }, { tests: 0, succeeded: 0 }, true)).toBe(0);
  });
  it("records before and after, and affordability", () => {
    expect(spendFrom({ kind: "charges", value: 4 }, 1)).toEqual({ before: 4, after: 3 });
    expect(spendFrom({ kind: "unlimited" }, 3)).toBeNull();
    expect(spendFrom({ kind: "charges", value: 4 }, 0)).toBeNull();
    expect(poolAllows({ kind: "charges", value: 3 }, { amount: 1, perAttack: true })).toBe(3);
    expect(poolAllows({ kind: "charges", value: 0 }, { amount: 1, perAttack: false })).toBe(0);
    expect(poolAllows({ kind: "quantity", value: 2 }, { amount: 1, perAttack: false })).toBeNull();
  });
});

const delivery = (patch: Partial<DeliverySource>): DeliverySource => ({
  id: "d",
  effect: { uuid: "Item.x", name: "Inspired" } as DeliverySource["effect"],
  recipient: "target",
  trigger: "success",
  responseId: null,
  duration: { choice: "default", amount: "", expiration: null, anchor: null },
  origin: "action",
  source: "Rally",
  round: null,
  ...patch,
});

describe("immediateDeliveries", () => {
  it("gives an explicit Self's target Effects to its user, on use, on its Test and on a later event", () => {
    expect(["Self", " self ", "Selfless", "One ally", ""].map((target) => targetsSelf({ target }))).toEqual([true, true, false, false, false]);
    const authored = [delivery({ id: "use", trigger: "use" }), delivery({ id: "success" }), delivery({ id: "burn", trigger: "damage" })];
    const { apply, pending } = immediateDeliveries(selfDeliveries(authored), [{ test: 1, outcome: "success", critical: false, targets: [null], rounds: [] }], [null]);
    expect(apply.map((a) => [a.delivery.id, a.recipient, a.event])).toEqual([["use", "user", "use"], ["success", "user", "test:1"]]);
    expect(confirmedDeliveries(pending.map((p) => p.delivery), { kind: "damage", test: 1, hit: 1, target: "patient", round: null }).map((a) => a.recipient)).toEqual(["user"]);
    expect(authored.every((d) => d.recipient === "target")).toBe(true);
  });
  it("applies Rally once per ally on a success, Shield to the user on use, and holds Shaken for a response", () => {
    const success = [{ test: 1, outcome: "success" as const, critical: false, targets: ["vale", "rook"], rounds: [] }];
    const rally = immediateDeliveries([delivery({})], success, ["vale", "rook"]);
    expect(rally.apply.map((a) => a.recipient)).toEqual(["vale", "rook"]);
    expect(immediateDeliveries([delivery({})], [{ ...success[0]!, outcome: "failure" }], ["vale"]).apply).toEqual([]);
    const shield = immediateDeliveries([delivery({ trigger: "use", recipient: "user" })], [], []);
    expect(shield.apply).toEqual([expect.objectContaining({ recipient: "user", event: "use" })]);
    const shaken = immediateDeliveries([delivery({ trigger: "responseFailure", responseId: "courage" })], success, ["vale"]);
    expect(shaken).toMatchObject({ apply: [], pending: [{ reason: "response" }] });
  });
  it("satisfies the ordinary category on a critical, and reports an unlinked target as null", () => {
    const crit = [{ test: 1, outcome: "success" as const, critical: true, targets: [null], rounds: [] }];
    expect(immediateDeliveries([delivery({}), delivery({ id: "c", trigger: "criticalSuccess" })], crit, [null]).apply.map((a) => [a.delivery.id, a.recipient])).toEqual([
      ["d", null],
      ["c", null],
    ]);
  });
  it("keeps a Tracer's delivery to the Tracer round alone", () => {
    const tracer = delivery({ id: "traced", origin: "round", round: 3, trigger: "hit" });
    expect(immediateDeliveries([tracer], [{ test: 1, outcome: "success", critical: false, targets: ["a"], rounds: [1, 2] }], ["a"]).pending).toEqual([]);
    expect(immediateDeliveries([tracer], [{ test: 1, outcome: "success", critical: false, targets: ["a"], rounds: [3] }], ["a"]).pending).toHaveLength(1);
    expect(confirmedDeliveries([tracer], { kind: "hit", test: 1, hit: 3, target: "a", round: 3 })).toHaveLength(1);
    expect(confirmedDeliveries([tracer], { kind: "hit", test: 1, hit: 2, target: "a", round: 2 })).toEqual([]);
  });
  it("scopes a round's own Effect to the Tests and children that fired it, across a split volley", () => {
    // Auto (4): Tests 1–2 at A fire rounds 1–2; Tests 3–4 at B fire 3–4.
    // Round 3 is Incendiary; round 1 carries a Marker on use.
    const burn = delivery({ id: "burn", origin: "round", round: 3, trigger: "success" });
    const marker = delivery({ id: "marker", origin: "round", round: 1, trigger: "use" });
    const action = delivery({ id: "rally", trigger: "use" });
    const tests = [
      attackEvent(1, "success", false, [{ round: 1, recipients: ["a"] }]),
      attackEvent(2, "success", false, [{ round: 2, recipients: ["a"] }]),
      attackEvent(3, "success", false, [{ round: 3, recipients: ["b"] }]),
      attackEvent(4, "success", false, [{ round: 4, recipients: ["b"] }]),
    ];
    const split = immediateDeliveries([burn, marker, action], tests, ["a", "b"]);
    expect(split.apply.map((a) => [a.delivery.id, a.recipient, a.event])).toEqual([
      ["burn", "b", "test:3"],
      ["marker", "a", "use"],
      ["rally", "a", "use"],
      ["rally", "b", "use"],
    ]);
    // A Drop after Test 2: round 3 never fired, so it burns nobody.
    expect(immediateDeliveries([burn, marker], tests.slice(0, 2), ["a"]).apply.map((a) => [a.delivery.id, a.recipient])).toEqual([["marker", "a"]]);
  });

  it("reaches an area round's final coverage, and nobody when it caught nobody", () => {
    // A Burst: FMJ at A, then a frag round that scattered onto B and C.
    const frag = delivery({ id: "frag", origin: "round", round: 2, trigger: "success" });
    const mixed = attackEvent(1, "success", false, [{ round: 1, recipients: ["a"] }, { round: 2, recipients: ["b", "c"] }]);
    expect(mixed).toMatchObject({ targets: ["a", "b", "c"], rounds: [1, 2] });
    expect(immediateDeliveries([frag, delivery({ id: "all" })], [mixed], ["a", "b", "c"]).apply.map((a) => [a.delivery.id, a.recipient])).toEqual([
      ["frag", "b"],
      ["frag", "c"],
      ["all", "a"],
      ["all", "b"],
      ["all", "c"],
    ]);
    const empty = attackEvent(1, "success", false, [{ round: 1, recipients: [] }]);
    expect(immediateDeliveries([delivery({ origin: "round", round: 1 })], [empty], []).apply).toEqual([]);
  });

  const responded = (responseId: string, success: boolean, rounds: (number | null)[] = [null], attempt = "card.1") => ({ kind: "response" as const, responseId, success, target: "vale", test: 1, rounds, attempt });

  it("applies a confirmed response result only to deliveries linked to it", () => {
    const linked = delivery({ trigger: "responseFailure", responseId: "courage" });
    expect(confirmedDeliveries([linked], responded("courage", false))).toHaveLength(1);
    expect(confirmedDeliveries([linked], responded("courage", true))).toEqual([]);
    expect(confirmedDeliveries([linked], responded("other", false))).toEqual([]);
  });

  it("a round's response delivery applies only for an attempt against that round, and two attempts never share an event", () => {
    // A round-2-only failure delivery: a failed Evade against round 1 doesn't match.
    const roundTwo = delivery({ trigger: "responseFailure", responseId: "evasion", origin: "round", round: 2 });
    expect(confirmedDeliveries([roundTwo], responded("evasion", false, [1]))).toEqual([]);
    expect(confirmedDeliveries([roundTwo], responded("evasion", false, [1, 2]))).toHaveLength(1);
    // The Action's own response delivery applies to any round.
    const action = delivery({ trigger: "responseFailure", responseId: "evasion" });
    expect(confirmedDeliveries([action], responded("evasion", false, [1]))).toHaveLength(1);
    // Two same-method attempts (Tests 1 and 2, different rounds): two events; a retry of one is the same.
    const first = confirmedDeliveries([action], responded("evasion", false, [1], "card.1"))[0]!.event;
    const second = confirmedDeliveries([action], responded("evasion", false, [2], "card.2"))[0]!.event;
    expect(first).not.toBe(second);
    expect(confirmedDeliveries([action], responded("evasion", false, [1], "card.1"))[0]!.event).toBe(first);
  });
});
