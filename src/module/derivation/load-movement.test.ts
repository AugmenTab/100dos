import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import { type CollectableItem, collectActorItems } from "./collect.js";
import { resolveComposition } from "./composition.js";
import { prepareCharacteristics } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { flightLoadState, loadState, prepareLoad, swimLoadState } from "./load.js";
import { type MovementSource, prepareMovement } from "./movement.js";
import type { StatisticFormulas } from "../statistic-formulas.js";
import { active, change, landOnly, physicalView } from "./test-items.js";

const race = (values: Record<string, number>, mythic: Record<string, number | null> | null = null) =>
  active("race", "race", {
    system: {
      advances: emptyAdvances(),
      baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, values[id] ?? 30])),
      baseMythicCharacteristics: mythic,
      baseSize: "normal",
      bodyLocations: { head: {} },
    },
  });

const authored = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource;

function prepare(items: CollectableItem[], felt = 0, movement: MovementSource = landOnly(), formulas?: Partial<StatisticFormulas>) {
  const diagnostics: Diagnostics = [];
  const labels = derivationLabels(PLAIN_TEXT);
  const collection = collectActorItems(items, diagnostics);
  const stage = prepareCharacteristics(resolveComposition(collection, diagnostics), authored, collection.changes, labels, diagnostics);
  const before = structuredClone(stage.characteristics);
  const load = prepareLoad(stage, felt, movement.fly !== null, collection.changes, labels, diagnostics, formulas);
  const prepared = prepareMovement(movement, stage, load, collection.changes, labels, diagnostics, collection.equipment);
  expect(stage.characteristics).toEqual(before);
  return { load, movement: prepared, codes: diagnostics.map((d) => d.code) };
}

const withModes = (modes: Partial<Pick<MovementSource, "climb" | "swim" | "fly" | "burrow">>, mode: MovementSource["mode"] = "land"): MovementSource => ({ ...landOnly(), mode, ...modes });
const mode = (formula = "") => ({ half: { formula }, full: { formula }, charge: { formula }, run: { formula }, sprint: null });

describe("Carry Weight", () => {
  it("is floor((STR + TOU + 10 × Mythic STR + 10 × Mythic TOU) / 2), then Changes, before every threshold", () => {
    expect(prepare([race({ str: 45, tou: 50 })]).load.thresholds?.base.carry.value).toBe(47);
    expect(prepare([race({ str: 45, tou: 50 }, { str: 1, tou: 2, agi: null })]).load.thresholds?.base.carry.value).toBe(62);
    const changed = prepare([race({ str: 45, tou: 50 }), active("a", "ability", { changes: [change("carryWeight", "3")] })]).load.thresholds!;
    expect(changed.base.carry.value).toBe(50);
    expect(changed.base.encumbered.value).toBe(100);
    expect(changed.base.lift.value).toBe(150);
    expect(changed.base.push.value).toBe(250);
    expect(changed.swim.heavy.value).toBe(45);
  });

  // Phase 18-R regression fixture: Sable-like STR 90, TOU 61, Mythic 7 / 5.
  // Exact baseline 135.5; a Trait doubling STR and TOU for carrying adds
  // (90 + 61) / 2 = 75.5, so 211 with no compensating +1 or rounding call.
  const fixture = () => race({ str: 90, tou: 61 }, { str: 7, tou: 5, agi: null });
  const doubling = () => active("trait", "trait", { name: "Hauler", changes: [change("carryWeight", "(@str.value + @tou.value) / 2")] });
  const carryOf = (items: CollectableItem[], formulas?: Partial<StatisticFormulas>) => prepare(items, 0, landOnly(), formulas).load.thresholds!.base;

  it("keeps the baseline's fraction until after Changes, rounding down once", () => {
    const plain = carryOf([fixture()]);
    expect([plain.carry.value, plain.lift.value, plain.push.value]).toEqual([135, 405, 675]);
    const traited = carryOf([fixture(), doubling()]);
    expect([traited.carry.value, traited.lift.value, traited.push.value]).toEqual([211, 633, 1055]);
    expect([traited.encumbered.value, traited.heavy.value]).toEqual([422, 633]);
  });

  it("explains Carry Weight with its exact terms and no Rounding row", () => {
    const { contributions } = carryOf([fixture(), doubling()]).carry;
    const term = derivationLabels(PLAIN_TEXT).term;
    expect(contributions).toEqual([
      { label: term("halfStrength"), value: 45 },
      { label: term("halfToughness"), value: 30.5 },
      { label: term("mythicStrengthCarry"), value: 35 },
      { label: term("mythicToughnessCarry"), value: 25 },
      { label: "Hauler", value: 75.5 },
    ]);
  });

  it("rounds odd and even Characteristic sums, and two odd Characteristics, down once", () => {
    expect(carryOf([race({ str: 45, tou: 50 })]).carry.value).toBe(47);
    expect(carryOf([race({ str: 44, tou: 50 })]).carry.value).toBe(47);
    expect(carryOf([race({ str: 45, tou: 51 })]).carry.value).toBe(48);
    // Two odd halves combine with a fractional Change exactly.
    expect(carryOf([race({ str: 45, tou: 51 }), active("a", "ability", { changes: [change("carryWeight", "@str.value / 10")] })]).carry.value).toBe(52);
  });

  it("stacks fractional Changes before rounding", () => {
    const quarter = (id: string) => active(id, "ability", { changes: [change("carryWeight", "0.25")] });
    // 47.5 + 0.25 + 0.25 = 48 (rounding the baseline first would give 47).
    expect(carryOf([race({ str: 45, tou: 50 }), quarter("a"), quarter("b")]).carry.value).toBe(48);
    expect(carryOf([race({ str: 45, tou: 50 }), quarter("a")]).carry.value).toBe(47);
  });

  it("keeps a custom baseline's fraction until after Changes too", () => {
    const half = active("a", "ability", { changes: [change("carryWeight", "0.5")] });
    expect(carryOf([race({ str: 45, tou: 50 })], { carryWeight: "@str.value / 2" }).carry.value).toBe(22);
    expect(carryOf([race({ str: 45, tou: 50 }), half], { carryWeight: "@str.value / 2" }).carry.value).toBe(23);
  });

  it("lets a Set Change replace the exact baseline, then adds, then rounds", () => {
    const set = active("a", "ability", { changes: [change("carryWeight", "100.5", { mode: "set" })] });
    const add = active("b", "ability", { changes: [change("carryWeight", "0.5")] });
    expect(carryOf([fixture(), set]).carry.value).toBe(100);
    expect(carryOf([fixture(), set, add]).carry.value).toBe(101);
    expect(carryOf([fixture(), set, add]).push.value).toBe(505);
  });

  it("keeps Carry Weight 0 at STR 0 whatever fractional Changes apply", () => {
    const load = prepare([race({ str: 0, tou: 61 }), doubling()], 0).load;
    expect(load.thresholds?.base.carry.value).toBe(0);
    expect(load.canLiftCarryPush).toBe(false);
  });

  it("is unavailable without Strength and Toughness, and gives no load state", () => {
    const blank = prepare([], 10);
    expect(blank.load).toMatchObject({ thresholds: null, state: null });
    expect(blank.codes).toContain("unavailableInput");
  });
});

describe("load bands", () => {
  it("treats exactly C as normal, then over, heavy from 2C, immobile from 3C", () => {
    expect([47, 48, 93, 94, 140, 141].map((felt) => loadState(felt, 47))).toEqual(["normal", "overEncumbered", "overEncumbered", "heavilyEncumbered", "heavilyEncumbered", "immobile"]);
  });

  it("is normal with nothing at zero capacity and immobile with anything", () => {
    expect(loadState(0, 0)).toBe("normal");
    expect(loadState(0.1, 0)).toBe("immobile");
  });

  it("swims in the strongest band only", () => {
    expect([50, 50.1, 75, 75.1, 89.9, 90, 100, 100.1].map((felt) => swimLoadState(felt, 100))).toEqual(["normal", "light", "light", "moderate", "moderate", "severe", "severe", "cannotSwim"]);
  });

  it("flies normally to half, reduced to three quarters, then not at all", () => {
    expect([50, 51, 75, 76].map((felt) => flightLoadState(felt, 100))).toEqual(["normal", "reduced", "reduced", "cannotFly"]);
  });

  it("names Test penalties without stacking them", () => {
    const heavy = prepare([race({ str: 45, tou: 50 })], 100).load.tests;
    expect(heavy.movement.value).toBe(-40);
    expect(heavy.swim.value).toBe(0);
    expect(prepare([race({ str: 45, tou: 50 })], 40).load.tests.swim.value).toBe(-30);
  });
});

describe("movement", () => {
  it("derives land speeds from AGI mod plus Mythic AGI, and jump, leap, climb and swim", () => {
    const { movement } = prepare([race({ agi: 45, str: 52 }, { str: null, tou: null, agi: 1 })]);
    expect([movement.base.half.value, movement.base.full.value, movement.base.charge.value, movement.base.run.value]).toEqual([5, 10, 15, 30]);
    expect(movement.base.sprint).toBeNull();
    expect(movement.base.jump.value).toBe(1.25);
    expect(movement.base.leap.value).toBe(2.5);
    expect(movement.base.climb.value).toBe(5);
    expect(movement.base.swim).toMatchObject({ full: { value: 5 }, half: { value: 2 } });
  });

  it("distinguishes a zero modifier from zero Agility", () => {
    expect(prepare([race({ agi: 5 })]).movement.base.full.value).toBe(1);
    expect(prepare([race({ agi: 0 })]).movement.base.full.value).toBe(0);
  });

  it("stops every natural movement at AGI 0, keeping only Equipment and Armor benefits", () => {
    const modes = withModes({ climb: mode(), swim: mode("5"), fly: mode(), burrow: { half: { formula: "" }, full: { formula: "" } } });
    const boost = (id: string) => ({ changes: [change("allSpeeds", "2", { id: `${id}-boost` })] });
    const items = [race({ agi: 0, str: 50, tou: 50 }), active("t", "trait", boost("t"))];
    const { movement } = prepare(items, 0, modes);
    const { base } = movement;
    expect([base.half, base.full, base.charge, base.run, base.jump, base.leap, base.climb, base.swim.full, base.swim.half].map((s) => s.value)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect([movement.climb?.full.value, movement.swim?.full.value, movement.fly?.full.value, movement.burrow?.full.value]).toEqual([0, 0, 0, 0]);
    expect(base.jump.contributions[0]!.label).toBe(derivationLabels(PLAIN_TEXT).term("noAgility"));
    // Worn Armor's Change still applies; the Trait's doesn't.
    const boots = physicalView("boots", "armor", { equipped: true, ...boost("boots") });
    expect(prepare([...items, boots], 0, modes).movement.base.full.value).toBe(2);
  });

  it("keeps Equipment benefits granted through reciprocal children at AGI 0, and nothing else", () => {
    const weak = race({ agi: 0 });
    const plus2 = () => [change("landFull", "2")];
    const full = (...items: CollectableItem[]) => prepare([weak, ...items]).movement.base.full;
    const vest = (options: Parameters<typeof physicalView>[2] = {}) =>
      physicalView("vest", "armor", { equipped: true, ...options, grant: { childItemIds: ["fitting"], supplementItemIds: ["manual"], ...options.grant } });
    const fitting = (options: Parameters<typeof active>[2] = {}) => active("fitting", "trait", { ...options, grant: { grantedBy: "vest", ...options.grant } });

    // On the Armor itself.
    const direct = full(vest({ changes: plus2() }));
    expect(direct.value).toBe(2);
    // The same Change on its granted child, and on a nested child.
    const child = full(vest(), fitting({ changes: plus2() }));
    expect(child.value).toBe(2);
    expect(child.contributions.at(-1)).toMatchObject({ label: "fitting", value: 2 });
    const nested = [vest(), fitting({ grant: { childItemIds: ["servo"] } })];
    expect(full(...nested, active("servo", "ability", { grant: { grantedBy: "fitting" }, changes: plus2() })).value).toBe(2);
    // An inactive link breaks the chain.
    expect(full(vest(), fitting({ system: { active: false }, grant: { childItemIds: ["servo"] } }), active("servo", "ability", { grant: { grantedBy: "fitting" }, changes: plus2() })).value).toBe(0);
    // An independent Trait, a linked supplement, and children of unequipped, uncarried or stored Armor don't count.
    expect(full(vest(), active("own", "trait", { changes: plus2() })).value).toBe(0);
    expect(full(vest(), active("manual", "ability", { grant: { grantedBy: "vest" }, changes: plus2() })).value).toBe(0);
    expect(full(vest({ equipped: false }), fitting({ changes: plus2() })).value).toBe(0);
    expect(full(vest({ carried: false }), fitting({ changes: plus2() })).value).toBe(0);
    expect(full(physicalView("pack", "container", { equipped: true }), vest({ in: "pack" }), fitting({ changes: plus2() })).value).toBe(0);
    // With Agility, the same child applies as any Change does.
    const able = prepare([race({ agi: 40 })]).movement.base.full.value;
    expect(able).not.toBeNull();
    expect(prepare([race({ agi: 40 }), vest(), fitting({ changes: plus2() })]).movement.base.full.value).toBe(able! + 2);
  });

  it("drops Carry Weight to 0 at STR 0, so any load is immobile", () => {
    const boost = active("a", "ability", { changes: [change("carryWeight", "10")] });
    const weak = prepare([race({ str: 0, tou: 50 }), boost], 1).load;
    expect(weak.canLiftCarryPush).toBe(false);
    expect(weak.thresholds?.base.carry).toEqual({ value: 0, contributions: [{ label: derivationLabels(PLAIN_TEXT).term("noStrength"), value: 0 }] });
    expect(weak.thresholds?.base.lift.value).toBe(0);
    expect(weak.state).toBe("immobile");
    expect(prepare([race({ str: 0, tou: 50 })]).load.state).toBe("normal");
    const strong = prepare([race({ str: 10, tou: 50 }), boost]).load;
    expect(strong.canLiftCarryPush).toBe(true);
    expect(strong.thresholds?.base.carry.value).toBe(40);
  });

  it("keeps STR 0's zero capacity, and so its stop on any load, under a custom formula that can't be calculated", () => {
    const items = [race({ str: 0, tou: 50, agi: 40 })];
    const broken = prepare(items, 1, landOnly(), { carryWeight: "1 / 0" });
    expect(broken.codes).toContain("statisticFormulaInvalid");
    expect(broken.load).toMatchObject({ state: "immobile", canLiftCarryPush: false });
    expect(broken.load.thresholds?.base.carry.value).toBe(0);
    expect(broken.movement.base.full.value).toBe(0);
    // Unloaded, the same character still walks.
    expect(prepare(items, 0, landOnly(), { carryWeight: "1 / 0" }).movement.base.full.value).toBe(8);
    // With STR above 0 the capacity, and so the load, stays unknown.
    expect(prepare([race({ str: 30, tou: 50 })], 1, landOnly(), { carryWeight: "1 / 0" }).load.state).toBeNull();
  });

  it("applies Changes before load, halves when heavy and stops when immobile", () => {
    const items = [race({ agi: 40, str: 30, tou: 30 }), active("a", "ability", { changes: [change("allSpeeds", "2"), change("landFull", "1")] })];
    expect(prepare(items).movement.base.full.value).toBe(11);
    expect(prepare(items, 60).movement.base.full.value).toBe(5.5);
    expect(prepare(items, 90).movement.base.full.value).toBe(0);
  });

  it("takes the swim band's speed penalty off Full before Half, and stops swimming over capacity", () => {
    expect(prepare([race({ str: 50, tou: 50 })], 40).movement.base.swim).toMatchObject({ full: { value: 3 }, half: { value: 1 } });
    expect(prepare([race({ str: 50, tou: 50 })], 51).movement.base.swim.full.value).toBe(0);
  });

  it("honours an authored swim Half, restricted once, and otherwise rounds Full ÷ 2 down", () => {
    const authored = landOnly();
    authored.base.swim = { full: { formula: "8" }, half: { formula: "3" } };
    expect(prepare([race({ str: 50, tou: 50 })], 0, authored).movement.base.swim).toMatchObject({ full: { value: 8 }, half: { value: 3 } });
    // The moderate swim band (−2) comes off each once.
    expect(prepare([race({ str: 50, tou: 50 })], 40, authored).movement.base.swim).toMatchObject({ full: { value: 6 }, half: { value: 1 } });
    const fullOnly = landOnly();
    fullOnly.base.swim = { full: { formula: "7" }, half: { formula: "" } };
    expect(prepare([race({ str: 50, tou: 50 })], 0, fullOnly).movement.base.swim.half.value).toBe(3);
  });

  it("flags a set Change that a load restriction then overrides", () => {
    const { codes } = prepare([race({ str: 30, tou: 30 }), active("a", "ability", { changes: [change("landHalf", "9", { mode: "set" })] })], 70);
    expect(codes).toContain("movementOverride");
  });

  it("only has flight where authored: twice land, halved over half load, none over three quarters", () => {
    expect(prepare([race({ agi: 40 })]).movement.fly).toBeNull();
    const flyer = withModes({ fly: mode() });
    expect(prepare([race({ agi: 40, str: 40, tou: 40 })], 0, flyer).movement.fly?.full.value).toBe(16);
    expect(prepare([race({ agi: 40, str: 40, tou: 40 })], 30, flyer).movement.fly?.full.value).toBe(8);
    expect(prepare([race({ agi: 40, str: 40, tou: 40 })], 31, flyer).movement.fly?.full.value).toBe(0);
    expect(prepare([race({ agi: 40, str: 40, tou: 40 })], 0, flyer).load.thresholds?.fly?.encumbered.value).toBe(30);
  });

  it("uses an authored formula as a mode's baseline, else land for climb and burrow, and leaves swim unresolved", () => {
    const climber = prepare([race({ agi: 40 })], 0, withModes({ climb: mode("@agi.mod") }));
    expect(climber.movement.climb?.full.value).toBe(4);
    const items = [race({ agi: 40, str: 30, tou: 30 })];
    const plain = withModes({ climb: mode(), burrow: { half: { formula: "" }, full: { formula: "" } }, swim: mode() });
    const { movement, codes } = prepare(items, 0, plain);
    expect([movement.climb?.half.value, movement.climb?.full.value, movement.climb?.charge.value, movement.climb?.run.value]).toEqual([4, 8, 12, 24]);
    expect([movement.burrow?.half.value, movement.burrow?.full.value]).toEqual([4, 8]);
    expect(movement.swim?.full.value).toBeNull();
    expect(codes.filter((code) => code === "unavailableInput")).toHaveLength(4);
    // Load restricts them like land, once.
    expect(prepare(items, 60, plain).movement.burrow?.full.value).toBe(4);
  });

  // Writes keep the mode available (movementModeCorrection); this is the
  // read-only guard for data that names a missing mode anyway.
  it("reads invalid data naming a missing mode as land, diagnosed, without writing", () => {
    const source = withModes({}, "fly");
    const { movement, codes } = prepare([race({})], 0, source);
    expect(movement.effectiveMode).toBe("land");
    expect(source.mode).toBe("fly");
    expect(codes).toContain("movementModeUnavailable");
  });
});
