import { describe, expect, it } from "vitest";
import type { ActionSpecialRules } from "../items/special-rules.js";
import { effectiveSpecialRules } from "./special-rule-evaluation.js";

const scope = new Map<string, number | null>([["str.mod", 3], ["agi.mod", null]]);
const run = (...layers: ActionSpecialRules[]) => effectiveSpecialRules(layers.map((rules, i) => ({ source: `L${i}`, rules })), scope);
const rule = (rules: ReturnType<typeof run>, id: string) => rules.find((r) => r.id === id);

describe("effective Special Rules", () => {
  it("follow the override table", () => {
    const flame2 = { flame: { mode: "override", formula: "2" } } as const;
    const blast4 = { blast: { mode: "override", formula: "4" } } as const;
    expect(rule(run({ headshot: { mode: "override" } }, { headshot: { mode: "disabled" } }), "headshot")).toBeUndefined();
    expect(rule(run(flame2, { flame: { mode: "add", formula: "1" } }), "flame")).toMatchObject({ value: 3, unresolved: false });
    expect(rule(run(blast4, { blast: { mode: "scale", formula: "2" } }), "blast")).toMatchObject({ value: 8 });
    expect(rule(run(blast4, { blast: { mode: "override", formula: "2" } }), "blast")).toMatchObject({ value: 2 });
    expect(rule(run({}, { flame: { mode: "add", formula: "2" } }), "flame")).toMatchObject({ value: 2 });
    expect(rule(run({}, { flame: { mode: "scale", formula: "2" } }), "flame")).toBeUndefined();
  });

  it("keep their steps and sources for the breakdown", () => {
    const flame = rule(run({ flame: { mode: "override", formula: "2" } }, { flame: { mode: "add", formula: "1" } }), "flame")!;
    expect(flame.steps).toEqual([
      { source: "L0", operation: "set", operand: 2 },
      { source: "L1", operation: "add", operand: 1 },
    ]);
  });

  it("keep boolean rules as enabled, without a value", () => {
    expect(rule(run({ penetrating: { mode: "override" } }), "penetrating")).toMatchObject({ hasValue: false, value: null, unresolved: false });
  });

  it("tell a numeric rule enabled without a value from one set to zero", () => {
    expect(rule(run({ stun: { mode: "override" } }), "stun")).toMatchObject({ hasValue: true, value: null, unresolved: false });
    expect(rule(run({ stun: { mode: "override", formula: "0" } }), "stun")).toMatchObject({ value: 0 });
    // Scaling a valueless rule leaves it valueless; adding counts it as 0.
    expect(rule(run({ stun: { mode: "override" } }, { stun: { mode: "scale", formula: "2" } }), "stun")).toMatchObject({ value: null, unresolved: false });
    expect(rule(run({ stun: { mode: "override" } }, { stun: { mode: "add", formula: "2" } }), "stun")).toMatchObject({ value: 2 });
  });

  it("evaluate operands in the Actor's scope and keep a failure unresolved, never 0 or 1", () => {
    expect(rule(run({ flame: { mode: "override", formula: "@str.mod" } }), "flame")).toMatchObject({ value: 3 });
    const broken = rule(run({ blast: { mode: "override", formula: "4" } }, { blast: { mode: "scale", formula: "@agi.mod" } }), "blast")!;
    expect(broken).toMatchObject({ value: null, unresolved: true });
    expect(broken.problems).toEqual([{ source: "L1", formula: "@agi.mod", error: { kind: "unavailableReference", reference: "@agi.mod" } }]);
    // Add can't resolve it; an Override with a value replaces it.
    const stillBroken = run({ blast: { mode: "add", formula: "@agi.mod" } }, { blast: { mode: "add", formula: "1" } });
    expect(rule(stillBroken, "blast")).toMatchObject({ value: null, unresolved: true });
    expect(rule(run({ blast: { mode: "add", formula: "@agi.mod" } }, { blast: { mode: "override", formula: "5" } }), "blast")).toMatchObject({ value: 5, unresolved: false });
  });

  it("leave a sum or product that isn't finite unresolved, with the problem", () => {
    const big = "9".repeat(300);
    const scaled = rule(run({ blast: { mode: "override", formula: big } }, { blast: { mode: "scale", formula: big } }), "blast")!;
    expect(scaled).toMatchObject({ value: null, unresolved: true, problems: [{ source: "L1", formula: big, error: { kind: "notFinite" } }] });
    // About 1.7e308 each: finite, their sum isn't.
    const near = `17${"0".repeat(307)}`;
    expect(rule(run({ blast: { mode: "override", formula: near } }, { blast: { mode: "add", formula: near } }), "blast")).toMatchObject({ value: null, unresolved: true, problems: [{ error: { kind: "notFinite" } }] });
    // A later Override with a value replaces it, as for any unresolved rule.
    expect(rule(run({ blast: { mode: "override", formula: big } }, { blast: { mode: "scale", formula: big } }, { blast: { mode: "override", formula: "2" } }), "blast")).toMatchObject({ value: 2, unresolved: false });
  });

  it("ignore arithmetic on boolean rules and unknown rule ids", () => {
    expect(run({ headshot: { mode: "add", formula: "1" } } as ActionSpecialRules)).toEqual([]);
    expect(run({ bogus: { mode: "override" } } as unknown as ActionSpecialRules)).toEqual([]);
  });
});
