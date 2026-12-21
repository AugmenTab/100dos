import { describe, expect, it } from "vitest";
import { type EmbeddedObject, type EmbeddedState, needleGroupKey } from "../../embedded-objects.js";
import { embeddedContext, needleKey, objectKey } from "./embedded-context.js";

const text = {
  format: (key: string, data?: Record<string, string>) => (data ? `${key.replace("DOS100.embedded.", "")}(${Object.values(data).join("|")})` : key.replace("DOS100.embedded.", "")),
  number: (value: number) => String(value),
};

const options = [
  { sourceItemId: "race1", locationId: "torso", label: "Torso" },
  { sourceItemId: "race1", locationId: "leftArm", label: "Left Arm" },
] as never[];

function needle(order: number, quantity: number, location: EmbeddedObject["location"], shooter = "Grunt A", instance = "A"): EmbeddedObject {
  return {
    kind: "needle",
    group: needleGroupKey(instance),
    order,
    quantity,
    threshold: 5,
    damage: "",
    location,
    source: { instance, itemUuid: null, label: "Type-33 Needler" },
    shooter: shooter ? { actorUuid: null, tokenUuid: null, label: shooter } : null,
    provenance: order === 1 ? { executionId: "e", testIndex: 1, hitIndex: 0, roundId: null, messageId: null } : null,
    notes: "",
  };
}

function state(objects: Record<string, EmbeddedObject>): EmbeddedState {
  return { objects, events: {}, ingested: [], sequence: 10 };
}

describe("embeddedContext", () => {
  it("is empty without records", () => {
    const context = embeddedContext(undefined, { options, expanded: new Set(), editable: true }, text);
    expect(context).toMatchObject({ empty: true, needles: [], others: [], concerns: [] });
  });

  it("groups Needles, reads current labels and keeps a former location's label", () => {
    const former = { sourceItemId: "oldRace", locationId: "tail", label: "Tail" };
    const context = embeddedContext(
      state({ a: needle(1, 3, { sourceItemId: "race1", locationId: "leftArm", label: "Arm (old label)" }), b: needle(2, 2, former, "") }),
      { options, expanded: new Set([needleKey(needleGroupKey("A"))]), editable: false },
      text,
    );
    const [group] = context.needles;
    expect(group).toMatchObject({ count: "ofThreshold(5|5)", ready: true, status: "ready", dice: "supercombineDice(5)", expanded: true, shooters: "Grunt A / unknownSource" });
    expect(group!.pips).toEqual([true, true, true, true, true]);
    expect(group!.records.map((r) => [r.location, r.locationUnavailable, r.provenance])).toEqual([
      ["Left Arm", false, "fromAttack(2|1)"],
      ["locationUnavailable(Tail)", true, "manual"],
    ]);
    expect(context.concerns).toEqual([{ key: group!.key, text: "concerns.supercombine(Type-33 Needler|Grunt A / unknownSource)", detail: "ofThreshold(5|5)" }]);
    expect(context.byLocation["race1.leftArm"]).toEqual([{ key: group!.key, text: "locationSummary.needle(3|Type-33 Needler)" }]);
    expect(context.editable).toBe(false);
  });

  it("lists other kinds individually with one concern per kind and no location as Unspecified", () => {
    const spike: EmbeddedObject = { ...needle(3, 1, null), kind: "spike", group: "s1", threshold: null, damage: "8", source: { instance: "s1", itemUuid: null, label: "Spiker" } };
    const spike2: EmbeddedObject = { ...spike, order: 4, group: "s2" };
    const context = embeddedContext(state({ s1: spike, s2: spike2, n: needle(1, 1, null) }), { options, expanded: new Set([objectKey("s2")]), editable: true }, text);
    expect(context.others.map((o) => [o.id, o.kindLabel, o.location, o.damage, o.damageNote, o.expanded])).toEqual([
      ["s1", "kinds.spike", "unspecified", "8", "damageBase", false],
      ["s2", "kinds.spike", "unspecified", "8", "damageBase", true],
    ]);
    // The Needle group isn't ready, so only the Spikes raise a concern.
    expect(context.concerns).toEqual([{ key: objectKey("s1"), text: "concerns.spike(2)", detail: "concerns.spikeTrigger" }]);
    expect(context.needles[0]!.status).toBe("more(4)");
    expect(context.byLocation[""]).toHaveLength(3);
  });
});
