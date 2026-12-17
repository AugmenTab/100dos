import { describe, expect, it } from "vitest";
import { healthyMedical, type MedicalSource } from "./medical.js";
import {
  CONTROL_TRACKER_IDS,
  ITEM_TRACKER_ID,
  controlRemaining,
  controlSupplies,
  controlTrackerData,
  controlTransition,
  groupStatusSources,
  itemTrackerData,
  legacyControlStatus,
  nativeRemaining,
  planClear,
  planGrantWrite,
  planLegacyReconcile,
  trackerFlag,
  type NativeEffect,
  type StatusSource,
} from "./status-grants.js";

const medical = (patch: Partial<{ [K in keyof MedicalSource]: Partial<MedicalSource[K]> }> = {}): MedicalSource => {
  const base = healthyMedical();
  return {
    bleedout: { ...base.bleedout, ...patch.bleedout },
    consciousness: { ...base.consciousness, ...patch.consciousness },
    respiration: { ...base.respiration, ...patch.respiration },
  };
};

const item = (itemId: string, label: string): StatusSource => ({ kind: "item", itemId, label, remaining: null });
const manual = (effectId: string): StatusSource => ({ kind: "manual", effectId, label: "Blinded", remaining: null });

describe("tracker identity", () => {
  it("reads only a well-formed flag under the system's scope", () => {
    expect(trackerFlag(itemTrackerData("100dos", "A", "a.svg") as never, "100dos")).toEqual({ kind: "item" });
    expect(trackerFlag(controlTrackerData("100dos", "choking", "Choking") as never, "100dos")).toEqual({ kind: "control", status: "choking" });
    expect(trackerFlag({ flags: { other: { statusTracker: { kind: "item" } } } }, "100dos")).toBeNull();
    expect(trackerFlag({ flags: { "100dos": { statusTracker: { kind: "control", status: "blinded" } } } }, "100dos")).toBeNull();
    expect(trackerFlag({}, "100dos")).toBeNull();
    // Inherited object keys aren't controls.
    expect(trackerFlag({ flags: { "100dos": { statusTracker: { kind: "control", status: "constructor" } } } }, "100dos")).toBeNull();
  });

  it("makes trackers with fixed 16-character ids, no Changes, no duration and no stored statuses", () => {
    const tracker = itemTrackerData("100dos", "A", "a.svg");
    expect(tracker["_id"]).toBe(ITEM_TRACKER_ID);
    expect(tracker["statuses"]).toEqual([]);
    expect(tracker).not.toHaveProperty("changes");
    expect(tracker).not.toHaveProperty("duration");
    expect(tracker["transfer"]).toBe(true);
    for (const id of [ITEM_TRACKER_ID, ...Object.values(CONTROL_TRACKER_IDS)]) expect(id).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(controlTrackerData("100dos", "unconscious", "Unconscious")["transfer"]).toBe(false);
  });
});

describe("controls as Status sources", () => {
  it("supplies Bleeding Out only while Active, Unconscious while Unconscious or Comatose, Choking only while Choking", () => {
    expect(controlSupplies("bleedingOut", medical({ bleedout: { state: "active" } }))).toBe(true);
    expect(controlSupplies("bleedingOut", medical({ bleedout: { state: "stabilized" } }))).toBe(false);
    expect(controlSupplies("unconscious", medical({ consciousness: { state: "comatose" } }))).toBe(true);
    expect(controlSupplies("unconscious", medical())).toBe(false);
    expect(controlSupplies("choking", medical({ respiration: { state: "holdingBreath" } }))).toBe(false);
    expect(controlSupplies("choking", medical({ respiration: { state: "choking" } }))).toBe(true);
  });

  it("enables into Active, Unconscious and Choking, and clears back to Inactive, Conscious and Normal", () => {
    expect(controlTransition("bleedingOut", true, medical())).toEqual({ control: "bleedout", state: "active" });
    expect(controlTransition("unconscious", true, medical())).toEqual({ control: "consciousness", state: "unconscious" });
    expect(controlTransition("choking", true, medical())).toEqual({ control: "respiration", state: "choking" });
    expect(controlTransition("bleedingOut", false, medical({ bleedout: { state: "active" } }))).toEqual({ control: "bleedout", state: "inactive" });
    expect(controlTransition("unconscious", false, medical({ consciousness: { state: "comatose" } }))).toEqual({ control: "consciousness", state: "conscious" });
    expect(controlTransition("choking", false, medical({ respiration: { state: "choking" } }))).toEqual({ control: "respiration", state: "normal" });
  });

  it("keeps Comatose on a redundant enable, and never clears a state that doesn't supply the Status", () => {
    expect(controlTransition("unconscious", true, medical({ consciousness: { state: "comatose" } }))).toBeNull();
    expect(controlTransition("bleedingOut", false, medical({ bleedout: { state: "stabilized" } }))).toBeNull();
    expect(controlTransition("choking", false, medical({ respiration: { state: "holdingBreath" } }))).toBeNull();
  });

  // Core's toggle names an effect after its Status (localized, or the key).
  const names = (status: string) => [{ bleedingOut: "Bleeding Out", unconscious: "Unconscious", choking: "Choking" }[status] ?? "", `DOS100.status.${status}`];
  // A plain toggle, as core's toggle writes one.
  const toggle = (id: string, status: string, extra: Partial<NativeEffect> = {}): NativeEffect => ({
    id,
    name: names(status)[0]!,
    disabled: false,
    statuses: [status],
    tracker: false,
    changes: 0,
    duration: null,
    origin: null,
    description: "",
    ...extra,
  });

  it("hands each enabled pre-Phase 18 plain toggle of a control Status to its control, and leaves everything else", () => {
    const effects = [
      toggle("legacyUncons", "unconscious"),
      toggle("legacyBleeds", "bleedingOut", { name: "DOS100.status.bleedingOut" }),
      toggle("blind", "blinded", { name: "Blinded" }),
      toggle("mixed", "unconscious", { statuses: ["unconscious", "blinded"] }),
      toggle("off", "choking", { disabled: true }),
      toggle("tracker", "unconscious", { tracker: true }),
    ];
    expect(planLegacyReconcile(effects, medical(), names)).toEqual({
      states: [
        { control: "consciousness", state: "unconscious" },
        { control: "bleedout", state: "active" },
      ],
      deletions: ["legacyUncons", "legacyBleeds"],
    });
    expect(legacyControlStatus(toggle("x", "constructor", { name: "" }), names)).toBeNull();
  });

  it("never takes over an authored effect: a timer, a Change, an origin, a description or a name of its own", () => {
    for (const authored of [{ duration: 2 }, { duration: 0 }, { changes: 1 }, { origin: "Actor.abc.Item.def" }, { description: "<p>Knocked out cold</p>" }, { name: "Sleeping Gas" }]) {
      expect(legacyControlStatus(toggle("a", "unconscious", authored), names)).toBeNull();
    }
    // Beside a plain toggle, only the toggle goes.
    expect(planLegacyReconcile([toggle("timed", "unconscious", { duration: 2, changes: 1 }), toggle("plain", "unconscious")], medical(), names)).toEqual({
      states: [{ control: "consciousness", state: "unconscious" }],
      deletions: ["plain"],
    });
    expect(planLegacyReconcile([toggle("timed", "unconscious", { duration: 2 })], medical(), names)).toBeNull();
  });

  it("keeps a control state that already supplies the Status, deletes duplicates, and does nothing with none to reconcile", () => {
    const effects = [toggle("a", "unconscious"), toggle("b", "unconscious")];
    expect(planLegacyReconcile(effects, medical({ consciousness: { state: "comatose" } }), names)).toEqual({ states: [], deletions: ["a", "b"] });
    expect(planLegacyReconcile([toggle("c", "blinded", { name: "Blinded" })], medical(), names)).toBeNull();
    expect(planLegacyReconcile([], medical(), names)).toBeNull();
  });

  it("saves a picked grant set only over the set the picker opened with, keeping unregistered ids", () => {
    expect(planGrantWrite(["stunned"], ["stunned"], ["stunned", "blinded"])).toEqual({ ok: true, statuses: ["stunned", "blinded"] });
    expect(planGrantWrite(["stunned", "oldThing"], ["oldThing", "stunned"], [])).toEqual({ ok: true, statuses: ["oldThing"] });
    // Another window added Deafened since: B's Blinded is refused, A's grant stays.
    expect(planGrantWrite(["stunned"], ["stunned", "deafened"], ["stunned", "blinded"])).toEqual({ ok: false, reason: "stale" });
    expect(planGrantWrite(["stunned"], null, ["blinded"])).toEqual({ ok: false, reason: "deleted" });
    expect(planGrantWrite(["stunned", "blinded"], ["blinded", "stunned"], ["blinded", "stunned"])).toEqual({ ok: false, reason: "unchanged" });
  });

  it("reads a control's remaining time, unknown when unrecorded", () => {
    expect(controlRemaining("bleedingOut", medical({ bleedout: { state: "active", rate: 5 } }))).toBeNull();
    expect(controlRemaining("unconscious", medical({ consciousness: { state: "unconscious", remaining: 0, unit: "hour" } }))).toEqual({ kind: "counted", value: 0, unit: "hour", boundary: null, remaining: true });
    expect(controlRemaining("unconscious", medical({ consciousness: { state: "unconscious" } }))).toEqual({ kind: "unknown", unit: "minute" });
    expect(controlRemaining("choking", medical({ respiration: { state: "choking", turns: 4 } }))).toEqual({ kind: "counted", value: 4, unit: "turn", boundary: null, remaining: true });
  });

  it("reads a native effect's finite duration and ignores an infinite or unknown-unit one", () => {
    expect(nativeRemaining({ value: 3, units: "rounds" })).toEqual({ kind: "counted", value: 3, unit: "round", boundary: null, remaining: true });
    expect(nativeRemaining({ value: Infinity, units: "rounds" })).toBeNull();
    expect(nativeRemaining({ value: null, units: "seconds" })).toBeNull();
  });
});

describe("sources by Status", () => {
  it("groups in palette order, controls then manual then Items by name, keeping same-named Items apart", () => {
    const grouped = groupStatusSources([
      { status: "deafened", source: item("a", "Flashbang") },
      { status: "blinded", source: item("b", "Smoke") },
      { status: "blinded", source: item("a", "Flashbang") },
      { status: "blinded", source: manual("m") },
      { status: "blinded", source: item("c", "Flashbang") },
      { status: "unconscious", source: { kind: "control", control: "consciousness", state: "comatose", remaining: null } },
      { status: "unconscious", source: item("d", "Sedative") },
    ]);
    expect([...grouped.keys()]).toEqual(["blinded", "deafened", "unconscious"]);
    expect(grouped.get("blinded")!.map((source) => (source.kind === "item" ? source.itemId : source.kind))).toEqual(["manual", "a", "c", "b"]);
    expect(grouped.get("unconscious")!.map((source) => source.kind)).toEqual(["control", "item"]);
  });

  it("clears only manual contributions, naming the Items that keep the Status", () => {
    expect(planClear([manual("m"), item("a", "A"), item("b", "B")])).toEqual({ manual: [manual("m")], remainingItems: ["A", "B"] });
    expect(planClear([item("b", "B")])).toEqual({ manual: [], remainingItems: ["B"] });
    expect(planClear([manual("m")])).toEqual({ manual: [manual("m")], remainingItems: [] });
  });
});
