import { describe, expect, it } from "vitest";
import type { CharacteristicId } from "../characteristic.js";
import {
  type ActionResponse,
  type AuthoredAction,
  type EffectDelivery,
  type TestOption,
  DEFAULT_DELIVERY_DURATION,
  EVASION_RESPONSE_ID,
  LEGACY_RESPONSE_ID,
  authoringErrors,
  availableTriggers,
  characteristicTest,
  danglingDeliveries,
  dealsPayload,
  deliveryProblems,
  effectiveDeliveries,
  effectiveEvasion,
  effectiveOnFailure,
  effectiveResponses,
  effectiveTemplate,
  effectiveTests,
  linkableResponses,
  moveTest,
  newDelivery,
  normalizeDeliveryDuration,
  repairDeliveries,
  responseProblems,
  retypedTests,
  setEvasionOverride,
  templateGeometry,
  templateProblems,
  testOptionProblems,
} from "./action-authoring.js";

const skill = (identifier: string, characteristics: CharacteristicId[], id = identifier): TestOption => ({
  id,
  basis: { type: "skill", name: identifier, identifier, characteristics },
  bonus: "",
  critical: { success: 1, failure: 100 },
});

const effect = { uuid: "Item.stunned", name: "Stunned", img: "" };
const deliver = (trigger: EffectDelivery["trigger"], responseId: string | null = null, id: string = trigger): EffectDelivery => ({
  id,
  effect,
  recipient: "target",
  trigger,
  responseId,
  duration: { ...DEFAULT_DELIVERY_DURATION },
});

describe("initiating Tests", () => {
  it("reads a pre-19.4 Attack's Characteristic, bonus and thresholds as its one Test", () => {
    const action: AuthoredAction = { type: "rangedAttack", attack: { held: "default", characteristic: "per", bonus: "+5", critical: { success: 3, failure: 98 } } };
    expect(effectiveTests(action)).toEqual([{ id: "default", basis: { type: "characteristic", characteristic: "per" }, bonus: "+5", critical: { success: 3, failure: 98 } }]);
  });

  it("defaults Ranged to WFR and Melee, Natural and Thrown to WFM; Healing and Other need none", () => {
    expect(effectiveTests({ type: "rangedAttack" })[0]!.basis).toEqual({ type: "characteristic", characteristic: "wfr" });
    for (const type of ["meleeAttack", "naturalAttack", "thrownAttack"] as const) {
      expect(effectiveTests({ type, attack: { held: "default" } })[0]).toEqual(characteristicTest("wfm"));
    }
    expect(effectiveTests({ type: "healing" })).toEqual([]);
    expect(effectiveTests({ type: "other" })).toEqual([]);
    // Edited Tests stand alone, even empty.
    expect(effectiveTests({ type: "rangedAttack", tests: [] })).toEqual([]);
  });

  it("requires a Characteristic subset, a valid bonus and non-overlapping thresholds within 1–100", () => {
    expect(testOptionProblems(characteristicTest("wfr"))).toEqual([]);
    expect(testOptionProblems(skill("medication", []))).toEqual(["allowed"]);
    expect(testOptionProblems({ ...characteristicTest("wfr"), critical: { success: 50, failure: 50 } })).toEqual(["critical"]);
    expect(testOptionProblems({ ...characteristicTest("wfr"), critical: { success: 0, failure: 100 } })).toEqual(["critical"]);
    expect(testOptionProblems({ ...characteristicTest("wfr"), critical: { success: 49, failure: 50 } })).toEqual([]);
    expect(testOptionProblems({ ...characteristicTest("wfr"), bonus: "+*" }, (f) => !f.includes("*"))).toEqual(["bonus"]);
  });

  it("an untouched default follows the type; an authored Test stays; reordering moves one step", () => {
    expect(retypedTests([characteristicTest("wfr")], "rangedAttack", "meleeAttack")).toEqual([characteristicTest("wfm")]);
    const authored = { ...characteristicTest("wfr"), bonus: "10" };
    expect(retypedTests([authored], "rangedAttack", "meleeAttack")).toEqual([authored]);
    expect(retypedTests([], "other", "thrownAttack")).toEqual([characteristicTest("wfm")]);
    expect(retypedTests([characteristicTest("int")], "meleeAttack", "other")).toEqual([characteristicTest("int")]);
    // An untouched Attack default leaves with the Attack.
    expect(retypedTests([characteristicTest("wfm")], "meleeAttack", "healing")).toEqual([]);
    const tests = [characteristicTest("wfr", "a"), characteristicTest("per", "b")];
    expect(moveTest(tests, "b", -1).map((t) => t.id)).toEqual(["b", "a"]);
    expect(moveTest(tests, "a", -1).map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("inherited Evasion", () => {
  it("allows AGI for Ranged and Thrown, AGI or WFM for Melee and Natural, nothing otherwise", () => {
    expect(effectiveEvasion({ type: "rangedAttack" })).toEqual({ state: "default", characteristics: ["agi"], bonus: "" });
    expect(effectiveEvasion({ type: "thrownAttack" })).toMatchObject({ characteristics: ["agi"] });
    expect(effectiveEvasion({ type: "naturalAttack" })).toMatchObject({ characteristics: ["agi", "wfm"] });
    expect(effectiveEvasion({ type: "healing" })).toEqual({ state: "none" });
  });

  it("stores only the type-scoped deviation; switching type never leaks WFM into Ranged", () => {
    const melee: AuthoredAction = { type: "meleeAttack" };
    melee.evasion = setEvasionOverride(melee, { disabled: false, characteristics: ["wfm"], bonus: "-10" });
    expect(melee.evasion).toEqual({ meleeAttack: { disabled: false, characteristics: ["wfm"], bonus: "-10" } });
    expect(effectiveEvasion(melee)).toEqual({ state: "override", characteristics: ["wfm"], bonus: "-10" });
    // The same Action as Ranged reads Ranged's default; the Melee override stays stored.
    const ranged = { ...melee, type: "rangedAttack" as const };
    expect(effectiveEvasion(ranged)).toEqual({ state: "default", characteristics: ["agi"], bonus: "" });
    // A Ranged override naming WFM keeps only AGI.
    expect(setEvasionOverride(ranged, { disabled: false, characteristics: ["agi", "wfm"], bonus: "5" }).rangedAttack).toEqual({ disabled: false, characteristics: ["agi"], bonus: "5" });
    // Restoring removes the deviation; an override equal to the default isn't stored.
    expect(setEvasionOverride(melee, null)).toEqual({});
    expect(setEvasionOverride(melee, { disabled: false, characteristics: ["agi", "wfm"], bonus: "" })).toEqual({});
    expect(effectiveEvasion({ ...melee, evasion: setEvasionOverride(melee, { disabled: true }) })).toEqual({ state: "disabled" });
  });
});

describe("responses", () => {
  const resist: ActionResponse = { id: "r1", name: "Resist Stun", resolution: "resistance", options: [{ ...characteristicTest("tou", "o1"), bonus: "+20" }] };
  const stun: AuthoredAction = { type: "meleeAttack", responses: [resist] };

  it("rejects duplicate names, Evasion aliases, empty or invalid options and Opposed without a Test", () => {
    expect(responseProblems(resist, [resist], stun)).toEqual([]);
    expect(responseProblems({ ...resist, id: "r2" }, [resist], stun)).toEqual(["duplicate"]);
    expect(responseProblems({ ...resist, name: "evasion" }, [], stun)).toEqual(["evasionAlias"]);
    expect(responseProblems({ ...resist, options: [skill("evasion", ["agi"])] }, [], stun)).toEqual(["evasionAlias"]);
    expect(responseProblems({ ...resist, options: [] }, [], stun)).toEqual(["options"]);
    expect(responseProblems({ ...resist, options: [skill("command", [])] }, [], stun)).toEqual(["option"]);
    expect(responseProblems({ ...resist, resolution: "opposed" }, [], { type: "other" })).toEqual(["opposedWithoutTest"]);
  });

  it("reads a pre-19.4 Opposed Test as one response and its target failure Effect as a delivery", () => {
    const legacy: AuthoredAction = { type: "other", opposedTest: { options: [{ type: "characteristic", characteristic: "crg" }], targetFailureEffect: effect } };
    expect(effectiveResponses(legacy, "Opposed Test")).toEqual([{ id: LEGACY_RESPONSE_ID, name: "Opposed Test", resolution: "resistance", options: [characteristicTest("crg", "legacy0")] }]);
    expect(effectiveDeliveries(legacy)).toEqual([{ id: "targetFailure", effect, recipient: "target", trigger: "responseFailure", responseId: LEGACY_RESPONSE_ID, duration: DEFAULT_DELIVERY_DURATION }]);
    expect(danglingDeliveries(legacy)).toEqual([]);
  });
});

describe("payload and delivery triggers", () => {
  it("Attacks and Healing carry a payload; Other only when it says so or authored dice", () => {
    expect(dealsPayload({ type: "rangedAttack" })).toBe(true);
    expect(dealsPayload({ type: "rangedAttack", dealsDamage: false })).toBe(false);
    expect(dealsPayload({ type: "healing", dealsDamage: false })).toBe(true);
    expect(dealsPayload({ type: "other" })).toBe(false);
    expect(dealsPayload({ type: "other", damage: { dice: { count: "0" }, base: "" } })).toBe(false);
    expect(dealsPayload({ type: "other", damage: { dice: { count: "2" } } })).toBe(true);
    expect(dealsPayload({ type: "other", dealsDamage: true })).toBe(true);
  });

  it("offers only the triggers the definition supports", () => {
    expect(availableTriggers({ type: "other" })).toEqual(["use"]);
    expect(availableTriggers({ type: "other", tests: [characteristicTest("ldr")] })).toEqual(["use", "success", "failure", "criticalSuccess", "criticalFailure"]);
    expect(availableTriggers({ type: "healing", tests: [characteristicTest("int")] })).not.toContain("damage");
    expect(availableTriggers({ type: "rangedAttack" })).toEqual(["use", "success", "failure", "criticalSuccess", "criticalFailure", "hit", "damage", "responseSuccess", "responseFailure"]);
    // A disabled Evasion and no named response leave no response trigger.
    expect(availableTriggers({ type: "rangedAttack", evasion: { rangedAttack: { disabled: true } }, dealsDamage: false })).toEqual(["use", "success", "failure", "criticalSuccess", "criticalFailure", "hit"]);
  });

  it("finds a dangling trigger or response link and repairs it only when asked", () => {
    const action: AuthoredAction = {
      type: "meleeAttack",
      responses: [{ id: "r1", name: "Resist", resolution: "resistance", options: [characteristicTest("tou", "o")] }],
      deliveries: [deliver("damage"), deliver("responseFailure", "r1", "linked"), deliver("responseSuccess", EVASION_RESPONSE_ID, "evaded"), deliver("use")],
    };
    expect(danglingDeliveries(action)).toEqual([]);
    expect(linkableResponses(action).map((r) => r.id)).toEqual([EVASION_RESPONSE_ID, "r1"]);
    // Deleting the response, disabling Evasion and the payload, or making it Other, each strands what used them.
    const changed: AuthoredAction = { ...action, responses: [], evasion: { meleeAttack: { disabled: true } }, dealsDamage: false };
    expect(danglingDeliveries(changed).map((d) => d.id)).toEqual(["damage", "linked", "evaded"]);
    expect(danglingDeliveries({ ...action, type: "other" }).map((d) => d.id)).toEqual(["damage", "evaded"]);
    expect(repairDeliveries(changed).map((d) => [d.id, d.trigger, d.responseId])).toEqual([
      ["damage", "use", null],
      ["linked", "use", null],
      ["evaded", "use", null],
      ["use", "use", null],
    ]);
  });

  it("checks a delivery's Effect and counted amount; a duration keeps only its own fields", () => {
    const action: AuthoredAction = { type: "other", tests: [characteristicTest("ldr")] };
    expect(deliveryProblems({ ...deliver("success"), duration: { choice: "turn", amount: "", expiration: null, anchor: null } }, action)).toEqual(["amount"]);
    expect(deliveryProblems({ ...deliver("success"), effect: { uuid: "", name: "", img: "" } }, action)).toEqual(["effect"]);
    expect(normalizeDeliveryDuration({ choice: "turn", amount: " 1 ", expiration: null, anchor: null })).toEqual({ choice: "turn", amount: "1", expiration: "endOfTurn", anchor: "recipient" });
    expect(normalizeDeliveryDuration({ choice: "minute", amount: "10", expiration: "startOfTurn", anchor: "user" })).toEqual({ choice: "minute", amount: "10", expiration: null, anchor: null });
    expect(normalizeDeliveryDuration({ choice: "endOfCombat", amount: "3", expiration: "endOfTurn", anchor: "user" })).toEqual({ choice: "endOfCombat", amount: "", expiration: null, anchor: null });
  });
});

describe("a dropped Effect", () => {
  const effect = { uuid: "Item.stun", name: "Stunned", img: "" };
  it("becomes a delivery to the target on the Action's own success, or on use without a Test", () => {
    expect(newDelivery("d1", effect, { type: "rangedAttack" })).toMatchObject({ id: "d1", effect, recipient: "target", trigger: "hit", duration: DEFAULT_DELIVERY_DURATION });
    expect(newDelivery("d1", effect, { type: "other", tests: [characteristicTest("ldr")] }).trigger).toBe("success");
    const bare = newDelivery("d1", effect, { type: "other", tests: [] });
    expect(bare.trigger).toBe("use");
    expect(deliveryProblems(bare, { type: "other", tests: [] })).toEqual([]);
  });
});

describe("templates and failure handling", () => {
  it("defaults an Attack to Automatic and anything else to None", () => {
    expect(effectiveTemplate({ type: "thrownAttack" }).shape).toBe("automatic");
    expect(effectiveTemplate({ type: "healing" }).shape).toBe("none");
  });

  it("pairs effective Blast and Kill radii under one placement; neither places nothing", () => {
    const automatic = effectiveTemplate({ type: "rangedAttack" });
    expect(templateGeometry(automatic, { blast: 8, kill: 4 })).toEqual({ kind: "radii", blast: 8, kill: 4, sector: null });
    expect(templateGeometry(automatic, { blast: 6, kill: null })).toEqual({ kind: "radii", blast: 6, kill: null, sector: null });
    // A sector angle constrains both radii to one directional cone.
    expect(templateGeometry({ ...automatic, angle: "90" }, { blast: 8, kill: 4 })).toEqual({ kind: "radii", blast: 8, kill: 4, sector: "90" });
    expect(templateGeometry(automatic, { blast: null, kill: null })).toEqual({ kind: "none" });
    expect(templateGeometry(automatic, { blast: Number.NaN, kill: -1 })).toEqual({ kind: "none" });
    const cone = { ...automatic, shape: "cone" as const, size: "35", angle: "45" };
    expect(templateGeometry(cone, { blast: 8, kill: 4 })).toEqual({ kind: "shape", shape: "cone", size: "35", angle: "45", width: "" });
  });

  it("validates sizes, angles, widths and a positive count", () => {
    const base = effectiveTemplate({ type: "rangedAttack" });
    expect(templateProblems(base)).toEqual([]);
    expect(templateProblems({ ...base, shape: "circle", size: "4", count: "0" })).toEqual(["count"]);
    // Automatic's sector is optional, but bounded when given.
    expect(templateProblems({ ...base, angle: "" })).toEqual([]);
    expect(templateProblems({ ...base, angle: "720" })).toEqual(["angle"]);
    expect(templateProblems({ ...base, shape: "cone", size: "35", angle: "400" })).toEqual(["angle"]);
    expect(templateProblems({ ...base, shape: "ray", size: "", width: "2" })).toEqual(["size"]);
    expect(templateProblems({ ...base, shape: "rectangle", size: "@str.mod", width: "-2" }, () => true)).toEqual(["width"]);
    expect(templateProblems({ ...base, shape: "circle", size: "@nope(", count: "1" }, () => false)).toEqual(["size"]);
    expect(templateProblems({ ...base, shape: "none", count: "0" })).toEqual([]);
  });

  it("a failed Test consumes by default; Attacks roll their damage on failure by default", () => {
    expect(effectiveOnFailure({ type: "meleeAttack" })).toEqual({ consume: true, roll: true });
    expect(effectiveOnFailure({ type: "healing" })).toEqual({ consume: true, roll: false });
    expect(effectiveOnFailure({ type: "healing", onFailure: { consume: false, roll: true } })).toEqual({ consume: false, roll: true });
  });
});

describe("stored shape", () => {
  it("accepts the 19.4 fields and rejects malformed ones", () => {
    const valid = {
      tests: [characteristicTest("wfr")],
      evasion: { meleeAttack: { disabled: true } },
      responses: [{ id: "r", name: "Resist", resolution: "resistance", options: [characteristicTest("tou", "o")] }],
      deliveries: [deliver("use")],
      dealsDamage: false,
      template: effectiveTemplate({ type: "rangedAttack" }),
      onFailure: { consume: true, roll: false },
    };
    expect(authoringErrors(valid, "a")).toEqual([]);
    expect(authoringErrors({}, "a")).toEqual([]);
    expect(authoringErrors({ tests: [characteristicTest("wfr"), characteristicTest("wfm")] }, "a")).toEqual(["a.tests has duplicate ids"]);
    expect(authoringErrors({ evasion: { healing: { disabled: true } } }, "a")).toEqual(["a.evasion.healing is not an Attack type"]);
    expect(authoringErrors({ responses: [{ id: EVASION_RESPONSE_ID, name: "x", resolution: "opposed", options: [characteristicTest("agi")] }] }, "a")).toEqual(["a.responses.0.id is invalid"]);
    expect(authoringErrors({ deliveries: [{ ...deliver("use"), trigger: "never" }] }, "a")).toEqual(["a.deliveries.0.trigger is invalid"]);
    expect(authoringErrors({ template: { ...valid.template, shape: "hexagon" } }, "a")).toEqual(["a.template.shape is invalid"]);
    expect(authoringErrors({ onFailure: { consume: "yes" } }, "a")).toEqual(["a.onFailure is invalid"]);
  });
});
