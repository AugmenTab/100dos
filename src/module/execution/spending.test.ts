import { describe, expect, it } from "vitest";
import { type DeliverySource, confirmedDeliveries, immediateDeliveries } from "./deliveries.js";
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
  it("applies a confirmed response result only to deliveries linked to it", () => {
    const linked = delivery({ trigger: "responseFailure", responseId: "courage" });
    expect(confirmedDeliveries([linked], { kind: "response", responseId: "courage", success: false, target: "vale" })).toHaveLength(1);
    expect(confirmedDeliveries([linked], { kind: "response", responseId: "courage", success: true, target: "vale" })).toEqual([]);
    expect(confirmedDeliveries([linked], { kind: "response", responseId: "other", success: false, target: "vale" })).toEqual([]);
  });
});
