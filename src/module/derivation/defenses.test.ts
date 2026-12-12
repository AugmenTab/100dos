import { describe, expect, it } from "vitest";
import { type Defense, blankDefense } from "../defense.js";
import { collectActorItems } from "./collect.js";
import { defenseSection, prepareDefenses } from "./defenses.js";
import { active, physicalView } from "./test-items.js";

function defense(id: string, overrides: Partial<Defense> = {}): Defense {
  return { ...blankDefense(id, id), ...overrides };
}

const silverWard = defense("ward", { name: "Non-Silver", match: { all: [], any: [], exclude: [{ type: "material", value: "Silver" }] } });
const poisonImmunity = defense("poison", { classification: "immunity", target: "conditionApplication", operation: { kind: "prevent" }, match: { all: [], any: [{ type: "condition", value: "Poison" }], exclude: [] } });

function stage(items: Parameters<typeof collectActorItems>[0]) {
  const collection = collectActorItems(items, []);
  return prepareDefenses(collection.defenses);
}

describe("prepareDefenses", () => {
  it("gathers Defenses from contributing Items only, with provenance, and never from an inactive or unequipped one", () => {
    const result = stage([
      active("trait", "trait", { name: "Lycanthropy", system: { defenses: [silverWard] } }),
      active("effect", "effect", { name: "Antivenom", system: { defenses: [poisonImmunity] } }),
      active("off", "trait", { system: { active: false, defenses: [defense("x")] } }),
      physicalView("cloak", "gear", { equipped: false, system: { defenses: [defense("y")] } }),
    ]);
    expect(result.defenses.map((d) => [d.itemId, d.sourceLabel, d.defense.id, d.section])).toEqual([
      ["trait", "Lycanthropy", "ward", "damage.resistance"],
      ["effect", "Antivenom", "poison", "condition.immunity"],
    ]);
  });

  it("represents one stacking identity once, keeping every source; distinct or absent identities stand alone", () => {
    const shared = (id: string) => defense(id, { stacking: "Thick Hide" });
    // The second member is authored differently: it keeps its own definition.
    const stronger = { ...shared("b1"), stacking: "thick-hide", operation: { kind: "numeric" as const, type: "scale" as const, value: "0.25", stage: "afterDr" as const } };
    const result = stage([
      active("a", "trait", { system: { defenses: [shared("a1"), defense("solo")] } }),
      active("b", "trait", { system: { defenses: [stronger, defense("solo")] } }),
    ]);
    expect(result.defenses.map((d) => d.defense.id)).toEqual(["a1", "solo", "solo"]);
    expect(result.defenses[0]!.stacking).toEqual({
      key: "thick hide",
      members: [
        { itemId: "a", defenseId: "a1", sourceLabel: "a", defense: shared("a1") },
        { itemId: "b", defenseId: "b1", sourceLabel: "b", defense: stronger },
      ],
    });
    // The same name is not the same identity.
    expect(result.defenses[1]!.stacking).toBeNull();
  });

  it("leaves the authored Defense untouched: no dice rolled, nothing evaluated", () => {
    const bite = defense("bite", { classification: "vulnerability", operation: { kind: "numeric", type: "add", value: "1D10", stage: "afterDr" } });
    const items = [active("t", "trait", { system: { defenses: [bite] } })];
    const before = JSON.stringify(items);
    expect(stage(items).defenses[0]!.defense).toBe(bite);
    expect(JSON.stringify(items)).toBe(before);
  });
});

describe("defenseSection", () => {
  it("files Defenses by domain and classification, Special Damage Effects with damage and exposure with conditions", () => {
    expect(defenseSection(defense("a", { classification: "immunity", target: "specialDamageEffects", operation: { kind: "prevent" } }))).toBe("damage.immunity");
    expect(defenseSection(defense("b", { classification: "immunity", target: "specialRule", rule: "headshot", operation: { kind: "suppress" } }))).toBe("specialRule.immunity");
    expect(defenseSection(defense("c", { target: "environmentalExposure", exposure: "Radiation" }))).toBe("condition.resistance");
    expect(defenseSection(defense("d", { classification: "vulnerability", target: "descriptive", operation: null }))).toBe("descriptive");
  });
});
