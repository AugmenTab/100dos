import { describe, expect, it } from "vitest";
import type { PcSource } from "../actors/pc.js";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { type Sense, type SenseRef, blankDetection, blankSense } from "../sense.js";
import { notesFor } from "./conditional-notes.js";
import { preparePc } from "./prepare-pc.js";
import { active, change, landOnly, note, physicalView } from "./test-items.js";
import { blankStatisticFormulas } from "../statistic-formulas.js";
import { healthyMedical } from "../medical.js";

const source = (selected: PcSource["senses"]["selected"] = null): PcSource => ({
  xp: { ledger: [] },
  finances: { ledger: [] },
  characteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0 }])) as CharacteristicsSource,
  mythicAdvances: { str: 0, tou: 0, agi: 0 },
  languages: {},
  weaponTrainings: {},
  factionTrainings: {},
  senses: { selected },
  wounds: { value: 0, temp: 0, upgrades: 0 },
  fatigue: { value: 0 },
  luck: { value: 0, purchased: 0, burnt: 0 },
  movement: landOnly(),
  bodyState: {},
  armorAssignments: {},
  medical: healthyMedical(),
  energyShields: { primarySourceId: null, sources: {} },
  skills: {},
  educations: {},
  formulas: blankStatisticFormulas(),
  automation: { tokenVision: true },
});

const race = active("race", "race", {
  system: { baseCharacteristics: Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 40])), baseMythicCharacteristics: null, baseSize: "normal", bodyLocations: {} },
});

function sense(id: string, overrides: Partial<Sense> = {}): Sense {
  return { ...blankSense(id, id), ...overrides };
}

const keenSmell = sense("smell", { name: "Keen Smell", changes: { computed: [], conditional: [note("allSkills", "+10 to Tests relying on smell") as never] } });
const darkvision = sense("dark", { name: "Darkvision", vision: { mode: "darkvision", range: "@per.mod * 10" } });
const echolocation = sense("echo", {
  name: "Echolocation",
  activation: "selectable",
  detection: [{ ...blankDetection("d1"), range: "@per.mod * 5", obstruction: "respectWalls" }],
  changes: { computed: [change("str", "5", { id: "c1" }) as never], conditional: [] },
});
const tremor = sense("tremor", { name: "Tremorsense", activation: "selectable", detection: [{ ...blankDetection("d2"), mode: "tremor", obstruction: "ignoreWalls" }] });

const trait = (id: string, senses: Sense[], options: { active?: boolean; changes?: never[] } = {}) =>
  active(id, "trait", { system: { senses, active: options.active ?? true }, changes: options.changes ?? [] });

function run(items: Parameters<typeof preparePc>[0]["items"], selected: SenseRef | null = null) {
  return preparePc({ items, source: source(selected && { ...selected, choice: "c" }) });
}

describe("Sense collection and activation", () => {
  it("collects descriptive, vision and detection Senses of contributing Items, and none of inactive ones", () => {
    const result = run([race, trait("t", [keenSmell, darkvision]), trait("off", [sense("x")], { active: false })]);
    expect(result.senses.senses.map((s) => [s.itemId, s.id, s.effective])).toEqual([
      ["t", "smell", true],
      ["t", "dark", true],
    ]);
    // Purely descriptive is valid: no vision, no detection.
    expect(result.senses.senses[0]).toMatchObject({ vision: null, detection: [], conditionalNotes: 1 });
  });

  it("makes a selectable Sense effective only while selected, leaving passive ones in effect", () => {
    const items = [race, trait("t", [darkvision, echolocation, tremor])];
    const none = run(items);
    expect(none.senses.senses.filter((s) => s.effective).map((s) => s.id)).toEqual(["dark"]);
    expect(none.senses.selectable.map((s) => s.id)).toEqual(["echo", "tremor"]);
    const echo = run(items, { itemId: "t", senseId: "echo" });
    expect(echo.senses.senses.filter((s) => s.effective).map((s) => s.id)).toEqual(["dark", "echo"]);
    expect(echo.collection.selectedSense).toEqual({ itemId: "t", senseId: "echo" });
  });

  it("applies a Sense's Changes and Conditional Notes only while it is in effect, with Sense provenance", () => {
    const items = [race, trait("t", [keenSmell, echolocation])];
    expect(run(items).characteristics.characteristics.str.value).toBe(40);
    const selected = run(items, { itemId: "t", senseId: "echo" });
    expect(selected.characteristics.characteristics.str.value).toBe(45);
    expect(selected.characteristics.characteristics.str.contributions.map((c) => c.label)).toContain("t: Echolocation");
    expect(notesFor(selected.collection.conditionalNotes, ["allSkills"]).map((n) => n.sourceLabel)).toEqual(["t: Keen Smell"]);
  });

  it("keeps a Sense's Changes apart from its Item's own, even with the same Change id", () => {
    const own = change("str", "1", { id: "c1" }) as never;
    const result = run([race, trait("t", [echolocation], { changes: [own] })], { itemId: "t", senseId: "echo" });
    expect(result.characteristics.characteristics.str.value).toBe(46);
    expect(result.collection.changes.get("str")!.map((c) => c.id)).toEqual(["c1", "sense.echo.c1"]);
  });

  it("treats a selection whose source is gone as none, and doesn't select a passive Sense", () => {
    const stale = run([race, trait("t", [echolocation], { active: false })], { itemId: "t", senseId: "echo" });
    expect(stale.collection.selectedSense).toBeNull();
    expect(stale.collection.staleSense).toBe(true);
    expect(stale.senses.senses).toEqual([]);
    const passive = run([race, trait("t", [darkvision])], { itemId: "t", senseId: "dark" });
    expect(passive.collection.staleSense).toBe(true);
  });

  it("selecting a Sense never changes its Item's own activation; an unequipped device grants nothing", () => {
    const tracker = physicalView("g", "gear", { equipped: false, system: { senses: [sense("motion", { activation: "selectable" })] } });
    const result = run([race, tracker], { itemId: "g", senseId: "motion" });
    expect(result.collection.contributing.has("g")).toBe(false);
    expect(result.collection.staleSense).toBe(true);
  });
});

describe("Sense ranges", () => {
  it("resolves fixed and formula ranges from the prepared statistics, and null as no restriction", () => {
    const fixed = sense("fixed", { detection: [{ ...blankDetection("d"), range: "12" }] });
    const result = run([race, trait("t", [darkvision, fixed, tremor])], { itemId: "t", senseId: "tremor" });
    const [dark, fixedRange, tremorRange] = result.senses.senses;
    expect(dark!.vision!.range).toEqual({ formula: "@per.mod * 10", value: 40 });
    expect(fixedRange!.detection[0]!.range).toEqual({ formula: "12", value: 12 });
    expect(tremorRange!.detection[0]!.range).toEqual({ formula: null, value: null });
  });

  it("sees the effective Sense's own Changes in its range formula", () => {
    const boosting = sense("boost", { activation: "passive", detection: [{ ...blankDetection("d"), range: "@str.value" }], changes: { computed: [change("str", "10") as never], conditional: [] } });
    expect(run([race, trait("t", [boosting])]).senses.senses[0]!.detection[0]!.range.value).toBe(50);
  });

  it("leaves a failing range unavailable — never unlimited — and reports it once", () => {
    const broken = sense("broken", { vision: { mode: "darkvision", range: "@nothing * 2" } });
    const result = run([race, trait("t", [broken])]);
    expect(result.senses.senses[0]!.vision!.range).toEqual({ formula: "@nothing * 2", value: null, unavailable: true });
    expect(result.diagnostics.filter((d) => d.target === "senseRange")).toEqual([{ code: "formulaUnknownReference", detail: "@nothing", itemId: "t", changeId: "broken", target: "senseRange" }]);
  });

  it("never goes below zero, and doesn't report an ineffective Sense's range", () => {
    const negative = sense("neg", { detection: [{ ...blankDetection("d"), range: "-5" }] });
    const idle = sense("idle", { activation: "selectable", detection: [{ ...blankDetection("d"), range: "@nothing" }] });
    const result = run([race, trait("t", [negative, idle])]);
    expect(result.senses.senses[0]!.detection[0]!.range.value).toBe(0);
    expect(result.diagnostics.filter((d) => d.target === "senseRange")).toEqual([]);
  });

  it("reads the resolved Perceptive Range, with its Changes, and is unavailable when it is", () => {
    const perceptive = sense("perceptive", { vision: { mode: "darkvision", range: "@perceptiveRange" } });
    // PER 40 → 80 m, +20 from a Change.
    const result = run([race, trait("t", [perceptive], { changes: [change("perceptiveRange", "20") as never] })]);
    expect(result.resources.perceptiveRange.value).toBe(100);
    expect(result.senses.senses[0]!.vision!.range).toEqual({ formula: "@perceptiveRange", value: 100 });
    // No Perception: no Perceptive Range, so the range is unavailable, never unlimited.
    const blind = active("race", "race", {
      system: { baseCharacteristics: { ...Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 40])), per: null }, baseMythicCharacteristics: null, baseSize: "normal", bodyLocations: {} },
    });
    const unavailable = run([blind, trait("t", [perceptive])]);
    expect(unavailable.resources.perceptiveRange.value).toBeNull();
    expect(unavailable.senses.senses[0]!.vision!.range).toMatchObject({ value: null, unavailable: true });
  });
});
