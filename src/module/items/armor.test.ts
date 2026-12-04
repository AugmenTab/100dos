import { beforeAll, describe, expect, it } from "vitest";
import type { ArmorProtection, ArmorProtections } from "./armor-protection.js";
import { displayName } from "../display-name.js";
import { derivePhysical } from "./physical-item.js";
import { LEGACY_QUANTITY_FLAG, legacyStackCopies, migrateLegacyArmorSource, pendingLegacyQuantity } from "./legacy-armor.js";
import { FakeElementField, FakeField, FakeSchemaField, fake, installFakeFoundryFields } from "../../test-support/fake-fields.js";

// Schema modules read foundry.data.fields at load, so they are imported
// once the fake fields are installed.
let armor: typeof import("./armor.js");
let protection: typeof import("./armor-protection.js");
let context: typeof import("../sheets/items/armor-context.js");

beforeAll(async () => {
  installFakeFoundryFields();
  armor = await import("./armor.js");
  protection = await import("./armor-protection.js");
  context = await import("../sheets/items/armor-context.js");
});

function schema(): Record<string, FakeField> {
  return armor.ArmorDataModel.defineSchema() as unknown as Record<string, FakeField>;
}

function region(
  type: ArmorProtection["location"]["type"],
  label: string,
  placement: ArmorProtection["location"]["placement"] = "none",
  order = 0,
  rating: [number, number, number] = [0, 0, 0],
  permutationHardpoints = 0,
): ArmorProtection {
  return {
    location: { type, label, placement, order },
    rating: { piercing: rating[0], slashing: rating[1], bludgeoning: rating[2] },
    permutationHardpoints,
  };
}

// The illustrative nine-region centaur suit from the Phase 03 handoff.
const centaur: ArmorProtections = {
  rl: region("leg", "Rear Left Leg", "left", 1, [10, 12, 8], 3),
  hd: region("head", "Head", "none", 0, [16, 19, 13], 3),
  lt: region("torso", "Lower Torso", "none", 1, [17, 22, 15], 6),
  ut: region("torso", "Upper Torso", "none", 0, [17, 22, 15], 6),
  ra: region("arm", "Right Arm", "right", 0, [15, 20, 13], 2),
  la: region("arm", "Left Arm", "left", 0, [18, 23, 16], 2),
  rr: region("leg", "Rear Right Leg", "right", 1, [10, 12, 8], 3),
  fr: region("leg", "Front Right Leg", "right", 0, [16, 21, 14], 3),
  fl: region("leg", "Front Left Leg", "left", 0, [16, 21, 14], 3),
};

describe("Armor composition", () => {
  it("composes the shared Action-bearing and physical fields, with no quantity or slot", () => {
    const fields = Object.keys(schema());
    for (const shared of ["description", "tags", "identifier", "changes", "grants", "actions", "carried", "equipped", "weight", "price"]) {
      expect(fields).toContain(shared);
    }
    expect(fields).not.toContain("quantity");
    expect(fields).not.toContain("slot");
    expect(fields).toEqual(expect.arrayContaining(["nickname", "powerType", "weightClass", "protection", "weaponHardpoints", "don", "doff"]));
  });

  it("defaults to a Standard, unclassified suit with no regions, no Weapon Hardpoints and instant equipment times", () => {
    const fields = schema();
    expect(fields["nickname"]!.options["initial"]).toBe("");
    expect(fields["powerType"]!.options).toMatchObject({ initial: "standard", nullable: false, blank: false });
    expect(fields["weightClass"]!.options).toMatchObject({ initial: null, nullable: true });
    expect(fields["protection"]!.options["initial"]).toEqual({});
    expect(fields["weaponHardpoints"]!.options).toMatchObject({ initial: 0, integer: true, min: 0, nullable: false });
    for (const time of ["don", "doff"]) {
      const duration = fake<FakeSchemaField>(fields[time]);
      expect(duration.fields["value"]!.options).toMatchObject({ initial: 0, integer: true, min: 0 });
      expect(duration.fields["unit"]!.options["initial"]).toBe("halfAction");
    }
  });

  it("restricts classifications and equipment-time units to their own values", () => {
    const fields = schema();
    expect(fields["powerType"]!.options["choices"]).toEqual(["standard", "semiPowered", "powered"]);
    expect(fields["weightClass"]!.options["choices"]).toEqual(["light", "medium", "heavy"]);
    const unit = fake<FakeSchemaField>(fields["don"]).fields["unit"]!;
    expect(unit.options["choices"]).toEqual(["halfAction", "round", "second", "minute", "hour"]);
    // Units that belong to other durations are not Armor's.
    for (const foreign of ["day", "turn", "action", "full", "permanent"]) {
      expect(armor.isArmorEquipTimeUnit(foreign)).toBe(false);
    }
    expect(armor.isArmorPowerType("heavy")).toBe(false);
    expect(armor.isArmorWeightClass("powered")).toBe(false);
  });

  it("keeps power and weight classification independent", () => {
    const view = context.armorContext({ powerType: "powered", weightClass: "light", protection: {}, weaponHardpoints: 0, don: { value: 0, unit: "halfAction" }, doff: { value: 0, unit: "halfAction" } });
    expect(view.powerTypeOptions.find((o) => o.selected)?.value).toBe("powered");
    expect(view.weightClassOptions.find((o) => o.selected)?.value).toBe("light");
    const unset = context.armorContext({ powerType: "standard", weightClass: null, protection: {}, weaponHardpoints: 0, don: { value: 0, unit: "halfAction" }, doff: { value: 0, unit: "halfAction" } });
    expect(unset.weightClassOptions.filter((o) => o.selected)).toEqual([{ value: "", labelKey: "DOS100.armor.weightClass.unspecified", selected: true }]);
  });

  it("keeps Don and Doff independent in value and unit", () => {
    const view = context.armorContext({ powerType: "standard", weightClass: null, protection: {}, weaponHardpoints: 4, don: { value: 16, unit: "minute" }, doff: { value: 8, unit: "halfAction" } });
    expect(view.equipTimes.map((t) => [t.id, t.value, t.unitOptions.find((o) => o.selected)?.value])).toEqual([
      ["don", 16, "minute"],
      ["doff", 8, "halfAction"],
    ]);
  });

  it("derives Weight and Price as a single object's: each and total are the base", () => {
    const system = {
      weight: { felt: { base: 45, each: 0, total: 0, contributions: [] }, actual: { base: 45, each: 0, total: 0, contributions: [] } },
      price: { base: 100, each: 0, total: 0, contributions: [] },
    };
    derivePhysical(system, 1);
    expect(system.weight.actual).toMatchObject({ each: 45, total: 45 });
    expect(system.price).toMatchObject({ each: 100, total: 100 });
  });

  it("derives felt weight from power classification only while equipped; actual weight never changes", () => {
    const felt = (powerType: "standard" | "semiPowered" | "powered", equipped: boolean) => {
      const system = {
        equipped,
        weight: { felt: { base: 99, each: 0, total: 0, contributions: [] }, actual: { base: 40, each: 0, total: 0, contributions: [] } },
        price: { base: 0, each: 0, total: 0, contributions: [] },
      };
      derivePhysical(system, 1, (key) => key, armor.armorEquippedFelt(powerType));
      expect(system.weight.actual.total).toBe(40);
      return system.weight.felt.total;
    };
    expect([felt("standard", true), felt("semiPowered", true), felt("powered", true)]).toEqual([10, 0, 0]);
    expect([felt("standard", false), felt("semiPowered", false), felt("powered", false)]).toEqual([40, 40, 40]);
    expect(armor.ARMOR_EQUIPPED_FELT_FACTORS).toEqual({ standard: 0.25, semiPowered: 0, powered: 0 });  });

  it("prefers a nonempty nickname for display, never changing the name", () => {
    expect(displayName({ name: "Mjolnir Mark VI", system: { nickname: " Old Faithful " } })).toBe("Old Faithful");
    expect(displayName({ name: "Mjolnir Mark VI", system: { nickname: "" } })).toBe("Mjolnir Mark VI");
  });

  it("migrates Phase 01/02 source, keeping physical properties and Actions", () => {
    const source = {
      carried: true,
      equipped: true,
      quantity: 1,
      slot: "armor",
      weight: { felt: { each: 10, total: 10 }, actual: { each: 12, total: 12 } },
      actions: { uses: { per: "unlimited", value: 0, max: 0, formula: "" }, items: {}, pinned: true, notes: { effectNotes: [], footnotes: [] } },
    };
    const migrated = armor.ArmorDataModel.migrateData(source) as typeof source & { weight: { felt: { base: number }; actual: { base: number } } };
    expect(migrated.weight.felt.base).toBe(10);
    expect(migrated.weight.actual.base).toBe(12);
    expect(migrated.actions.pinned).toBe(true);
    expect(migrated.equipped).toBe(true);
  });
});

describe("Anatomical protection", () => {
  it("treats an empty profile as valid and protecting nothing", () => {
    expect(protection.orderedArmorProtections({})).toEqual([]);
    expect(protection.totalPermutationHardpoints({})).toBe(0);
    expect(context.armorContext({ powerType: "standard", weightClass: null, protection: {}, weaponHardpoints: 0, don: { value: 0, unit: "halfAction" }, doff: { value: 0, unit: "halfAction" } }).protection.empty).toBe(true);
  });

  it("stores regions keyed by stable identity, each a BodyLocation, an Armor Rating and a capacity", () => {
    const field = fake<FakeElementField>(protection.armorProtectionsField());
    expect(field.options).toMatchObject({ required: true, initial: {} });
    const element = fake<FakeSchemaField>(field.element);
    expect(Object.keys(element.fields)).toEqual(["location", "rating", "permutationHardpoints"]);
    expect(Object.keys(fake<FakeSchemaField>(element.fields["location"]).fields)).toEqual(["type", "label", "placement", "order"]);
    expect(element.fields["permutationHardpoints"]!.options).toMatchObject({ initial: 0, integer: true, min: 0 });
    expect(protection.defaultArmorProtection()).toEqual(region("head", ""));
  });

  it("orders an arbitrary profile by category, then order, then left/right/none — keeping keys and deriving Universal", () => {
    const ordered = protection.orderedArmorProtections(centaur);
    expect(ordered.map((p) => p.location.label)).toEqual([
      "Head",
      "Upper Torso",
      "Lower Torso",
      "Left Arm",
      "Right Arm",
      "Front Left Leg",
      "Front Right Leg",
      "Rear Left Leg",
      "Rear Right Leg",
    ]);
    expect(ordered.map((p) => p.key)).toEqual(["hd", "ut", "lt", "la", "ra", "fl", "fr", "rl", "rr"]);
    expect(ordered.find((p) => p.key === "la")!.universal).toBe(16);
  });

  it("supports single pieces, pairs, and wing or tail regions without assuming a humanoid", () => {
    const helmet = { h: region("head", "Helmet", "none", 0, [5, 5, 5], 3) };
    const greaves = { l: region("leg", "Left Greave", "left"), r: region("leg", "Right Greave", "right") };
    const tail = { t: region("tail", "Tail Guard"), w: region("wing", "Wing Plate", "left") };
    expect(protection.orderedArmorProtections(helmet)).toHaveLength(1);
    expect(protection.orderedArmorProtections(greaves).map((p) => p.location.placement)).toEqual(["left", "right"]);
    expect(protection.orderedArmorProtections(tail).map((p) => p.location.type)).toEqual(["wing", "tail"]);
  });

  it("duplicates a region with every authored property, under a label marked as a copy", () => {
    const original = centaur["la"]!;
    const copy = protection.duplicateArmorProtection(original, (label) => `${label} (Copy)`);
    expect(copy).toEqual({ ...original, location: { ...original.location, label: "Left Arm (Copy)" } });
    copy.rating.piercing = 1;
    expect(original.rating.piercing).toBe(18);
  });

  it("offers a standard humanoid profile of six regions totalling 19 Permutation Hardpoints", () => {
    const humanoid = protection.standardHumanoidProtections((key) => key.split(".").pop()!);
    expect(humanoid.map((p) => p.location.label)).toEqual(["head", "torso", "leftArm", "rightArm", "leftLeg", "rightLeg"]);
    expect(protection.totalPermutationHardpoints(Object.fromEntries(humanoid.map((p, i) => [String(i), p])))).toBe(19);
    expect(humanoid.every((p) => p.rating.piercing === 0 && p.rating.slashing === 0 && p.rating.bludgeoning === 0)).toBe(true);
  });
});

describe("Hardpoints", () => {
  it("sums regional Permutation Hardpoints; additional regions add capacity", () => {
    expect(protection.totalPermutationHardpoints(centaur)).toBe(31);
    expect(protection.totalPermutationHardpoints({ ...centaur, tail: region("tail", "Tail", "none", 0, [0, 0, 0], 2) })).toBe(33);
    expect(protection.totalPermutationHardpoints({ h: region("head", "Helmet") })).toBe(0);
  });

  it("suggests the standard capacity only for the standard categories", () => {
    expect((["head", "torso", "arm", "leg", "wing", "tail"] as const).map(protection.suggestedPermutationHardpoints)).toEqual([3, 6, 2, 3, null, null]);
  });

  it("keeps Weapon Hardpoints a single Item-wide capacity, independent of regions", () => {
    const view = context.armorContext({ powerType: "standard", weightClass: null, protection: centaur, weaponHardpoints: 8, don: { value: 0, unit: "halfAction" }, doff: { value: 0, unit: "halfAction" } });
    expect(view.protection.totalPermutationHardpoints).toBe(31);
    expect(view.protection.rows.map((r) => r.permutationHardpoints)).toEqual([3, 6, 6, 2, 2, 3, 3, 3, 3]);
    expect(schema()["weaponHardpoints"]!.options).toMatchObject({ integer: true, min: 0 });
  });

  it("presents each row's ratings, derived Universal and capacity", () => {
    const [head] = context.armorContext({ powerType: "standard", weightClass: null, protection: centaur, weaponHardpoints: 0, don: { value: 0, unit: "halfAction" }, doff: { value: 0, unit: "halfAction" } }).protection.rows;
    expect(head).toEqual({
      key: "hd",
      label: "Head",
      typeKey: "DOS100.damageResistance.categories.head",
      placementKey: "DOS100.foundation.bodyLocations.placements.none",
      order: 0,
      piercing: 16,
      slashing: 19,
      bludgeoning: 13,
      universal: 13,
      permutationHardpoints: 3,
    });
  });
});

describe("Protective region editor context", () => {
  const fields = (location: ArmorProtection["location"]) => ({ label: location.label });

  it("starts linked for equal ratings and independent for differentiated ones", () => {
    expect(context.armorProtectionDialogContext("d", region("arm", "A", "left", 0, [20, 20, 20]), fields)).toMatchObject({ linked: true, universal: 20 });
    const medieval = context.armorProtectionDialogContext("d", region("arm", "A", "left", 0, [18, 23, 16], 2), fields);
    expect(medieval).toMatchObject({ linked: false, universal: 16, permutationHardpoints: 2, label: "A" });
    expect(medieval["ratings"]).toEqual([
      { id: "piercing", labelKey: "DOS100.armor.rating.piercing", value: 18 },
      { id: "slashing", labelKey: "DOS100.armor.rating.slashing", value: 23 },
      { id: "bludgeoning", labelKey: "DOS100.armor.rating.bludgeoning", value: 16 },
    ]);
  });
});

describe("Legacy Armor quantity", () => {
  const stored = (quantity: unknown, flags?: Record<string, unknown>) => ({
    type: "armor",
    system: { quantity, carried: true },
    ...(flags ? { flags } : {}),
  });

  it("records a stack's count before the schema drops it, never for a single object", () => {
    expect(migrateLegacyArmorSource(stored(3), "100dos").flags).toEqual({ "100dos": { [LEGACY_QUANTITY_FLAG]: 3 } });
    expect(migrateLegacyArmorSource(stored(0), "100dos").flags).toEqual({ "100dos": { [LEGACY_QUANTITY_FLAG]: 0 } });
    expect("flags" in migrateLegacyArmorSource(stored(1), "100dos")).toBe(false);
    expect("flags" in migrateLegacyArmorSource({ type: "armor", system: { carried: true } }, "100dos")).toBe(false);
    expect("flags" in migrateLegacyArmorSource({ type: "gear", system: { quantity: 3 } }, "100dos")).toBe(false);
  });

  it("is idempotent, and leaves a resolved stack resolved even though the stale quantity is still stored", () => {
    const once = migrateLegacyArmorSource(stored(3, { other: { a: 1 } }), "100dos");
    expect(migrateLegacyArmorSource(JSON.parse(JSON.stringify(once)), "100dos")).toEqual(once);
    expect(once.flags).toEqual({ other: { a: 1 }, "100dos": { [LEGACY_QUANTITY_FLAG]: 3 } });
    const resolved = stored(3, { "100dos": { [LEGACY_QUANTITY_FLAG]: 1 } });
    expect(migrateLegacyArmorSource(resolved, "100dos").flags).toEqual({ "100dos": { [LEGACY_QUANTITY_FLAG]: 1 } });
  });

  it("is pending only for a recorded count other than one", () => {
    expect([pendingLegacyQuantity(3), pendingLegacyQuantity(0), pendingLegacyQuantity(1), pendingLegacyQuantity(undefined)]).toEqual([3, 0, null, null]);
    expect(context.armorContext({ powerType: "standard", weightClass: null, protection: {}, weaponHardpoints: 0, don: { value: 0, unit: "halfAction" }, doff: { value: 0, unit: "halfAction" } }, 0).legacyQuantity).toEqual({ quantity: 0, canSplit: false });
  });

  it("splits a stack of N into N - 1 settled, independent copies that link no children", () => {
    const source = {
      _id: "orig",
      name: "Leather",
      type: "armor",
      system: { carried: true, protection: { a: region("torso", "Torso") } },
      flags: { "100dos": { [LEGACY_QUANTITY_FLAG]: 3, childItemIds: ["c"], supplementItemIds: ["s"] } },
    };
    const copies = legacyStackCopies(source, 3, "100dos", "Actor.x.Item.orig");
    expect(copies).toHaveLength(2);
    for (const copy of copies) {
      expect(copy["_id"]).toBeUndefined();
      expect(copy["flags"]).toEqual({ "100dos": { [LEGACY_QUANTITY_FLAG]: 1 } });
      expect(copy["_stats"]).toEqual({ duplicateSource: "Actor.x.Item.orig" });
      expect(copy["system"]).toEqual(source.system);
    }
    (copies[0]!["system"] as { protection: ArmorProtections }).protection["a"]!.rating.piercing = 9;
    expect(source.system.protection.a.rating.piercing).toBe(0);
    expect(legacyStackCopies(source, 1, "100dos", "u")).toEqual([]);
    expect(legacyStackCopies(source, 0, "100dos", "u")).toEqual([]);
  });
});
