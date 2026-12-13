import { describe, expect, it } from "vitest";
import type { ActorMovement, MovementSpeed } from "../../movement.js";
import { blankStatisticFormulas } from "../../statistic-formulas.js";
import type { Diagnostics } from "../../derivation/diagnostics.js";
import { movementGroupContext, movementGroupUpdate } from "./movement-config-context.js";
import { settingsContext } from "./settings-context.js";
import { diagnosticCategory, validationGroups } from "./validation-context.js";

const speed = (formula = "", value: number | null = 1): MovementSpeed => ({ formula, value, contributions: [] });
const mode = (sprint: MovementSpeed | null = null) => ({ half: speed(), full: speed(), charge: speed(), run: speed(), sprint });

function movement(overrides: Partial<ActorMovement> = {}): ActorMovement {
  return {
    mode: "land",
    effectiveMode: "land",
    base: { ...mode(), jump: speed(), leap: speed(), climb: speed(), swim: { half: speed(), full: speed() } },
    climb: null,
    swim: null,
    fly: null,
    burrow: null,
    ...overrides,
  };
}

describe("movementGroupContext", () => {
  it("lays out Land's speeds and its traversal, with the standard calculations", () => {
    const land = movementGroupContext(movement(), "land");
    expect(land.alternate).toBe(false);
    expect(land.sections.map((s) => s.rows.map((r) => r.path))).toEqual([
      ["base.half", "base.full", "base.charge", "base.run"],
      ["base.jump", "base.leap", "base.climb", "base.swim.half", "base.swim.full"],
    ]);
    expect(land.sections[1]!.rows.every((r) => r.ruleKey !== null)).toBe(true);
  });

  it("shows Sprint only where the Actor has it, with no standard calculation", () => {
    const land = movementGroupContext(movement({ base: { ...movement().base, sprint: speed("12") } }), "land");
    expect(land.sections[0]!.rows.at(-1)).toMatchObject({ path: "base.sprint", formula: "12", ruleKey: null });
    expect(movementGroupContext(movement({ fly: mode() }), "fly").sections[0]!.rows.map((r) => r.path)).not.toContain("fly.sprint");
  });

  it("has no standard calculation for a Swim mode, and Burrow has Half and Full only", () => {
    expect(movementGroupContext(movement({ swim: mode() }), "swim").sections[0]!.rows.every((r) => r.ruleKey === null)).toBe(true);
    expect(movementGroupContext(movement({ burrow: { half: speed(), full: speed() } }), "burrow").sections[0]!.rows.map((r) => r.path)).toEqual(["burrow.half", "burrow.full"]);
  });
});

describe("movementGroupUpdate", () => {
  it("writes only changed formulas, trimmed, by path; blank restores the standard", () => {
    const land = movementGroupContext(movement({ base: { ...movement().base, jump: speed("3") } }), "land");
    expect(movementGroupUpdate(land, { "base.half": " 4 ", "base.jump": "" }, true)).toEqual({
      "system.movement.base.half.formula": "4",
      "system.movement.base.jump.formula": "",
    });
  });

  it("removes an existing alternate mode as one null group", () => {
    const fly = movementGroupContext(movement({ fly: mode() }), "fly");
    expect(movementGroupUpdate(fly, {}, false)).toEqual({ "system.movement.fly": null });
  });

  it("restores a mode whole, without Sprint", () => {
    const climb = movementGroupContext(movement(), "climb");
    expect(movementGroupUpdate(climb, { "climb.half": "2" }, true)).toEqual({
      "system.movement.climb": { half: { formula: "2" }, full: { formula: "" }, charge: { formula: "" }, run: { formula: "" }, sprint: null },
    });
    const burrow = movementGroupContext(movement(), "burrow");
    expect(movementGroupUpdate(burrow, {}, true)).toEqual({ "system.movement.burrow": { half: { formula: "" }, full: { formula: "" } } });
  });

  it("writes nothing for an absent mode left absent", () => {
    expect(movementGroupUpdate(movementGroupContext(movement(), "swim"), {}, false)).toEqual({});
  });
});

describe("settingsContext", () => {
  it("lists every statistic formula, flags overrides and their problems", () => {
    const formulas = { ...blankStatisticFormulas(), wounds: "50", luck: "@x" };
    const diagnostics: Diagnostics = [{ code: "statisticFormulaInvalid", target: "luck", detail: "@x" }];
    const context = settingsContext({ formulas, movement: movement({ fly: mode(), mode: "fly" }) }, diagnostics, { worldVisionAutomation: false, problem: (detail) => `bad ${detail}` });
    expect(context.formulas.map((row) => row.target)).toEqual(["wounds", "fatigue", "luck", "initiative", "perceptiveRange", "carryWeight", "educationLimit", "languageLimit"]);
    expect(context.formulas[0]).toMatchObject({ formula: "50", overridden: true, problem: null });
    expect(context.formulas[2]).toMatchObject({ overridden: true, problem: "bad @x" });
    expect(context.formulas[1]).toMatchObject({ formula: "", overridden: false });
    expect(context.movement).toEqual([
      { group: "land", available: true, current: false },
      { group: "climb", available: false, current: false },
      { group: "swim", available: false, current: false },
      { group: "fly", available: true, current: true },
      { group: "burrow", available: false, current: false },
    ]);
    expect(context.automation).toEqual({ tokenVision: true, worldEnabled: false });
  });
});

describe("validationGroups", () => {
  const format = (key: string, data?: Record<string, string>) => (data ? `${key}|${Object.values(data).join("|")}` : key);
  const items = new Map([["armor", "Powered Armor"]]);
  const groups = (diagnostics: Diagnostics) =>
    validationGroups({
      diagnostics,
      itemName: (id) => items.get(id),
      composition: [{ kind: "race", id: "human", name: "Human" }],
      format,
      targetLabel: (target) => `<${target}>`,
    });

  it("is empty when there are no diagnostics", () => {
    expect(groups([])).toEqual([]);
  });

  it("groups by category in a fixed order, with source, target and detail, each problem once", () => {
    const result = groups([
      { code: "formulaUnavailableReference", itemId: "armor", changeId: "c", target: "carryWeight", detail: "@str.mod" },
      { code: "missingAnatomy" },
      { code: "unavailableInput", target: "flightHalf", detail: "x" },
      { code: "missingAnatomy" },
    ]);
    expect(result.map((group) => group.category)).toEqual(["composition", "changes", "movement"]);
    expect(result[0]!.entries).toHaveLength(1);
    expect(result[0]!.entries[0]!.items).toEqual([{ id: "human", name: "Human", label: "DOS100.validation.selected.race|Human" }]);
    expect(result[1]!.entries[0]).toMatchObject({ items: [{ id: "armor", name: "Powered Armor" }], target: "<carryWeight>", detail: "@str.mod" });
  });

  it("offers no Item to open when the originating Item is gone", () => {
    expect(groups([{ code: "grantCycle", itemId: "missing" }])[0]!.entries[0]!.items).toEqual([]);
  });

  it("puts unavailable speeds under Movement, other unavailable statistics under Statistics", () => {
    expect(diagnosticCategory({ code: "unavailableInput", target: "jump" })).toBe("movement");
    expect(diagnosticCategory({ code: "unavailableInput", target: "wounds" })).toBe("statistics");
    expect(diagnosticCategory({ code: "statisticFormulaInvalid", target: "wounds" })).toBe("changes");
  });
});
