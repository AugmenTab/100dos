import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS, type CharacteristicsSource } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import { collectActorItems } from "./collect.js";
import { resolveComposition } from "./composition.js";
import { prepareCharacteristics } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { active, change, view } from "./test-items.js";
import type { CollectableItem } from "./collect.js";

const lineup = (value: number) => Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, value]));
const advances = (entries: Record<string, number>) => ({ ...emptyAdvances(), ...entries });

const race = (id: string, system: Record<string, unknown> = {}, options = {}) =>
  active(id, "race", {
    ...options,
    system: { advances: emptyAdvances(), baseCharacteristics: lineup(30), baseMythicCharacteristics: null, baseSize: "normal", bodyLocations: { head: { label: "Head" } }, ...system },
  });
const soldierType = (id: string, system: Record<string, unknown> = {}, options = {}) =>
  active(id, "soldierType", {
    ...options,
    system: { advances: emptyAdvances(), baseCharacteristics: null, baseMythicCharacteristics: null, baseSize: null, bodyLocations: null, ...system },
  });
const template = (id: string, system: Record<string, unknown> = {}) => active(id, "template", { system: { advances: emptyAdvances(), ...system } });

const authored = (entries: Partial<Record<string, Partial<{ creation: number; advances: number; temp: number }>>> = {}): CharacteristicsSource =>
  Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { creation: 0, advances: 0, temp: 0, ...entries[id] }])) as CharacteristicsSource;

function prepare(items: CollectableItem[], own: CharacteristicsSource = authored()) {
  const diagnostics: Diagnostics = [];
  const collection = collectActorItems(items, diagnostics);
  const composition = resolveComposition(collection, diagnostics);
  const stage = prepareCharacteristics(composition, own, collection.changes, derivationLabels(PLAIN_TEXT), diagnostics);
  return { composition, stage, diagnostics, codes: diagnostics.map((d) => d.code) };
}

const total = (contributions: { value: number }[]) => contributions.reduce((sum, entry) => sum + entry.value, 0);

describe("composition", () => {
  it("takes whole profiles from the Race, falling back to the Soldier Type for what the Race lacks", () => {
    const { composition } = prepare([
      race("r", { baseCharacteristics: lineup(30), baseSize: "large", bodyLocations: {} }),
      soldierType("s", { baseCharacteristics: lineup(50), baseSize: "small", bodyLocations: { torso: { label: "Torso" } } }),
    ]);
    expect(composition.baseCharacteristics?.source.itemId).toBe("r");
    expect(composition.size).toEqual({ value: "large", source: { itemId: "r", label: "r" } });
    // An empty Race anatomy is absent, so the Soldier Type's is used whole.
    expect(composition.anatomy?.source.itemId).toBe("s");
    expect(Object.keys(composition.anatomy!.locations)).toEqual(["torso"]);
  });

  it("resolves each Mythic Characteristic on its own; zero is a value, null is absence", () => {
    const { stage } = prepare([
      race("r", { baseMythicCharacteristics: { str: 0, tou: null, agi: null } }),
      soldierType("s", { baseMythicCharacteristics: { str: 3, tou: 2, agi: null } }),
    ]);
    expect(stage.mythic.str).toEqual({ value: 0, contributions: [{ label: "DOS100.derivation.contribution.base", value: 0 }] });
    expect(stage.mythic.tou?.value).toBe(2);
    expect(stage.mythic.agi).toBeNull();
  });

  it("with no selection, reports that once and leaves dependent values unavailable instead of zero", () => {
    const { stage, codes } = prepare([]);
    expect(codes).toEqual(["noComposition"]);
    expect(stage.characteristics.str).toMatchObject({ base: null, value: null, mod: { value: null } });
    expect(stage.size).toEqual({ value: null, contributions: [], reach: { value: null, contributions: [] } });
  });

  it("uses nothing from conflicting Races or an inactive Soldier Type", () => {
    const { composition, codes } = prepare([race("r1"), race("r2"), view("s", "soldierType", { system: { active: false, baseCharacteristics: lineup(40) } })]);
    expect(composition.baseCharacteristics).toBeNull();
    expect(codes).toContain("compositionConflict");
    // A selection was attempted, so each missing part is named.
    expect(codes).toContain("missingBaseCharacteristics");
    expect(codes).not.toContain("noComposition");
  });

  it("names each part a selected Race doesn't supply", () => {
    const { codes } = prepare([race("r", { baseCharacteristics: null, baseSize: null, bodyLocations: {} })]);
    expect(codes).toEqual(["missingBaseCharacteristics", "missingSize", "missingAnatomy"]);
  });
});

describe("Characteristics", () => {
  it("adds base, creation, every source's advances, personal advances and temp, then Changes", () => {
    const { stage } = prepare(
      [
        race("r", { advances: advances({ str: 1 }) }),
        soldierType("s", { advances: advances({ str: 1 }) }),
        template("t", { advances: advances({ str: 1 }) }),
        active("a", "ability", { changes: [change("str", "2")] }),
      ],
      authored({ str: { creation: 10, advances: 1, temp: -3 } }),
    );
    const str = stage.characteristics.str;
    expect(str.value).toBe(30 + 10 + 20 - 3 + 2);
    expect(str.advancement).toBe(4);
    expect(total(str.contributions)).toBe(str.value);
    expect(str.mod.value).toBe(5);
    // The applied count, by kind of source and purchase.
    const key = "DOS100.derivation.contribution.";
    expect(str.advancementContributions).toEqual([
      { label: `${key}advanceSource.race`, value: 1 },
      { label: `${key}advanceSource.soldierType`, value: 1 },
      { label: `${key}advanceSource.template`, value: 1 },
      { label: `${key}personalAdvances`, value: 1 },
    ]);
  });

  it("caps advances at five, explains the cap, and keeps every source's count intact", () => {
    const { stage } = prepare(
      [race("r", { advances: advances({ agi: 3 }) }), template("t1", { advances: advances({ agi: 2 }) }), template("t2", { advances: advances({ agi: 2 }) })],
      authored({ agi: { advances: 1 } }),
    );
    const agi = stage.characteristics.agi;
    expect(agi.advancement).toBe(5);
    expect(agi.advancesAtCap).toBe(true);
    expect(agi.value).toBe(55);
    expect(agi.contributions.at(-1)).toEqual({ label: "DOS100.derivation.contribution.advanceCap", value: -15 });
    // The breakdown counts the same sources and cap in Advancements, and
    // sums to the applied count.
    expect(agi.advancementContributions.map((entry) => entry.value)).toEqual([3, 2, 2, 1, -3]);
    expect(total(agi.advancementContributions)).toBe(agi.advancement);
  });

  it("applies set before adds, floors at zero without a ceiling, and keeps modifier Changes separate", () => {
    const { stage } = prepare([
      race("r"),
      active("a", "ability", { changes: [change("tou", "120", { mode: "set" }), change("tou", "5"), change("int", "-90"), change("touModifier", "@tou.value / 10")] }),
    ]);
    expect(stage.characteristics.tou.value).toBe(125);
    expect(stage.characteristics.tou.mod.value).toBe(12 + 12);
    expect(stage.characteristics.int.value).toBe(0);
    expect(stage.characteristics.int.mod.value).toBe(0);
  });

  it("lets Characteristic formulas read bases and Mythic values but not peers' finished values", () => {
    const { stage, codes } = prepare([
      race("r", { baseMythicCharacteristics: { str: 2, tou: null, agi: null } }),
      active("a", "ability", { changes: [change("cha", "@ldr.base / 10 + @mythic.str"), change("wfr", "@per.value")] }),
    ]);
    expect(stage.characteristics.cha.value).toBe(35);
    expect(stage.characteristics.wfr.value).toBe(30);
    expect(codes).toEqual(["formulaUnavailableReference"]);
  });

  it("is the same on every run over the same input", () => {
    const items = [race("r"), active("a", "ability", { changes: [change("str", "5")] })];
    expect(prepare(items).stage).toEqual(prepare(items).stage);
  });
});

describe("Size and reach", () => {
  it("steps Size by add Changes, refuses set, and takes reach from the resulting Size", () => {
    const { stage, codes } = prepare([
      race("r", { baseSize: "normal" }),
      active("a", "ability", { changes: [change("size", "2"), change("size", "9", { mode: "set" }), change("reach", "1")] }),
    ]);
    expect(stage.size.value).toBe("huge");
    expect(stage.size.reach.value).toBe(4);
    expect(codes).toEqual(["unsupportedChangeMode"]);
  });

  it("keeps Size within the scale", () => {
    const { stage, codes } = prepare([race("r", { baseSize: "small" }), active("a", "ability", { changes: [change("size", "-5")] })]);
    expect(stage.size.value).toBe("mini");
    expect(codes).toEqual(["sizeOutOfRange"]);
  });

  it("leaves Unscalable reach unresolved unless a set supplies it", () => {
    expect(prepare([race("r", { baseSize: "unscalable" })]).stage.size.reach.value).toBeNull();
    const supplied = prepare([race("r", { baseSize: "unscalable" }), active("a", "ability", { changes: [change("reach", "40", { mode: "set" })] })]);
    expect(supplied.stage.size).toMatchObject({ value: "unscalable", reach: { value: 40 } });
  });
});
