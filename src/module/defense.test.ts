import { describe, expect, it } from "vitest";
import { type Defense, type DefenseMatch, blankCriterion, blankDefense, defenseApplies, defenseErrors, defenseMatches, removeDefense, shapeDefense, upsertDefense } from "./defense.js";

const match = (overrides: Partial<DefenseMatch> = {}): DefenseMatch => ({ all: [], any: [], exclude: [], ...overrides });
const silver = { type: "material", value: "Silver" } as const;

function defense(overrides: Partial<Defense> = {}): Defense {
  return { ...blankDefense("d", "Defense"), ...overrides };
}

// Monster Catalog p. 27: halves non-silver damage; +1D10 from silver.
const werebeastResistance = defense({ name: "Non-Silver", match: match({ exclude: [silver] }), operation: { kind: "numeric", type: "scale", value: "0.5", stage: "beforeDr" } });
const werebeastVulnerability = defense({ classification: "vulnerability", name: "Silver", match: match({ all: [silver] }), operation: { kind: "numeric", type: "add", value: "1D10", stage: "afterDr" } });

describe("defenseMatches", () => {
  it("applies an empty match unconditionally within its domain", () => {
    expect(defenseMatches(match(), { domain: "attack", materials: [] })).toBe("match");
  });

  it("requires every all, at least one any, and no exclude, applying once however many hold", () => {
    const m = match({
      all: [{ type: "damageType", value: "piercing" }],
      any: [silver, { type: "property", value: "Blessed" }],
      exclude: [{ type: "specialRule", value: "kill" }],
    });
    const attack = { domain: "attack" as const, damageTypes: ["piercing" as const], specialRules: [], materials: ["silver"], properties: ["blessed"] };
    expect(defenseMatches(m, attack)).toBe("match");
    expect(defenseMatches(m, { ...attack, damageTypes: ["slashing"] })).toBe("noMatch");
    expect(defenseMatches(m, { ...attack, materials: [], properties: [] })).toBe("noMatch");
    expect(defenseMatches(m, { ...attack, specialRules: ["kill"] })).toBe("noMatch");
  });

  it("never treats a dimension the event doesn't describe as a match", () => {
    expect(defenseMatches(match({ all: [silver] }), { domain: "attack" })).toBe("undetermined");
    expect(defenseMatches(match({ exclude: [silver] }), { domain: "attack" })).toBe("undetermined");
    expect(defenseMatches(match({ any: [silver] }), { domain: "attack" })).toBe("undetermined");
    // …unless criteria it can judge already fail it.
    expect(defenseMatches(match({ all: [{ type: "actionType", value: "meleeAttack" }, silver] }), { domain: "attack", actionType: "rangedAttack" })).toBe("noMatch");
  });

  it("matches a werebeast's resistance and vulnerability on disjoint attacks", () => {
    const silverAttack = { domain: "attack" as const, materials: ["Silver"] };
    const steelAttack = { domain: "attack" as const, materials: ["Steel"] };
    expect([defenseApplies(werebeastResistance, silverAttack), defenseApplies(werebeastVulnerability, silverAttack)]).toEqual(["noMatch", "match"]);
    expect([defenseApplies(werebeastResistance, steelAttack), defenseApplies(werebeastVulnerability, steelAttack)]).toEqual(["match", "noMatch"]);
  });

  it("answers only its own domain, and a descriptive Defense answers nothing", () => {
    const poison = defense({ classification: "immunity", target: "conditionApplication", operation: { kind: "prevent" }, match: match({ any: [{ type: "condition", value: "Poison" }] }) });
    expect(defenseApplies(poison, { domain: "condition", conditions: ["poison"] })).toBe("match");
    expect(defenseApplies(poison, { domain: "condition", conditions: ["disease"] })).toBe("noMatch");
    expect(defenseApplies(poison, { domain: "attack", materials: [] })).toBe("noMatch");
    expect(defenseApplies(defense({ target: "descriptive", operation: null }), { domain: "attack" })).toBe("noMatch");
  });

  it("answers only the exposure or Special Rule its target names, undetermined when the event doesn't say", () => {
    const radiation = defense({ target: "environmentalExposure", exposure: "Radiation", operation: { kind: "numeric", type: "add", value: "-3" } });
    expect(defenseApplies(radiation, { domain: "environment", exposure: "radiation" })).toBe("match");
    expect(defenseApplies(radiation, { domain: "environment", exposure: "Vacuum" })).toBe("noMatch");
    expect(defenseApplies(radiation, { domain: "environment" })).toBe("undetermined");
    const headshot = defense({ classification: "immunity", target: "specialRule", rule: "headshot", operation: { kind: "suppress" } });
    expect(defenseApplies(headshot, { domain: "attack", specialRules: ["headshot", "flame"] })).toBe("match");
    expect(defenseApplies(headshot, { domain: "attack", specialRules: ["flame"] })).toBe("noMatch");
    expect(defenseApplies(headshot, { domain: "attack" })).toBe("undetermined");
    // A failing criterion still decides when the rule can't be judged.
    expect(defenseApplies({ ...headshot, match: match({ all: [silver] }) }, { domain: "attack", materials: ["Steel"] })).toBe("noMatch");
  });
});

describe("defenseErrors", () => {
  it("accepts the reference examples", () => {
    const examples: Defense[] = [
      werebeastResistance,
      werebeastVulnerability,
      // Gestalt Anatomy: Headshot doesn't apply; Special Damage is prevented.
      defense({ classification: "immunity", target: "specialRule", rule: "headshot", operation: { kind: "suppress" } }),
      defense({ classification: "immunity", target: "specialDamage", operation: { kind: "prevent" } }),
      // Boss Resistance: Special Damage Effects, not Special Damage.
      defense({ classification: "immunity", target: "specialDamageEffects", operation: { kind: "prevent" } }),
      // Anti-Magic: spell damage after DR.
      defense({ target: "damage", operation: { kind: "numeric", type: "scale", value: "0.5", stage: "afterDr" }, match: match({ all: [{ type: "property", value: "Spell" }] }) }),
      // Hyper Hearing: deafening lasts three times as long.
      defense({ classification: "vulnerability", target: "conditionDuration", operation: { kind: "numeric", type: "scale", value: "3" }, match: match({ all: [{ type: "condition", value: "deafened" }] }) }),
      // Radiation Resistance.
      defense({ target: "environmentalExposure", exposure: "Radiation", operation: { kind: "numeric", type: "add", value: "-3" } }),
      // Silver as a Relic: adjudicated by hand.
      defense({ classification: "vulnerability", target: "descriptive", operation: null, stacking: "werebeast-silver" }),
    ];
    for (const example of examples) expect(defenseErrors(example)).toEqual([]);
  });

  it("refuses combinations a target can't execute", () => {
    // Pierce can't be prevented; Special Damage Effects can't be scaled.
    expect(defenseErrors(defense({ target: "pierce", operation: { kind: "prevent" } }))).toContain("operation");
    expect(defenseErrors(defense({ target: "specialDamageEffects", operation: { kind: "numeric", type: "scale", value: "0" } }))).toContain("operation");
    // A damage modifier needs its stage; a non-damage one has none.
    expect(defenseErrors(defense({ operation: { kind: "numeric", type: "scale", value: "0.5" } }))).toContain("stage");
    expect(defenseErrors(defense({ target: "pierce", operation: { kind: "numeric", type: "add", value: "-2", stage: "beforeDr" } }))).toContain("stage");
    expect(defenseErrors(defense({ operation: { kind: "numeric", type: "scale", value: " ", stage: "beforeDr" } }))).toContain("operand");
    // A Special Rule target names its rule; nothing else does.
    expect(defenseErrors(defense({ target: "specialRule", operation: { kind: "suppress" } }))).toContain("rule");
    expect(defenseErrors(defense({ rule: "headshot" }))).toContain("rule");
    expect(defenseErrors(defense({ target: "environmentalExposure", operation: { kind: "numeric", type: "add", value: "-3" } }))).toContain("exposure");
    // A descriptive Defense has no operation.
    expect(defenseErrors(defense({ target: "descriptive" }))).toContain("operation");
    // A numeric modifier only on a Special Rule with a numerical parameter.
    expect(defenseErrors(defense({ target: "specialRule", rule: "headshot", operation: { kind: "numeric", type: "add", value: "-1" } }))).toContain("operation");
    expect(defenseErrors(defense({ target: "specialRule", rule: "flame", operation: { kind: "numeric", type: "add", value: "-1" } }))).toEqual([]);
  });

  it("refuses criteria outside the target's domain, unknown vocabulary, a blank name or stacking identity", () => {
    expect(defenseErrors(defense({ match: match({ all: [{ type: "condition", value: "Poison" }] }) }))).toContain("criterionDomain");
    expect(defenseErrors(defense({ match: match({ all: [{ type: "damageType", value: "fire" as never }] }) }))).toContain("criterion");
    expect(defenseErrors(defense({ match: match({ any: [{ type: "material", value: "  " }] }) }))).toContain("criterion");
    expect(defenseErrors(defense({ name: " " }))).toContain("blankName");
    expect(defenseErrors(defense({ stacking: " " }))).toContain("stacking");
  });
});

describe("shapeDefense", () => {
  it("keeps what fits a new target and replaces what doesn't, so the result is valid in shape", () => {
    const silverScale = defense({ match: match({ all: [silver], any: [{ type: "condition", value: "Poison" }] }) });
    const pierce = shapeDefense(silverScale, "pierce");
    expect(pierce.operation).toEqual({ kind: "numeric", type: "scale", value: "0.5" });
    expect(pierce.match).toEqual({ all: [silver], any: [], exclude: [] });
    const immune = shapeDefense(silverScale, "conditionApplication");
    expect(immune).toMatchObject({ operation: { kind: "prevent" }, match: { all: [], any: [{ type: "condition", value: "Poison" }] } });
    // Headshot has no numerical parameter: only suppression is possible.
    expect(shapeDefense(silverScale, "specialRule")).toMatchObject({ rule: "headshot", operation: { kind: "suppress" } });
    // Flame X's value can be modified: the numeric operation stays, without a stage.
    const flame = shapeDefense({ ...silverScale, rule: "flame" }, "specialRule");
    expect(flame).toMatchObject({ rule: "flame", operation: { kind: "numeric", type: "scale", value: "0.5" } });
    expect(flame.operation).not.toHaveProperty("stage");
    expect(defenseErrors(flame)).toEqual([]);
    // Changing the rule to one without a value reshapes the operation.
    expect(shapeDefense({ ...flame, rule: "headshot" }, "specialRule").operation).toEqual({ kind: "suppress" });
    expect(shapeDefense(silverScale, "specialRule", "suppress").operation).toEqual({ kind: "suppress" });
    expect(shapeDefense(silverScale, "descriptive")).toMatchObject({ operation: null, rule: null });
    // Back to damage with a numeric kind: a stage again.
    expect(shapeDefense(pierce, "damage", "numeric").operation).toEqual({ kind: "numeric", type: "scale", value: "0.5", stage: "beforeDr" });
    expect(shapeDefense(silverScale, "damage", "prevent").operation).toEqual({ kind: "prevent" });
    for (const shaped of [pierce, immune, shapeDefense(silverScale, "descriptive")]) expect(defenseErrors(shaped)).toEqual([]);
  });

  it("starts a criterion of a closed vocabulary at its first value and an open one blank", () => {
    expect(blankCriterion("damageType")).toEqual({ type: "damageType", value: "universal" });
    expect(blankCriterion("material")).toEqual({ type: "material", value: "" });
  });
});

describe("Defense lists", () => {
  it("adds, replaces by id and removes", () => {
    const a = defense({ id: "a" });
    const b = defense({ id: "b" });
    expect(upsertDefense([a], b).map((d) => d.id)).toEqual(["a", "b"]);
    expect(upsertDefense([a, b], { ...a, name: "Edited" })[0]!.name).toBe("Edited");
    expect(removeDefense([a, b], "a")).toEqual([b]);
  });
});
