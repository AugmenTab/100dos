import { describe, expect, it } from "vitest";
import { consumeShieldMarks, registerShieldOperationEnd, shieldMarks, withShieldOperation } from "./energy-shield-operations.js";

// Transition bookkeeping against a minimal Actor whose eligible sources an
// operation's write changes.

function fakeActor(eligible: string[]) {
  const actor = { type: "pc", derivation: { collection: { energyShields: eligible.map((itemId) => ({ itemId })) } } };
  const set = (ids: string[]) => withShieldOperation(actor as unknown as Actor, async () => {
    actor.derivation.collection.energyShields = ids.map((itemId) => ({ itemId }));
  });
  return { actor: actor as unknown as Actor, set };
}

const ids = (marks: ReturnType<typeof shieldMarks>) => ({ introduced: [...marks.introduced.keys()].sort(), reset: [...marks.reset.keys()].sort() });

describe("work an operation ends with", () => {
  it("is awaited by the operation's writer once the operation has closed, and knows whether it ran in the executor's queue", async () => {
    const { actor } = fakeActor([]);
    const seen: { inQueue: boolean; closed: boolean }[] = [];
    let finishWork!: () => void;
    registerShieldOperationEnd((ended, context) => {
      if (ended !== actor) return;
      // Closed: a write now starts a new operation rather than joining.
      seen.push({ inQueue: context.inQueue, closed: true });
      return new Promise<void>((resolve) => (finishWork = resolve));
    });
    let settled = false;
    const write = withShieldOperation(actor, async () => undefined).then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual([{ inQueue: false, closed: true }]);
    expect(settled).toBe(false);
    finishWork();
    await write;
    expect(settled).toBe(true);

    const queued = withShieldOperation(actor, async () => undefined, { inQueue: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishWork();
    await queued;
    expect(seen.at(-1)).toEqual({ inQueue: true, closed: true });
  });
});

describe("acknowledging a reconciliation's marks", () => {
  it("consumes the events it planned from", async () => {
    const { actor, set } = fakeActor(["p"]);
    await set(["p", "x"]);
    await set(["x"]);
    const seen = shieldMarks(actor);
    expect(ids(seen)).toEqual({ introduced: ["x"], reset: ["p"] });
    consumeShieldMarks(actor, seen);
    expect(ids(shieldMarks(actor))).toEqual({ introduced: [], reset: [] });
  });

  it("keeps a second introduction and reset of an already-marked source, recorded while its submission was in flight", async () => {
    // x was introduced (and declined); the reconciliation planned from that
    // mark is submitting another participant's start.
    const { actor, set } = fakeActor(["p"]);
    await set(["p", "x"]);
    const seen = shieldMarks(actor);
    let acknowledge!: () => void;
    const submission = new Promise<void>((resolve) => (acknowledge = resolve)).then(() => consumeShieldMarks(actor, seen));
    // Meanwhile x is deactivated and reactivated: two operations.
    await set(["p"]);
    await set(["p", "x"]);
    acknowledge();
    await submission;
    // The newer reset and introduction are still pending for the next
    // reconciliation: x gets its replacement decision, at its baseline.
    expect(ids(shieldMarks(actor))).toEqual({ introduced: ["x"], reset: ["x"] });
    consumeShieldMarks(actor, shieldMarks(actor));
    expect(ids(shieldMarks(actor))).toEqual({ introduced: [], reset: [] });
  });
});
