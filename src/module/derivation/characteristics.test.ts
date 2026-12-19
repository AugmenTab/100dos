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
  it("takes the lineup from the Race, and Size and anatomy whole from it, falling back for what it lacks", () => {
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

  it("takes Mythic availability from the Race alone; zero is a value, null is absence", () => {
    const { stage } = prepare([
      race("r", { baseMythicCharacteristics: { str: 0, tou: null, agi: null } }),
      soldierType("s", { baseMythicCharacteristics: { str: 3, tou: 2, agi: 1 } }),
    ]);
    expect(stage.mythic.str).toEqual({
      base: 0,
      advancement: 0,
      advancementContributions: [],
      advancesAtCap: false,
      value: 0,
      contributions: [{ label: "DOS100.derivation.contribution.base", value: 0 }],
    });
    // The Race's absences don't fall back to the Soldier Type's values.
    expect(stage.mythic.tou).toBeNull();
    expect(stage.mythic.agi).toBeNull();
  });

  it("gives a Race without any Mythic profile no Mythic Characteristics, whatever the Soldier Type has", () => {
    const { stage } = prepare([race("r"), soldierType("s", { baseMythicCharacteristics: { str: 3, tou: 2, agi: 1 } })]);
    expect(stage.mythic).toEqual({ str: null, tou: null, agi: null });
  });

  it("uses the Soldier Type's lineup and Mythic profile when no Race is selected", () => {
    const { stage, composition } = prepare([soldierType("s", { baseCharacteristics: lineup(40), baseMythicCharacteristics: { str: 2, tou: null, agi: null } })]);
    expect(composition.baseCharacteristics?.source.itemId).toBe("s");
    expect(stage.characteristics.str.value).toBe(40);
    expect(stage.mythic.str?.value).toBe(2);
    expect(stage.mythic.tou).toBeNull();
  });

  it("with no selection, reports that once and leaves dependent values unavailable instead of zero", () => {
    const { stage, codes } = prepare([]);
    expect(codes).toEqual(["noComposition"]);
    expect(stage.characteristics.str).toMatchObject({ base: null, value: null, mod: { value: null } });
    expect(stage.size).toEqual({ value: null, base: null, contributions: [], reach: { value: null, contributions: [] } });
  });

  it("names the Race or Soldier Type supplying the base Size, whichever the precedence picks", () => {
    const fromRace = prepare([race("Spartan", { baseSize: "large" }), soldierType("Marine", { baseSize: "small" })]);
    expect(fromRace.stage.size.base).toEqual({ value: "large", source: "Spartan" });
    const fromSoldierType = prepare([race("Human", { baseSize: null }), soldierType("Spartan-II", { baseSize: "large" })]);
    expect(fromSoldierType.stage.size.base).toEqual({ value: "large", source: "Spartan-II" });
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

  it("treats a selected Race without a lineup as incomplete rather than using the Soldier Type's", () => {
    const { stage, codes } = prepare([race("r", { baseCharacteristics: null }), soldierType("s", { baseCharacteristics: lineup(50) })]);
    expect(codes).toContain("missingBaseCharacteristics");
    expect(stage.characteristics.str).toMatchObject({ available: "incomplete", value: null });
  });
});

describe("Characteristic availability", () => {
  const withoutLdr = { ...lineup(30), ldr: null, agi: 0 };

  it("tells an intentional absence from zero and from an incomplete profile", () => {
    const { stage, codes } = prepare([race("r", { baseCharacteristics: withoutLdr })]);
    expect(stage.characteristics.ldr).toMatchObject({ available: "absent", base: null, value: null, mod: { value: null } });
    expect(stage.characteristics.agi).toMatchObject({ available: "present", base: 0, value: 0, mod: { value: 0 } });
    expect(stage.characteristics.str.available).toBe("present");
    expect(codes).toEqual([]);
    expect(prepare([]).stage.characteristics.ldr.available).toBe("incomplete");
  });

  it("never falls back to the Soldier Type's value for a Characteristic the Race leaves absent", () => {
    const { stage } = prepare([race("r", { baseCharacteristics: withoutLdr }), soldierType("s", { baseCharacteristics: lineup(50) })]);
    expect(stage.characteristics.ldr.value).toBeNull();
  });

  it("keeps creation, advances and temp stored but inert while absent, and applies them again when present", () => {
    const own = authored({ ldr: { creation: 5, advances: 2, temp: 3 } });
    const absent = prepare([race("r", { baseCharacteristics: withoutLdr })], own);
    expect(absent.stage.characteristics.ldr.value).toBeNull();
    expect(absent.stage.characteristics.ldr.advancement).toBe(2);
    const present = prepare([race("r")], own);
    expect(present.stage.characteristics.ldr.value).toBe(30 + 5 + 10 + 3);
  });

  it("doesn't let an ordinary Change establish an absent Characteristic", () => {
    const { stage } = prepare([race("r", { baseCharacteristics: withoutLdr }), active("a", "ability", { changes: [change("ldr", "40", { mode: "set" }), change("ldrModifier", "2")] })]);
    expect(stage.characteristics.ldr).toMatchObject({ value: null, mod: { value: null } });
  });

  it("leaves formulas over an absent Characteristic unavailable rather than zero", () => {
    const { stage, codes } = prepare([race("r", { baseCharacteristics: withoutLdr }), active("a", "ability", { changes: [change("cha", "@ldr.base")] })]);
    expect(stage.characteristics.cha.value).toBe(30);
    expect(codes).toEqual(["formulaUnavailableReference"]);
  });
});

describe("Mythic Characteristics", () => {
  const prepareMythic = (items: CollectableItem[], mythicAdvances = { str: 0, tou: 0, agi: 0 }) => {
    const diagnostics: Diagnostics = [];
    const collection = collectActorItems(items, diagnostics);
    const composition = resolveComposition(collection, diagnostics);
    return { stage: prepareCharacteristics(composition, authored(), collection.changes, derivationLabels(PLAIN_TEXT), diagnostics, mythicAdvances), codes: diagnostics.map((d) => d.code) };
  };
  const armor = (formula: string, mode: "add" | "set" = "add") => active("armor", "ability", { changes: [change("mythicStr", formula, { mode })] });

  it("lets a positive Change establish an absent Mythic Characteristic, with an absent Base", () => {
    const { stage } = prepareMythic([race("r"), armor("3")]);
    expect(stage.mythic.str).toMatchObject({ base: null, value: 3 });
    expect(total(stage.mythic.str!.contributions)).toBe(3);
  });

  it("returns to absence when the granting Change goes away", () => {
    expect(prepareMythic([race("r")]).stage.mythic.str).toBeNull();
  });

  it("doesn't establish one from a zero, negative or failing Change", () => {
    expect(prepareMythic([race("r"), armor("0")]).stage.mythic.str).toBeNull();
    expect(prepareMythic([race("r"), armor("-2")]).stage.mythic.str).toBeNull();
    const failing = prepareMythic([race("r"), armor("@nothing")]);
    expect(failing.stage.mythic.str).toBeNull();
    // A failing formula is still reported once.
    expect(failing.codes).toEqual(["formulaUnknownReference"]);
  });

  it("keeps a present Mythic Characteristic present when reduced to zero", () => {
    const { stage } = prepareMythic([race("r", { baseMythicCharacteristics: { str: 2, tou: null, agi: null } }), armor("-5")]);
    expect(stage.mythic.str).toMatchObject({ base: 2, value: 0 });
  });

  it("adds personal advancements only while the Characteristic exists, and never establishes one with them", () => {
    expect(prepareMythic([race("r")], { str: 2, tou: 0, agi: 0 }).stage.mythic.str).toBeNull();
    const granted = prepareMythic([race("r"), armor("3")], { str: 2, tou: 0, agi: 0 });
    expect(granted.stage.mythic.str).toMatchObject({ value: 5, advancement: 2, advancesAtCap: true });
    const innate = prepareMythic([race("r", { baseMythicCharacteristics: { str: 1, tou: null, agi: null } })], { str: 1, tou: 0, agi: 0 });
    expect(innate.stage.mythic.str).toMatchObject({ base: 1, value: 2, advancement: 1, advancesAtCap: false });
    expect(innate.stage.mythic.str!.advancementContributions).toEqual([{ label: "DOS100.derivation.contribution.personalAdvances", value: 1 }]);
  });

  it("resolves before ordinary Characteristic Changes, which can read it", () => {
    const { stage } = prepareMythic([race("r"), armor("3"), active("b", "ability", { changes: [change("str", "@mythic.str")] })]);
    expect(stage.characteristics.str.value).toBe(33);
    expect(stage.scope.get("mythic.str")).toBe(3);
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
