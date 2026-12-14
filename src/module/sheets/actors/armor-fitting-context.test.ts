import { describe, expect, it } from "vitest";
import { emptyAdvances } from "../../advances.js";
import { CHARACTERISTIC_IDS } from "../../characteristic.js";
import type { ArmorAssignmentsSource } from "../../damage-resistance.js";
import type { CollectableItem } from "../../derivation/collect.js";
import { preparePc } from "../../derivation/prepare-pc.js";
import { active, blankPcSource, physicalView } from "../../derivation/test-items.js";
import { armorFittingContext, armorFittingUpdate } from "./armor-fitting-context.js";

// Armor Fitting from a prepared Actor: automatic and explicit assignments,
// the problems shown, and the update written only for the anatomy the
// dialog was opened for.

const text = (key: string, data?: Record<string, unknown>) => (data ? `${key}(${Object.values(data).join("|")})` : key);

// Two arms on the same side and order: ambiguous for automatic matching.
const BODY = {
  head: { type: "head", label: "Head", placement: "none", order: 0 },
  upperArm: { type: "arm", label: "Upper Arm", placement: "left", order: 0 },
  lowerArm: { type: "arm", label: "Lower Arm", placement: "left", order: 0 },
};

const region = (location: { type: string; label: string; placement: string; order: number }, rating: number) => ({ location, rating: { piercing: rating, slashing: rating, bludgeoning: rating }, permutationHardpoints: 0 });

function items(): CollectableItem[] {
  return [
    active("race", "race", { name: "Four-Armed", system: { advances: emptyAdvances(), baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 40])), baseSize: "normal", bodyLocations: BODY } }),
    physicalView("helm", "armor", { name: "Helm", equipped: true, system: { protection: { head: region(BODY.head, 6) } } }),
    physicalView("hood", "armor", { name: "Hood", equipped: true, system: { protection: { head: region(BODY.head, 2) } } }),
    physicalView("bracer", "armor", { name: "Bracer", equipped: true, system: { protection: { arm: region({ type: "arm", label: "Arm", placement: "left", order: 0 }, 4), tail: region({ type: "tail", label: "Tail", placement: "none", order: 0 }, 1) } } }),
  ];
}

function fitting(assignments: ArmorAssignmentsSource = {}) {
  const run = preparePc({ items: items(), source: blankPcSource({ armorAssignments: assignments }) });
  return armorFittingContext(run.composition.anatomy, run.collection.equippedArmor, assignments, run.damageResistance, text);
}

describe("Armor Fitting", () => {
  it("lists every region of equipped Armor with its automatic match, or why it has none", () => {
    const context = fitting();
    expect(context.sourceItemId).toBe("race");
    expect(context.rows.map((row) => [row.armorId, row.regionId, row.selected, row.automatic, row.problem])).toEqual([
      ["bracer", "arm", "", null, "ambiguous"],
      ["bracer", "tail", "", null, "unmatched"],
      ["helm", "head", "", "head", null],
      ["hood", "head", "", "head", null],
    ]);
    expect(context.rows[2]!.options[0]).toEqual({ value: "", label: "DOS100.combat.fitting.automaticMatched(Head)" });
    expect(context.rows[2]!.options.slice(1).map((o) => o.value)).toEqual(["head", "upperArm", "lowerArm"]);
  });

  it("shows overlapping regions on each other", () => {
    const context = fitting();
    expect(context.rows.find((row) => row.armorId === "helm")!.overlaps).toBe("Hood (Head)");
    expect(context.rows.find((row) => row.armorId === "hood")!.overlaps).toBe("Helm (Head)");
  });

  it("shows an explicit assignment as selected, its problem resolved; one for another anatomy is ignored", () => {
    const context = fitting({ race: { bracer: { arm: "lowerArm" } }, otherRace: { helm: { head: "tail" } } });
    expect(context.rows[0]).toMatchObject({ armorId: "bracer", regionId: "arm", selected: "lowerArm", problem: null });
    expect(context.rows.find((row) => row.armorId === "helm")!.selected).toBe("");
  });

  it("is empty without an anatomy", () => {
    const run = preparePc({ items: items().slice(1), source: blankPcSource() });
    expect(armorFittingContext(run.composition.anatomy, run.collection.equippedArmor, {}, run.damageResistance, text)).toEqual({ sourceItemId: null, rows: [] });
  });
});

describe("the fitting update", () => {
  it("groups each Armor's regions into one entry, so several set and removed together all land", () => {
    const current = fitting({ race: { bracer: { arm: "lowerArm", tail: "head" }, helm: { head: "head" } } });
    expect(armorFittingUpdate("race", current, [
      { armorId: "bracer", regionId: "arm", from: "lowerArm", locationId: null },
      { armorId: "bracer", regionId: "tail", from: "head", locationId: null },
      { armorId: "helm", regionId: "head", from: "head", locationId: "upperArm" },
    ])).toEqual({ bracer: { arm: null, tail: null }, helm: { head: "upperArm" } });
  });

  it("writes nothing when the anatomy changed while the dialog was open", () => {
    expect(armorFittingUpdate("otherRace", fitting(), [{ armorId: "bracer", regionId: "arm", from: "", locationId: "upperArm" }])).toBeNull();
    const run = preparePc({ items: items().slice(1), source: blankPcSource() });
    expect(armorFittingUpdate("race", armorFittingContext(run.composition.anatomy, run.collection.equippedArmor, {}, run.damageResistance, text), [])).toBeNull();
  });

  it("writes nothing when a changed region's assignment changed meanwhile within the same anatomy", () => {
    const current = fitting({ race: { bracer: { arm: "upperArm" } } });
    expect(armorFittingUpdate("race", current, [{ armorId: "bracer", regionId: "arm", from: "", locationId: "lowerArm" }])).toBeNull();
  });

  it("writes nothing when a changed region's Armor or region is gone, or its chosen location is", () => {
    const current = fitting();
    expect(armorFittingUpdate("race", current, [{ armorId: "gone", regionId: "arm", from: "", locationId: "upperArm" }])).toBeNull();
    expect(armorFittingUpdate("race", current, [{ armorId: "bracer", regionId: "wing", from: "", locationId: "upperArm" }])).toBeNull();
    expect(armorFittingUpdate("race", current, [{ armorId: "bracer", regionId: "arm", from: "", locationId: "deletedLocation" }])).toBeNull();
  });
});
