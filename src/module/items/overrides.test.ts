import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type AttackOverrides, attackOverridesErrors, damageOverridesErrors, numericOverrideRows, overridesFromEditor, summarizeOverrides, takenOverrides } from "./overrides.js";
import { applySpecialRuleOverride, authoredSpecialRuleText, specialRuleModes, specialRuleText, specialRulesErrors } from "./special-rules.js";

// Keys read as themselves, except the shared Special Rule patterns, which
// are the real ones: what a summary is built from.
const patterns = (JSON.parse(readFileSync("src/lang/en.json", "utf8")) as { DOS100: { specialRule: Record<string, string> } }).DOS100.specialRule;
const identity = (key: string) => (key.startsWith("DOS100.specialRule.") ? patterns[key.slice("DOS100.specialRule.".length)]! : key);

describe("Special Rule overrides", () => {
  it("adds to an absent numeric rule as though it were zero", () => {
    expect(applySpecialRuleOverride(null, { mode: "add", formula: "2" }, 2)).toBe(2);
    expect(applySpecialRuleOverride(3, { mode: "add", formula: "2" }, 2)).toBe(5);
  });

  it("never establishes a rule by scaling", () => {
    expect(applySpecialRuleOverride(null, { mode: "scale", formula: "2" }, 2)).toBeNull();
    expect(applySpecialRuleOverride(3, { mode: "scale", formula: "2" }, 2)).toBe(6);
  });

  it("disables and overrides", () => {
    expect(applySpecialRuleOverride(3, { mode: "disabled" })).toBeNull();
    expect(applySpecialRuleOverride(null, { mode: "override" })).toBe(true);
    expect(applySpecialRuleOverride(3, { mode: "override", formula: "7" }, 7)).toBe(7);
  });

  it("offers add and scale only for valued rules", () => {
    expect(specialRuleModes("blast")).toContain("add");
    expect(specialRuleModes("headshot")).not.toContain("add");
    expect(specialRuleModes("shortRangePenalty")).not.toContain("scale");
  });

  it("rejects add on a boolean rule and unknown rules", () => {
    expect(specialRulesErrors({ headshot: { mode: "add", formula: "1" } }, "r")).not.toEqual([]);
    expect(specialRulesErrors({ nope: { mode: "disabled" } }, "r")).not.toEqual([]);
    expect(specialRulesErrors({ blast: { mode: "scale", formula: "2" } }, "r")).toEqual([]);
  });
});

describe("overridesFromEditor", () => {
  it("keeps only complete rows the scope allows", () => {
    const result = overridesFromEditor({
      numeric: {
        "dice.count": { operation: "add", value: "1" },
        pierce: { operation: "set", value: " " },
        toHit: { operation: "add", value: "5" },
        baseDamage: { operation: "inherit", value: "9" },
      },
      die: "d5",
    }, "damage");
    expect(result).toEqual({ dice: { count: { type: "add", value: "1" }, die: "d5" } });
  });

  it("allows to-hit and range in attack scope", () => {
    const result = overridesFromEditor({ numeric: { toHit: { operation: "add", value: "5" }, "range.max": { operation: "scale", value: "2" } } }, "attack");
    expect(result).toEqual({ toHit: { type: "add", value: "5" }, range: { max: { type: "scale", value: "2" } } });
    expect(numericOverrideRows(result, "attack").find((row) => row.id === "toHit")).toMatchObject({ operation: "add", value: "5" });
  });
});

describe("what a known Attack takes", () => {
  it("leaves out range, or damage, in the rows and in what is kept", () => {
    const all: AttackOverrides = { toHit: { type: "add", value: "5" }, pierce: { type: "add", value: "1" }, dice: { die: "d5" }, damageTypes: ["piercing"], range: { max: { type: "set", value: "1" } }, specialRules: { headshot: { mode: "disabled" } } };
    const ids = (takes: { damage: boolean; range: boolean }) => numericOverrideRows(all, "attack", takes).map((r) => r.id);
    expect(ids({ damage: true, range: false })).toEqual(["dice.count", "baseDamage", "pierce", "specialDamage", "toHit"]);
    expect(ids({ damage: false, range: true })).toEqual(["toHit", "range.min", "range.max"]);
    expect(Object.keys(takenOverrides(all, { damage: true, range: false }))).toEqual(["toHit", "pierce", "dice", "damageTypes", "specialRules"]);
    expect(Object.keys(takenOverrides(all, { damage: false, range: false }))).toEqual(["toHit", "specialRules"]);
    expect(takenOverrides(all, { damage: true, range: true })).toEqual(all);
  });
});

describe("validation and summary", () => {
  it("rejects attack-only targets in damage scope", () => {
    expect(damageOverridesErrors({ toHit: { type: "add", value: "1" } }, "o")).not.toEqual([]);
    expect(attackOverridesErrors({ toHit: { type: "add", value: "1" } }, "o")).toEqual([]);
    expect(attackOverridesErrors({ pierce: { type: "add" } }, "o")).not.toEqual([]);
  });

  it("summarizes each override on one line", () => {
    expect(summarizeOverrides({ pierce: { type: "add", value: "2" }, specialRules: { headshot: { mode: "disabled" } } }, identity))
      .toEqual(["DOS100.overrides.target.pierce +2", "− DOS100.action.specialRules.headshot"]);
  });

  it("reads a Special Rule as Name (value) everywhere: numeric, zero, unresolved, without a value, and each authored operation", () => {
    const format = (key: string, data: Record<string, string>) => identity(key).replace(/\{(\w+)\}/g, (token, name: string) => data[name] ?? token);
    expect(specialRuleText(format, "Acid", "2")).toBe("Acid (2)");
    expect(specialRuleText(format, "Kill", "0")).toBe("Kill (0)");
    expect(specialRuleText(format, "Blast", "?")).toBe("Blast (?)");
    expect(specialRuleText(format, "Headshot", null)).toBe("Headshot");
    expect(authoredSpecialRuleText(format, "Flame", { mode: "override", formula: "3" })).toBe("Flame (=3)");
    expect(authoredSpecialRuleText(format, "Flame", { mode: "override", formula: "0" })).toBe("Flame (=0)");
    expect(authoredSpecialRuleText(format, "Flame", { mode: "add", formula: "-1" })).toBe("Flame (-1)");
    expect(authoredSpecialRuleText(format, "Flame", { mode: "add", formula: "1" })).toBe("Flame (+1)");
    expect(authoredSpecialRuleText(format, "Flame", { mode: "scale", formula: "2" })).toBe("Flame (×2)");
    expect(authoredSpecialRuleText(format, "Headshot", { mode: "override" })).toBe("+ Headshot");
    expect(authoredSpecialRuleText(format, "Headshot", { mode: "disabled" })).toBe("− Headshot");
    expect(authoredSpecialRuleText(format, "Flame", { mode: "add", formula: "@agi.mod + 100" }, (f) => `${f.slice(0, 4)}…`)).toBe("Flame (+@agi…)");
  });

  it("puts a special rule's operator and value in parentheses", () => {
    const rules = {
      acid: { mode: "override", formula: "2" },
      blast: { mode: "add", formula: "2" },
      cryo: { mode: "scale", formula: "2" },
      headshot: { mode: "override" },
    } as const;
    expect(summarizeOverrides({ specialRules: rules }, identity)).toEqual([
      "DOS100.action.specialRules.acid (=2)",
      "DOS100.action.specialRules.blast (+2)",
      "DOS100.action.specialRules.cryo (×2)",
      "+ DOS100.action.specialRules.headshot",
    ]);
  });
});
