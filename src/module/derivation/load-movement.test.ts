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
import { active, change, landOnly } from "./test-items.js";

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

function prepare(items: CollectableItem[], felt = 0, movement: MovementSource = landOnly()) {
  const diagnostics: Diagnostics = [];
  const labels = derivationLabels(PLAIN_TEXT);
  const collection = collectActorItems(items, diagnostics);
  const stage = prepareCharacteristics(resolveComposition(collection, diagnostics), authored, collection.changes, labels, diagnostics);
  const before = structuredClone(stage.characteristics);
  const load = prepareLoad(stage, felt, movement.fly !== null, collection.changes, labels, diagnostics);
  const prepared = prepareMovement(movement, stage, load, collection.changes, labels, diagnostics);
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

  it("shows land when the preferred mode isn't available, without changing the preference", () => {
    const source = withModes({}, "fly");
    const { movement, codes } = prepare([race({})], 0, source);
    expect(movement.effectiveMode).toBe("land");
    expect(source.mode).toBe("fly");
    expect(codes).toContain("movementModeUnavailable");
  });
});
