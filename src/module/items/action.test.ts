import { describe, expect, it } from "vitest";
import { ACTION_TYPES, ACTIVATION_TYPES, ATTACK_ACTION_TYPES, ATTACK_CHARACTERISTIC_DEFAULTS, COST_HIDDEN_TYPES, CRITICAL_FAILURE_MAX, CRITICAL_FAILURE_MIN, CRITICAL_SUCCESS_MAX, CRITICAL_SUCCESS_MIN, DAMAGE_DICE, DAMAGE_TYPE_TAGS, DURATION_TYPES, DURATION_VALUE_TYPES, HELD_TYPES, migrateActionsSource, normalizeDamageTypes, normalizeSpecialRules, RANGE_TYPES, RANGE_VALUE_TYPES, shouldRecharge, SPECIAL_RULES, type ActionsPoolUses, type ActionDamage, type ActionUses, type DamageRollContext, type SpecialRuleId } from "./action.js";

describe("ACTION_TYPES", () => {
  it("contains exactly the expected action types in order", () => {
    expect(Object.keys(ACTION_TYPES)).toEqual([
      "meleeAttack",
      "naturalAttack",
      "rangedAttack",
      "thrownAttack",
      "healing",
      "other",
    ]);
  });
});

describe("ACTIVATION_TYPES", () => {
  it("contains exactly the expected activation types", () => {
    expect(Object.keys(ACTIVATION_TYPES)).toEqual([
      "nonaction",
      "passive",
      "free",
      "half",
      "full",
      "reaction",
      "attack",
      "round",
      "minute",
      "hour",
      "special",
    ]);
  });

});

describe("COST_HIDDEN_TYPES", () => {
  const noNumericCost = ["nonaction", "passive", "free", "half", "full", "reaction", "special"] as const;
  const numericCost = ["attack", "round", "minute", "hour"] as const;

  it("hides the numeric cost field for non-quantified types", () => {
    for (const type of noNumericCost) {
      expect(COST_HIDDEN_TYPES.has(type), type).toBe(true);
    }
  });

  it("shows the numeric cost field for quantified types", () => {
    for (const type of numericCost) {
      expect(COST_HIDDEN_TYPES.has(type), type).toBe(false);
    }
  });
});

describe("RANGE_TYPES", () => {
  it("contains exactly the expected range types in order", () => {
    expect(Object.keys(RANGE_TYPES)).toEqual([
      "weapon",
      "none",
      "personal",
      "touch",
      "melee",
      "optimal",
      "meters",
      "special",
      "seeText",
      "unlimited",
    ]);
  });
});

describe("RANGE_VALUE_TYPES", () => {
  it("exposes a value field for meters and special", () => {
    expect(RANGE_VALUE_TYPES.has("meters")).toBe(true);
    expect(RANGE_VALUE_TYPES.has("special")).toBe(true);
  });

  it("does not expose a value field for non-value range types", () => {
    for (const type of ["none", "personal", "touch", "melee", "seeText", "unlimited"] as const) {
      expect(RANGE_VALUE_TYPES.has(type), type).toBe(false);
    }
  });
});

describe("DURATION_TYPES", () => {
  it("contains exactly the expected duration types in order", () => {
    expect(Object.keys(DURATION_TYPES)).toEqual([
      "na",
      "instantaneous",
      "round",
      "minute",
      "hour",
      "day",
      "month",
      "year",
      "permanent",
      "seeText",
      "special",
    ]);
  });

  it("does not contain a turn type", () => {
    expect(Object.keys(DURATION_TYPES)).not.toContain("turn");
  });
});

describe("DURATION_VALUE_TYPES", () => {
  it("exposes a value field for timed and special durations", () => {
    for (const type of ["round", "minute", "hour", "day", "month", "year", "special"] as const) {
      expect(DURATION_VALUE_TYPES.has(type), type).toBe(true);
    }
  });

  it("does not expose a value field for non-timed durations", () => {
    for (const type of ["na", "instantaneous", "permanent", "seeText"] as const) {
      expect(DURATION_VALUE_TYPES.has(type), type).toBe(false);
    }
  });
});

describe("ActionsPoolUses", () => {
  it("formula is a flat string, not a nested object", () => {
    const uses: ActionsPoolUses = { per: "unlimited", value: 0, max: 0, formula: "" };
    expect(typeof uses.formula).toBe("string");
  });
});

describe("ActionUses", () => {
  it("formula is a flat string for maximum uses", () => {
    const uses: ActionUses = {
      per: "unlimited", value: 0, max: 0, formula: "",
      itemCost: { value: 0, formula: "", perAttack: false },
      actionCost: { value: 0, formula: "", perAttack: false },
    };
    expect(typeof uses.formula).toBe("string");
  });

  it("has independent itemCost and actionCost structures", () => {
    const uses: ActionUses = {
      per: "unlimited", value: 0, max: 0, formula: "",
      itemCost: { value: 2, formula: "@str.mod", perAttack: true },
      actionCost: { value: 1, formula: "", perAttack: false },
    };
    expect(uses.itemCost.value).toBe(2);
    expect(uses.itemCost.formula).toBe("@str.mod");
    expect(uses.itemCost.perAttack).toBe(true);
    expect(uses.actionCost.value).toBe(1);
    expect(uses.actionCost.perAttack).toBe(false);
  });
});

describe("ATTACK_ACTION_TYPES", () => {
  it("includes melee, ranged, and thrown attack types", () => {
    expect(ATTACK_ACTION_TYPES.has("meleeAttack")).toBe(true);
    expect(ATTACK_ACTION_TYPES.has("rangedAttack")).toBe(true);
    expect(ATTACK_ACTION_TYPES.has("thrownAttack")).toBe(true);
  });

  it("excludes healing and other", () => {
    expect(ATTACK_ACTION_TYPES.has("healing")).toBe(false);
    expect(ATTACK_ACTION_TYPES.has("other")).toBe(false);
  });
});

describe("HELD_TYPES", () => {
  it("contains exactly Default, One-Handed, and Two-Handed", () => {
    expect(Object.keys(HELD_TYPES)).toEqual(["default", "oneHanded", "twoHanded"]);
  });
});

describe("ATTACK_CHARACTERISTIC_DEFAULTS", () => {
  it("defaults Melee Attack to WFM", () => {
    expect(ATTACK_CHARACTERISTIC_DEFAULTS["meleeAttack"]).toBe("wfm");
  });

  it("defaults Ranged Attack to WFR", () => {
    expect(ATTACK_CHARACTERISTIC_DEFAULTS["rangedAttack"]).toBe("wfr");
  });

  it("defaults Thrown Attack to WFM", () => {
    expect(ATTACK_CHARACTERISTIC_DEFAULTS["thrownAttack"]).toBe("wfm");
  });
});

describe("Critical threshold ranges", () => {
  it("Critical Success slider runs from 1 to 10", () => {
    expect(CRITICAL_SUCCESS_MIN).toBe(1);
    expect(CRITICAL_SUCCESS_MAX).toBe(10);
  });

  it("Critical Failure slider runs from 90 to 100", () => {
    expect(CRITICAL_FAILURE_MIN).toBe(90);
    expect(CRITICAL_FAILURE_MAX).toBe(100);
  });
});

describe("shouldRecharge", () => {
  it("never recharges unlimited or charges periods", () => {
    expect(shouldRecharge("day", "unlimited")).toBe(false);
    expect(shouldRecharge("encounter", "unlimited")).toBe(false);
    expect(shouldRecharge("day", "charges")).toBe(false);
    expect(shouldRecharge("encounter", "charges")).toBe(false);
  });

  describe("encounter period", () => {
    it("recharges from the encounter trigger", () => {
      expect(shouldRecharge("encounter", "encounter")).toBe(true);
    });

    it("recharges from day (daily refill covers encounter uses)", () => {
      expect(shouldRecharge("day", "encounter")).toBe(true);
    });

    it("does not recharge from shorter time-based triggers", () => {
      expect(shouldRecharge("hour", "encounter")).toBe(false);
      expect(shouldRecharge("minute", "encounter")).toBe(false);
    });
  });

  describe("encounter trigger", () => {
    it("only restores encounter-period actions", () => {
      expect(shouldRecharge("encounter", "day")).toBe(false);
      expect(shouldRecharge("encounter", "hour")).toBe(false);
      expect(shouldRecharge("encounter", "minute")).toBe(false);
    });
  });

  describe("day trigger", () => {
    it("restores day, hour, and minute actions", () => {
      expect(shouldRecharge("day", "day")).toBe(true);
      expect(shouldRecharge("day", "hour")).toBe(true);
      expect(shouldRecharge("day", "minute")).toBe(true);
    });
  });

  describe("hour trigger", () => {
    it("restores hour and minute actions", () => {
      expect(shouldRecharge("hour", "hour")).toBe(true);
      expect(shouldRecharge("hour", "minute")).toBe(true);
    });

    it("does not restore day actions", () => {
      expect(shouldRecharge("hour", "day")).toBe(false);
    });
  });

  describe("minute trigger", () => {
    it("restores only minute actions", () => {
      expect(shouldRecharge("minute", "minute")).toBe(true);
    });

    it("does not restore hour or day actions", () => {
      expect(shouldRecharge("minute", "hour")).toBe(false);
      expect(shouldRecharge("minute", "day")).toBe(false);
    });
  });
});

describe("DAMAGE_DICE", () => {
  it("supports D5", () => {
    expect("d5" in DAMAGE_DICE).toBe(true);
  });

  it("supports D10", () => {
    expect("d10" in DAMAGE_DICE).toBe(true);
  });

  it("contains exactly D5 and D10", () => {
    expect(Object.keys(DAMAGE_DICE)).toEqual(["d5", "d10"]);
  });
});

describe("DAMAGE_TYPE_TAGS", () => {
  it("renders Universal as [UD]", () => {
    expect(DAMAGE_TYPE_TAGS["universal"]).toBe("[UD]");
  });

  it("renders Piercing as [PD]", () => {
    expect(DAMAGE_TYPE_TAGS["piercing"]).toBe("[PD]");
  });

  it("renders Bludgeoning as [BD]", () => {
    expect(DAMAGE_TYPE_TAGS["bludgeoning"]).toBe("[BD]");
  });

  it("renders Slashing as [SD]", () => {
    expect(DAMAGE_TYPE_TAGS["slashing"]).toBe("[SD]");
  });

  it("derives a space-separated tag string from multiple types", () => {
    const types = ["piercing", "slashing"] as const;
    const label = types.map(t => DAMAGE_TYPE_TAGS[t]).join(" ");
    expect(label).toBe("[PD] [SD]");
  });
});

describe("normalizeDamageTypes", () => {
  it("normalizes empty selection to [UD]", () => {
    expect(normalizeDamageTypes([])).toEqual(["universal"]);
  });

  it("normalizes Universal selection to [UD] only", () => {
    expect(normalizeDamageTypes(["universal"])).toEqual(["universal"]);
  });

  it("normalizes Universal plus other types to [UD] only", () => {
    expect(normalizeDamageTypes(["universal", "piercing"])).toEqual(["universal"]);
  });

  it("normalizes all three physical types to [UD]", () => {
    expect(normalizeDamageTypes(["piercing", "bludgeoning", "slashing"])).toEqual(["universal"]);
  });

  it("preserves a single physical type", () => {
    expect(normalizeDamageTypes(["piercing"])).toEqual(["piercing"]);
    expect(normalizeDamageTypes(["bludgeoning"])).toEqual(["bludgeoning"]);
    expect(normalizeDamageTypes(["slashing"])).toEqual(["slashing"]);
  });

  it("preserves any valid two-type physical combination", () => {
    expect(normalizeDamageTypes(["piercing", "bludgeoning"])).toEqual(["piercing", "bludgeoning"]);
    expect(normalizeDamageTypes(["piercing", "slashing"])).toEqual(["piercing", "slashing"]);
    expect(normalizeDamageTypes(["bludgeoning", "slashing"])).toEqual(["bludgeoning", "slashing"]);
  });
});

describe("ActionDamage", () => {
  it("defaults damage types to [UD]", () => {
    const damage: ActionDamage = {
      dice: { count: "0", die: "d5" },
      base: "",
      pierce: "",
      types: ["universal"],
      specialDamageBonus: "",
    };
    expect(damage.types).toEqual(["universal"]);
  });

  it("dice count is a formula, and may be 0", () => {
    const damage: ActionDamage = {
      dice: { count: "0", die: "d10" },
      base: "8",
      pierce: "",
      types: ["universal"],
      specialDamageBonus: "",
    };
    expect(damage.dice.count).toBe("0");
  });

  it("includes specialDamageBonus defaulting to empty string", () => {
    const damage: ActionDamage = {
      dice: { count: "1", die: "d10" },
      base: "",
      pierce: "",
      types: ["universal"],
      specialDamageBonus: "",
    };
    expect(damage.specialDamageBonus).toBe("");
  });

  it("accepts a formula string for specialDamageBonus", () => {
    const damage: ActionDamage = {
      dice: { count: "1", die: "d10" },
      base: "",
      pierce: "",
      types: ["universal"],
      specialDamageBonus: "2D10",
    };
    expect(damage.specialDamageBonus).toBe("2D10");
  });
});

describe("DamageRollContext", () => {
  it("tracks maxD5 and maxD10 separately", () => {
    const ctx: DamageRollContext = { maxD5: 2, maxD10: 1, maxDice: 3 };
    expect(ctx.maxD5).toBe(2);
    expect(ctx.maxD10).toBe(1);
  });

  it("maxDice equals maxD5 + maxD10", () => {
    const ctx: DamageRollContext = { maxD5: 2, maxD10: 1, maxDice: 3 };
    expect(ctx.maxDice).toBe(ctx.maxD5 + ctx.maxD10);
  });
});

describe("SPECIAL_RULES", () => {
  const ids = Object.keys(SPECIAL_RULES) as SpecialRuleId[];

  it("contains exactly 33 entries", () => {
    expect(ids).toHaveLength(33);
  });

  it("has 17 valued rules", () => {
    const valued = ids.filter(id => SPECIAL_RULES[id].hasValue);
    expect(valued).toHaveLength(17);
    for (const id of ["acid", "airburst", "blast", "cryo", "diceMinimum", "electrified", "emp", "flame", "gravimetric", "gravity", "kill", "needle", "overheat", "rechargeRate", "spin", "stun", "tranquilize"] as SpecialRuleId[]) {
      expect(SPECIAL_RULES[id]?.hasValue, id).toBe(true);
    }
  });

  it("has 16 boolean rules", () => {
    const booleans = ids.filter(id => !SPECIAL_RULES[id].hasValue);
    expect(booleans).toHaveLength(16);
    for (const id of ["arrow", "cauterize", "hardlight", "headshot", "homing", "kinetic", "longBarrel", "nonlethal", "penetrating", "shortRangePenalty", "singleUse", "slow", "spike", "spread", "sticky", "vehicleLock"] as SpecialRuleId[]) {
      expect(SPECIAL_RULES[id]?.hasValue, id).toBe(false);
    }
  });

  it("every entry has a non-empty i18n key", () => {
    for (const id of ids) {
      expect(SPECIAL_RULES[id]?.name, id).toBeTruthy();
    }
  });
});

describe("normalizeSpecialRules", () => {
  it("produces an empty object when all rows are inherit", () => {
    const result = normalizeSpecialRules([
      { id: "blast", mode: "inherit" },
      { id: "hardlight", mode: "inherit" },
    ]);
    expect(result).toEqual({});
  });

  it("omits inherit rows from the result", () => {
    const result = normalizeSpecialRules([
      { id: "blast", mode: "inherit" },
      { id: "acid", mode: "disabled" },
    ]);
    expect("blast" in result).toBe(false);
    expect(result.acid).toEqual({ mode: "disabled" });
  });

  it("persists disabled as { mode: 'disabled' } with no formula", () => {
    const result = normalizeSpecialRules([{ id: "blast", mode: "disabled", formula: "8" }]);
    expect(result.blast).toEqual({ mode: "disabled" });
    expect((result.blast as { formula?: string }).formula).toBeUndefined();
  });

  it("persists boolean override as { mode: 'override' } with no formula", () => {
    const result = normalizeSpecialRules([{ id: "hardlight", mode: "override", formula: "ignored" }]);
    expect(result.hardlight).toEqual({ mode: "override" });
    expect((result.hardlight as { formula?: string }).formula).toBeUndefined();
  });

  it("persists valued override with formula when formula is non-empty", () => {
    const result = normalizeSpecialRules([{ id: "blast", mode: "override", formula: "8" }]);
    expect(result.blast).toEqual({ mode: "override", formula: "8" });
  });

  it("omits formula key when valued override formula is empty", () => {
    const result = normalizeSpecialRules([{ id: "blast", mode: "override", formula: "" }]);
    expect(result.blast).toEqual({ mode: "override" });
    expect((result.blast as { formula?: string }).formula).toBeUndefined();
  });

  it("trims whitespace-only formula to empty, omitting the key", () => {
    const result = normalizeSpecialRules([{ id: "blast", mode: "override", formula: "   " }]);
    expect(result.blast).toEqual({ mode: "override" });
    expect((result.blast as { formula?: string }).formula).toBeUndefined();
  });

  it("trims leading and trailing whitespace from formula", () => {
    const result = normalizeSpecialRules([{ id: "blast", mode: "override", formula: "  8  " }]);
    expect(result.blast).toEqual({ mode: "override", formula: "8" });
  });

  it("handles mixed modes correctly", () => {
    const result = normalizeSpecialRules([
      { id: "acid", mode: "override", formula: "3" },
      { id: "hardlight", mode: "disabled" },
      { id: "penetrating", mode: "inherit" },
      { id: "blast", mode: "override", formula: "" },
    ]);
    expect(result.acid).toEqual({ mode: "override", formula: "3" });
    expect(result.hardlight).toEqual({ mode: "disabled" });
    expect("penetrating" in result).toBe(false);
    expect(result.blast).toEqual({ mode: "override" });
  });

  it("accepts formula strings with characteristic references", () => {
    const formula = "8 + floor(@characteristics.str.mod / 2)";
    const result = normalizeSpecialRules([{ id: "stun", mode: "override", formula }]);
    expect(result.stun).toEqual({ mode: "override", formula });
  });
});

describe("migrateActionsSource", () => {
  // An old MA5C: its Action "Fire Weapon" still holds the retired
  // attack-level name "Attack", populated or blank.
  const legacy = () => ({
    pinned: true,
    items: {
      fire: {
        id: "fire", name: "Fire Weapon", identifier: "fireWeapon", type: "rangedAttack", description: "<p>Full auto.</p>",
        attack: { name: "Attack", held: "twoHanded", characteristic: "wfr", bonus: "10", critical: { success: 5, failure: 98 }, materials: ["Steel"], properties: null },
      },
      blank: { id: "blank", name: "Butt Stroke", type: "meleeAttack", attack: { name: "", held: "default", characteristic: "wfm", bonus: "", critical: { success: 1, failure: 100 } } },
      other: { id: "other", name: "Reload", type: "other" },
    },
  });

  it("drops the retired attack-level name, keeping the Action's name and everything else authored", () => {
    const migrated = migrateActionsSource(legacy()) as ReturnType<typeof legacy>;
    expect("name" in migrated.items.fire.attack).toBe(false);
    expect("name" in migrated.items.blank.attack).toBe(false);
    const expected = legacy();
    const withoutName = ({ name, ...rest }: { name: string } & Record<string, unknown>) => (void name, rest);
    const fireAttack = withoutName(expected.items.fire.attack);
    const blankAttack = withoutName(expected.items.blank.attack);
    expect(migrated).toEqual({
      ...expected,
      items: { ...expected.items, fire: { ...expected.items.fire, attack: fireAttack }, blank: { ...expected.items.blank, attack: blankAttack } },
    });
  });

  it("is idempotent, and leaves an Action without an attack alone", () => {
    const once = migrateActionsSource(legacy());
    expect(migrateActionsSource(structuredClone(once))).toEqual(once);
    expect((once as ReturnType<typeof legacy>).items.other).toEqual({ id: "other", name: "Reload", type: "other" });
  });
});
