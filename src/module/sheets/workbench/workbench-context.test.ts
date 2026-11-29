import { describe, expect, it } from "vitest";
import { ammo, detachable, loaded, magazine, snap, view, weapon } from "../../inventory/test-fixtures.js";
import { snapshotFingerprint } from "../../items/ammunition-snapshot.js";
import { ammunitionOptions, draftPattern, initialDraft, reorderDraft, workbenchContext } from "./workbench-context.js";

const fmj = ammo("fmj", "Full Metal Jacket", 20, { abbreviation: "F" });
const tracer = ammo("tr", "Tracer", 1, { abbreviation: "T" });
const fmjCopy = ammo("fmj2", "Full Metal Jacket", 5, { abbreviation: "F" });
const shell = ammo("sh", "Buckshot", 10, { caliber: "12 gauge" });

describe("pattern editor options", () => {
  it("groups equivalent stacks and excludes incompatible Calibers", () => {
    const m = magazine("m", loaded([]));
    const options = ammunitionOptions(view({ ammunition: [fmj, fmjCopy, tracer, shell] }), m);
    expect(options.map((o) => [o.label, o.available])).toEqual([["Full Metal Jacket", 25], ["Tracer", 1]]);
  });

  it("starts from the persisted pattern", () => {
    const m = magazine("m", loaded([], [[fmj, 2], [tracer, 1]]));
    const draft = initialDraft(m, ammunitionOptions(view({ ammunition: [fmj, tracer] }), m));
    expect(draft).toEqual([{ key: snapshotFingerprint(snap(fmj)), quantity: 2 }, { key: snapshotFingerprint(snap(tracer)), quantity: 1 }]);
  });

  it("reorders rows and rejects invalid drafts", () => {
    expect(reorderDraft([{ key: "a", quantity: 1 }, { key: "b", quantity: 1 }], 1, 0).map((r) => r.key)).toEqual(["b", "a"]);
    const options = ammunitionOptions(view({ ammunition: [fmj] }), magazine("m", loaded([])));
    expect(draftPattern([{ key: "missing", quantity: 1 }], options)).toBeNull();
    expect(draftPattern([{ key: options[0]!.key, quantity: 0 }], options)).toBeNull();
  });
});

describe("workbenchContext opened on a Magazine", () => {
  it("lists detachable Weapons to install into or swap with, and explains the rest", () => {
    const v = view({
      magazines: [magazine("spare", loaded([])), magazine("held", loaded([])), magazine("drum", loaded([]), { family: "drum" })],
      weapons: [weapon("empty", detachable(null)), weapon("busy", detachable("held")), weapon("pistol", detachable(null, ["glock"]))],
    });
    const rows = workbenchContext(v, "spare", []).weapons;
    expect(rows.map((r) => [r.id, r.install.enabled, r.actionLabelKey, r.holding])).toEqual([
      ["busy", true, "DOS100.workbench.swap", "held"],
      ["empty", true, "DOS100.workbench.install", null],
      ["pistol", false, "DOS100.workbench.install", null],
    ]);
    expect(rows[2]!.install.reasonKey).not.toBeNull();
    // Opened on a Weapon, the list is empty: that side lists Magazines.
    expect(workbenchContext(v, "empty", []).weapons).toEqual([]);
    // The Magazine's own holder isn't offered.
    expect(workbenchContext(v, "held", []).weapons.map((r) => r.id)).toEqual(["empty", "pistol"]);
  });
});

describe("workbenchContext", () => {
  it("previews the Refill and explains where loading stops", () => {
    const m = magazine("m", loaded([]), { capacity: 6 });
    const v = view({ ammunition: [fmj, tracer], magazines: [m], weapons: [weapon("w", detachable("m"))] });
    const draft = [{ key: snapshotFingerprint(snap(fmj)), quantity: 2 }, { key: snapshotFingerprint(snap(tracer)), quantity: 1 }];
    const context = workbenchContext(v, "w", draft);
    expect(context.editor?.preview.map((r) => `${r.label}${r.quantity}`)).toEqual(["F2", "T1", "F2"]);
    expect(context.editor?.stopped).toEqual({ reasonKey: "DOS100.workbench.stoppedUnavailable", ammunition: "Tracer" });
    expect(context.editor?.refill.enabled).toBe(true);
  });

  it("explains why a Magazine can't be installed", () => {
    const installed = magazine("m1", loaded([]));
    const drum = magazine("m2", loaded([]), { family: "drum", name: "Drum" });
    const v = view({ magazines: [installed, drum], weapons: [weapon("w", detachable("m1"))] });
    const context = workbenchContext(v, "w", []);
    expect(context.magazines).toHaveLength(1);
    expect(context.magazines[0]).toMatchObject({ name: "Drum", actionLabelKey: "DOS100.workbench.swap", install: { enabled: false, reasonKey: "DOS100.inventory.errors.incompatibleFamily" } });
  });

  it("disables Top-Up without a pattern and Refill without rows", () => {
    const v = view({ ammunition: [fmj], magazines: [magazine("m", loaded([]))], weapons: [weapon("w", detachable("m"))] });
    const context = workbenchContext(v, "w", []);
    expect(context.magazine?.topUp).toMatchObject({ enabled: false, reasonKey: "DOS100.inventory.errors.noPattern" });
    expect(context.editor?.refill).toMatchObject({ enabled: false, reasonKey: "DOS100.inventory.errors.emptyPattern" });
  });

  it("says when a detachable Weapon has no Magazine", () => {
    const context = workbenchContext(view({ weapons: [weapon("w", detachable(null))] }), "w", []);
    expect(context.emptyKey).toBe("DOS100.workbench.noMagazine");
    expect(context.editor).toBeNull();
  });
});
