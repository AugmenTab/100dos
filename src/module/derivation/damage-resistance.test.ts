import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import type { BodyLocation, BodyLocations } from "../body-location.js";
import type { ArmorProtection } from "../items/armor-protection.js";
import type { ArmorAssignmentsSource } from "../damage-resistance.js";
import type { BodyStateSource, LocationState } from "../body-state.js";
import { drLocationTarget } from "../change-targets.js";
import { type CollectableItem, collectActorItems } from "./collect.js";
import { resolveComposition } from "./composition.js";
import { prepareCharacteristics } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { prepareDamageResistance } from "./damage-resistance.js";
import { active, change, physicalView } from "./test-items.js";

const loc = (type: BodyLocation["type"], placement: BodyLocation["placement"] = "none", order = 0, label = `${placement} ${type} ${order}`): BodyLocation => ({ type, placement, order, label });

const HUMANOID: BodyLocations = {
  head: loc("head", "none", 0, "Head"),
  torso: loc("torso", "none", 0, "Torso"),
  leftArm: loc("arm", "left", 0, "Left Arm"),
  rightArm: loc("arm", "right", 0, "Right Arm"),
  leftLeg: loc("leg", "left", 0, "Left Leg"),
  rightLeg: loc("leg", "right", 0, "Right Leg"),
};

// Four legs, front and rear, told apart by order.
const CENTAUR: BodyLocations = {
  head: loc("head"),
  torso: loc("torso"),
  frontLeftLeg: loc("leg", "left", 0),
  frontRightLeg: loc("leg", "right", 0),
  rearLeftLeg: loc("leg", "left", 1),
  rearRightLeg: loc("leg", "right", 1),
};

const race = (bodyLocations: BodyLocations, tou = 50, mythicTou: number | null = 2, id = "race", selected = true) =>
  active(id, "race", {
    system: {
      active: selected,
      advances: emptyAdvances(),
      baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, id === "tou" ? tou : 30])),
      baseMythicCharacteristics: mythicTou === null ? null : { str: null, tou: mythicTou, agi: null },
      baseSize: "normal",
      bodyLocations,
    },
  });

const region = (location: BodyLocation, piercing: number, slashing = piercing, bludgeoning = piercing): ArmorProtection => ({
  location,
  rating: { piercing, slashing, bludgeoning },
  permutationHardpoints: 0,
});

const armor = (id: string, protection: Record<string, ArmorProtection>, options: { equipped?: boolean; carried?: boolean; in?: string } = {}) =>
  physicalView(id, "armor", { equipped: options.equipped ?? true, carried: options.carried ?? true, in: options.in ?? null, system: { protection } });

const authored = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource;

function prepare(items: CollectableItem[], assignments: ArmorAssignmentsSource = {}, bodyState: BodyStateSource = {}) {
  const diagnostics: Diagnostics = [];
  const labels = derivationLabels(PLAIN_TEXT);
  const collection = collectActorItems(items, diagnostics);
  const composition = resolveComposition(collection, diagnostics);
  const stage = prepareCharacteristics(composition, authored, collection.changes, labels, diagnostics);
  const dr = prepareDamageResistance(composition.anatomy, stage, collection.equippedArmor, assignments, bodyState, collection.changes, labels, diagnostics);
  return { ...dr, diagnostics };
}

const tracks = (location: { piercing: { value: number | null }; slashing: { value: number | null }; bludgeoning: { value: number | null }; value: number | null }) => [
  location.piercing.value,
  location.slashing.value,
  location.bludgeoning.value,
  location.value,
];

describe("Damage Resistance", () => {
  it("is TOU mod + Mythic TOU + Armor Rating per damage type, with Universal the weakest", () => {
    const { locations } = prepare([race(HUMANOID), armor("suit", { t: region(loc("torso", "none", 0, "Chest"), 12, 18, 9) })]);
    expect(tracks(locations["torso"]!)).toEqual([19, 25, 16, 16]);
    expect(tracks(locations["head"]!)).toEqual([7, 7, 7, 7]);
    expect(locations["torso"]!.slashing.contributions.map((c) => c.value)).toEqual([5, 2, 18]);
    expect(locations["torso"]!.slashing.contributions[2]!.label).toBe("suit (Chest)");
  });

  it("follows the resolved anatomy, in display order, keeping each location's key", () => {
    const { locations } = prepare([race(CENTAUR)]);
    expect(Object.keys(locations)).toEqual(["head", "torso", "frontLeftLeg", "frontRightLeg", "rearLeftLeg", "rearRightLeg"]);
    expect(locations["rearLeftLeg"]).toMatchObject({ key: "rearLeftLeg", type: "leg", placement: "left", order: 1 });
  });

  it("is empty without an anatomy, and unavailable without Toughness", () => {
    expect(prepare([]).locations).toEqual({});
    const blank = prepare([active("race", "race", { system: { bodyLocations: HUMANOID } })]);
    expect(blank.locations["head"]!.value).toBeNull();
    expect(blank.diagnostics.map((d) => d.code)).toContain("unavailableInput");
  });

  it("applies the general, category and exact-location Changes once each, floored at 0", () => {
    const ability = active("a", "ability", {
      changes: [change("allDamageResistance", "1"), change("allLegDamageResistance", "2"), change(drLocationTarget("race", "rearLeftLeg"), "3"), change("allHeadDamageResistance", "-20")],
    });
    const { locations } = prepare([race(CENTAUR), ability]);
    expect(locations["torso"]!.value).toBe(8);
    expect(locations["frontLeftLeg"]!.value).toBe(10);
    expect(locations["rearLeftLeg"]!.value).toBe(13);
    expect(locations["head"]!.value).toBe(0);
  });

  it("adds Natural Armor everywhere, halved and rounded down only where Armor rates above 0, never below 0", () => {
    const trait = active("t", "trait", { changes: [change("naturalArmor", "11")] });
    const suit = armor("suit", { t: region(loc("torso", "none", 0, "Chest"), 12, 18, 0), h: region(loc("head", "none", 0, "Hood"), 0) });
    const { locations } = prepare([race(HUMANOID), trait, suit]);
    expect(tracks(locations["head"]!)).toEqual([18, 18, 18, 18]);
    expect(tracks(locations["leftArm"]!)).toEqual([18, 18, 18, 18]);
    expect(tracks(locations["torso"]!)).toEqual([24, 30, 18, 18]);
    expect(locations["torso"]!.piercing.contributions.map((c) => c.value)).toEqual([5, 2, 12, 5]);

    const negative = active("n", "trait", { changes: [change("naturalArmor", "-3")] });
    expect(prepare([race(HUMANOID), negative]).locations["head"]!.value).toBe(7);
  });

  it("diagnoses a Change to a location the anatomy doesn't have, or in the unscoped form", () => {
    for (const target of [drLocationTarget("race", "tail"), "drLocation:head"]) {
      const { diagnostics, locations } = prepare([race(HUMANOID), active("a", "ability", { changes: [change(target, "3")] })]);
      expect(diagnostics.map((d) => d.code)).toContain("unknownDrLocationTarget");
      expect(locations["head"]!.value).toBe(7);
    }
  });

  it("scopes exact-location Changes and Armor assignments to the anatomy source, so a shared local id never leaks", () => {
    // Two Races share the local id "limb", for different body parts.
    const armed: BodyLocations = { head: loc("head"), limb: loc("arm", "left") };
    const tailed: BodyLocations = { head: loc("head"), limb: loc("tail") };
    // Its region matches no shape on either body, so only the assignment fits it.
    const glove = armor("glove", { g: region(loc("arm", "left", 5), 5) });
    const ability = active("a", "ability", { changes: [change(drLocationTarget("alpha", "limb"), "3")] });
    const assignments: ArmorAssignmentsSource = { alpha: { glove: { g: "limb" } } };
    const withSelected = (alpha: boolean) =>
      prepare([race(armed, 50, 2, "alpha", alpha), race(tailed, 50, 2, "beta", !alpha), glove, ability], assignments);

    const first = withSelected(true);
    expect(first.locations["limb"]).toMatchObject({ sourceItemId: "alpha", value: 15 });
    expect(first.diagnostics.map((d) => d.code)).not.toContain("unknownDrLocationTarget");

    // The duplicate's "limb" is a tail: neither the Change nor the
    // assignment reaches it, and the stale Change is diagnosed.
    const second = withSelected(false);
    expect(second.locations["limb"]).toMatchObject({ sourceItemId: "beta", type: "tail", value: 7 });
    expect(second.diagnostics.map((d) => d.code)).toContain("unknownDrLocationTarget");
    expect(second.regions).toEqual([{ itemId: "glove", regionId: "g", locationId: null, problem: "unmatched" }]);

    // Switching back finds both again; nothing was rewritten.
    expect(withSelected(true).locations["limb"]!.value).toBe(15);
    expect(assignments).toEqual({ alpha: { glove: { g: "limb" } } });
  });
});

describe("Armor fitting", () => {
  it("matches each region by type, placement and order, never by label", () => {
    const suit = armor("suit", { a: region(loc("arm", "left", 0, "Right Arm (mislabelled)"), 4), b: region(loc("arm", "right"), 6) });
    const { locations, regions } = prepare([race(HUMANOID), suit]);
    expect(locations["leftArm"]!.value).toBe(11);
    expect(locations["rightArm"]!.value).toBe(13);
    expect(regions.map((r) => r.locationId)).toEqual(["leftArm", "rightArm"]);
  });

  it("fits one region to one limb only, so a centaur's rear legs stay bare under a front-leg barding", () => {
    const barding = armor("barding", { fl: region(loc("leg", "left", 0), 5), fr: region(loc("leg", "right", 0), 5) });
    const { locations } = prepare([race(CENTAUR), barding]);
    expect([locations["frontLeftLeg"]!.value, locations["frontRightLeg"]!.value, locations["rearLeftLeg"]!.value]).toEqual([12, 12, 7]);
  });

  it("reports an unmatched or ambiguous region and lets it protect nothing", () => {
    const twinHeads: BodyLocations = { head1: loc("head"), head2: loc("head") };
    const { locations, regions, diagnostics } = prepare([race(twinHeads), armor("helm", { h: region(loc("head"), 5), w: region(loc("wing", "left"), 5) })]);
    expect(regions.map((r) => r.problem)).toEqual(["ambiguous", "unmatched"]);
    expect(locations["head1"]!.value).toBe(7);
    expect(diagnostics.map((d) => d.code)).toEqual(expect.arrayContaining(["armorRegionAmbiguous", "armorRegionUnmatched"]));
  });

  it("uses an explicit assignment, and reports one to a location that no longer exists", () => {
    const twinHeads: BodyLocations = { head1: loc("head"), head2: loc("head") };
    const helm = armor("helm", { h: region(loc("head"), 5) });
    expect(prepare([race(twinHeads), helm], { race: { helm: { h: "head2" } } }).locations["head2"]!.value).toBe(12);
    const stale = prepare([race(HUMANOID), helm], { race: { helm: { h: "head2" } } });
    expect(stale.locations["head"]!.value).toBe(12);
    expect(stale.diagnostics.map((d) => d.code)).toContain("armorAssignmentInvalid");
  });

  it("ignores Armor that isn't worn: unequipped, stored, or inside a Container", () => {
    const torso = (id: string, options = {}) => armor(id, { t: region(loc("torso"), 10) }, options);
    const bag = physicalView("bag", "container");
    const { locations } = prepare([race(HUMANOID), torso("off", { equipped: false }), torso("home", { carried: false }), bag, torso("packed", { in: "bag" })]);
    expect(locations["torso"]!.value).toBe(7);
  });

  it("previews overlap as the highest rating per type, never a sum, and names each source", () => {
    const vest = armor("vest", { t: region(loc("torso"), 10, 2, 2) });
    const mail = armor("mail", { t: region(loc("torso"), 3, 8, 6) });
    const { locations, diagnostics } = prepare([race(HUMANOID), vest, mail]);
    const torso = locations["torso"]!;
    expect(tracks(torso)).toEqual([17, 15, 13, 13]);
    expect(torso.piercing.contributions.at(-1)!.label).toMatch(/^vest /);
    expect(torso.slashing.contributions.at(-1)!.label).toMatch(/^mail /);
    expect(torso.armorSources.map((s) => s.itemId)).toEqual(["mail", "vest"]);
    expect(diagnostics.filter((d) => d.code === "armorOverlap")).toHaveLength(1);
  });

  it("treats two identical suits as independent objects, still without stacking", () => {
    const suit = (id: string) => armor(id, { t: region(loc("torso"), 10) });
    const { locations } = prepare([race(HUMANOID), suit("one"), suit("two")]);
    expect(locations["torso"]!.value).toBe(17);
    expect(locations["torso"]!.armorSources).toHaveLength(2);
  });
});

describe("location conditions", () => {
  const state = (condition: LocationState["condition"], extra: Partial<LocationState> = {}): BodyStateSource => ({
    race: { leftArm: { condition, bone: "none", splinted: false, ...extra } },
  });
  const suit = () => armor("suit", { a: region(loc("arm", "left"), 5) });

  it("Lost and Destroyed show no operational DR, null and never 0, keyed by anatomy source; nothing heals them", () => {
    for (const condition of ["destroyed", "lost"] as const) {
      const recorded = state(condition);
      const before = structuredClone(recorded);
      const { locations, regions } = prepare([race(HUMANOID), suit()], {}, recorded);
      expect(locations["leftArm"]).toMatchObject({ condition, operational: false, value: null });
      expect(tracks(locations["leftArm"]!)).toEqual([null, null, null, null]);
      expect(locations["rightArm"]).toMatchObject({ condition: "healthy", operational: true });
      // The Armor stays fitted to the location; only its DR is gone.
      expect(regions).toEqual([{ itemId: "suit", regionId: "a", locationId: "leftArm", problem: null }]);
      expect(locations["leftArm"]!.armorSources).toHaveLength(1);
      expect(recorded).toEqual(before);
    }
    // Another anatomy source's state doesn't carry over.
    expect(prepare([race(HUMANOID)], {}, { other: { leftArm: { condition: "lost", bone: "none", splinted: false } } }).locations["leftArm"]!.condition).toBe("healthy");
  });

  it("every other condition, bone injury and splint prepares DR normally", () => {
    const healthy = prepare([race(HUMANOID), suit()]).locations["leftArm"]!;
    for (const condition of ["broken", "useless"] as const) {
      const injured = prepare([race(HUMANOID), suit()], {}, state(condition, { bone: "shatter", splinted: true })).locations["leftArm"]!;
      expect(injured).toMatchObject({ condition, operational: true });
      expect(tracks(injured)).toEqual(tracks(healthy));
    }
  });

  it("restoring the condition restores the Armor's DR", () => {
    const lost = prepare([race(HUMANOID), suit()], {}, state("destroyed")).locations["leftArm"]!;
    const restored = prepare([race(HUMANOID), suit()], {}, state("healthy")).locations["leftArm"]!;
    expect(lost.value).toBeNull();
    expect(restored.value).toBe(12);
    expect(restored.piercing.contributions.map((c) => c.key)).toContain("armor:suit:a");
  });

  it("tells a disabled location from an unavailable one", () => {
    const noBase = active("race", "race", { system: { active: true, advances: emptyAdvances(), baseCharacteristics: null, baseMythicCharacteristics: null, baseSize: "normal", bodyLocations: HUMANOID } });
    const { locations } = prepare([noBase, suit()], {}, state("lost"));
    expect(locations["leftArm"]).toMatchObject({ condition: "lost", operational: false, value: null });
    expect(locations["rightArm"]).toMatchObject({ condition: "healthy", operational: true, value: null });
  });
});
