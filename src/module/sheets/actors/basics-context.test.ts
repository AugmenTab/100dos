import { describe, expect, it } from "vitest";
import { type PcSystem } from "../../actors/pc.js";
import { CHARACTERISTIC_IDS } from "../../characteristic.js";
import { basicsContext, basicsDefenses, basicsSenses } from "./basics-context.js";
import { type Defense, blankDefense } from "../../defense.js";
import { type PreparedDefense, defenseSection } from "../../derivation/defenses.js";
import type { PreparedSense, SenseStage } from "../../derivation/senses.js";
import { blankSense } from "../../sense.js";
import { senseRows } from "../items/sense-context.js";

function system(overrides: Partial<Record<string, unknown>> = {}): PcSystem {
  const characteristics = Object.fromEntries(
    CHARACTERISTIC_IDS.map((id) => [
      id,
      { available: "present", base: 30, creation: 2, advances: 0, temp: 0, advancement: 0, advancementContributions: [], advancesAtCap: false, value: 32, contributions: [], mod: { value: 3, contributions: [] } },
    ]),
  );
  return {
    characteristics,
    mythicCharacteristics: { str: null, tou: null, agi: null },
    mythicAdvances: { str: 0, tou: 0, agi: 0 },
    size: { value: "normal", base: { value: "normal", source: "Human" }, contributions: [], reach: { value: 1, contributions: [] } },
    wounds: { upgrades: 0 },
    luck: { purchased: 0, burnt: 0 },
    languages: {},
    language: { value: 0, max: 4, contributions: [] },
    ...overrides,
  } as unknown as PcSystem;
}

const none = { races: [], soldierTypes: [] };

describe("basicsContext: Characteristics", () => {
  it("has a row only for present Characteristics, zero included, then the Mythic ones", () => {
    const s = system();
    s.characteristics.ldr = { ...s.characteristics.ldr, available: "absent", base: null, value: null, mod: { value: null, contributions: [] } };
    s.characteristics.agi = { ...s.characteristics.agi, base: 0, value: 0, mod: { value: 0, contributions: [] } };
    s.mythicCharacteristics.tou = { base: null, advancement: 0, advancementContributions: [], advancesAtCap: false, value: 3, contributions: [] };
    const rows = basicsContext(s, none).characteristicRows;
    expect(rows.map((row) => `${row.kind}-${row.id}`)).toEqual([...CHARACTERISTIC_IDS.filter((id) => id !== "ldr").map((id) => `ordinary-${id}`), "mythic-tou"]);
    expect(rows.find((row) => row.id === "agi")).toMatchObject({ base: 0, value: 0, mod: { value: 0 } });
    // Granted by Changes: no foundational value is invented.
    expect(rows.at(-1)).toMatchObject({ base: null, creation: null, mod: null, value: 3 });
  });

  it("totals stored Creation across all ten, an absent one's included", () => {
    const s = system();
    s.characteristics.ldr = { ...s.characteristics.ldr, available: "absent", creation: 7 };
    expect(basicsContext(s, none).creationTotal).toBe(9 * 2 + 7);
  });

  it("enables plus below five applied and minus only with a purchase", () => {
    const s = system();
    s.characteristics.str = { ...s.characteristics.str, advances: 0, advancement: 2 };
    s.characteristics.tou = { ...s.characteristics.tou, advances: 1, advancement: 5 };
    const rows = basicsContext(s, none).characteristicRows;
    expect(rows[0]!.advance).toMatchObject({ count: 2, max: 5, canPurchase: true, canRefund: false });
    expect(rows[1]!.advance).toMatchObject({ count: 5, canPurchase: false, canRefund: true });
  });

  it("gives Mythic rows two pips", () => {
    const s = system({ mythicAdvances: { str: 1, tou: 0, agi: 0 } });
    s.mythicCharacteristics.str = { base: 1, advancement: 1, advancementContributions: [], advancesAtCap: false, value: 2, contributions: [] };
    expect(basicsContext(s, none).characteristicRows.at(-1)!.advance).toMatchObject({ count: 1, max: 2, canPurchase: true, canRefund: true });
  });
});

describe("basicsContext: composition, upgrades and Languages", () => {
  it("marks the active Item of each type, and None when there is none", () => {
    const context = basicsContext(system(), {
      races: [
        { id: "a", name: "Human", img: null, active: false },
        { id: "b", name: "Sangheili", img: "x.webp", active: true },
      ],
      soldierTypes: [{ id: "c", name: "ODST", img: null, active: false }],
    });
    expect(context.races.rows.map((row) => row.selected)).toEqual([false, true]);
    expect(context.races.noneSelected).toBe(false);
    expect(context.soldierTypes.noneSelected).toBe(true);
    expect(context.races.rows[0]!.img).toBe("icons/svg/item-bag.svg");
  });

  it("caps Wound upgrades at five and Luck at seven", () => {
    const context = basicsContext(system({ wounds: { upgrades: 5 }, luck: { purchased: 3, burnt: 2 } }), none);
    expect(context.wounds).toMatchObject({ count: 5, max: 5, canPurchase: false, canRefund: true });
    expect(context.luck).toMatchObject({ count: 3, max: 7, canPurchase: true });
    expect(context.burntLuck).toBe(2);
  });

  it("lists Languages by name with the count and limit, flagging excess without removing any", () => {
    const languages = { k1: { name: "Sangheili", xpCost: 150 }, k2: { name: "English", xpCost: 0 } };
    const context = basicsContext(system({ languages, language: { value: 2, max: 1, contributions: [] } }), none);
    expect(context.languages.map((l) => l.name)).toEqual(["English", "Sangheili"]);
    expect(context.language).toMatchObject({ value: 2, max: 1, overLimit: true });
    expect(basicsContext(system({ languages, language: { value: 2, max: null, contributions: [] } }), none).language.overLimit).toBe(false);
  });
});

describe("basicsSenses", () => {
  const format = (key: string, data?: Record<string, unknown>) => (data ? `${key}${JSON.stringify(data)}` : key);
  const prepared = (id: string, overrides: Partial<PreparedSense> = {}): PreparedSense => ({
    itemId: "item1", sourceLabel: "Helmet <VISR>", id, name: id, description: "", activation: "passive", effective: true, vision: null, detection: [], computedChanges: 0, conditionalNotes: 0, ...overrides,
  });

  it("offers no sensory mode control without selectable Senses", () => {
    const stage: SenseStage = { senses: [prepared("smell")], selectable: [] };
    const result = basicsSenses(stage, null, format);
    expect(result.modes).toBeNull();
    expect(result.pills).toMatchObject([{ key: "item1.smell", activation: "passive", effective: true, rangeLabel: "" }]);
  });

  it("marks the selection, falls back to ordinary vision for a stale one, and escapes tooltip text", () => {
    const vision = prepared("visr", { activation: "selectable", effective: false, vision: { mode: "lightAmplification", range: { formula: "30", value: 30 } } });
    const stage: SenseStage = { senses: [vision], selectable: [vision] };
    const selected = basicsSenses(stage, { itemId: "item1", senseId: "visr" }, format);
    expect(selected.modes?.map((m) => [m.value, m.selected])).toEqual([["", false], ["item1.visr", true]]);
    expect(selected.pills[0]).toMatchObject({ effective: false, rangeLabel: 'DOS100.sense.basics.range{"metres":30}' });
    expect(selected.pills[0]!.tooltipHtml).toContain("Helmet &lt;VISR&gt;");
    expect(selected.pills[0]!.tooltipHtml).toContain("DOS100.sense.basics.notInEffect");
    const stale = basicsSenses(stage, { itemId: "gone", senseId: "visr" }, format);
    expect(stale.modes?.[0]).toMatchObject({ value: "", selected: true });
  });

  it("says when a range can't be calculated and when a behaviour isn't automated", () => {
    const tremor = prepared("tremor", { detection: [{ id: "d", mode: "tremor", obstruction: "respectWalls", resolution: "presence", range: { formula: "@x", value: null, unavailable: true } }] });
    const pill = basicsSenses({ senses: [tremor], selectable: [] }, null, format).pills[0]!;
    expect(pill.rangeLabel).toBe("");
    expect(pill.tooltipHtml).toContain("DOS100.sense.basics.rangeUnavailable");
    expect(pill.tooltipHtml).toContain("DOS100.sense.basics.unautomated");
    // A supported mode at a resolution a token can't show is descriptive too.
    const vague = prepared("vague", { detection: [{ id: "d", mode: "general", obstruction: "ignoreWalls", resolution: "presence", range: { formula: "10", value: 10 } }] });
    expect(basicsSenses({ senses: [vague], selectable: [] }, null, format).pills[0]!.tooltipHtml).toContain("DOS100.sense.basics.unautomated");
    const blip = prepared("blip", { detection: [{ id: "d", mode: "general", obstruction: "ignoreWalls", resolution: "position", range: { formula: "25", value: 25 } }] });
    expect(basicsSenses({ senses: [blip], selectable: [] }, null, format).pills[0]!.tooltipHtml).toContain("DOS100.sense.basics.unautomated");
    const full = prepared("full", { detection: [{ id: "d", mode: "general", obstruction: "ignoreWalls", resolution: "full", range: { formula: "10", value: 10 } }] });
    expect(basicsSenses({ senses: [full], selectable: [] }, null, format).pills[0]!.tooltipHtml).not.toContain("DOS100.sense.basics.unautomated");
  });
});

describe("basicsDefenses", () => {
  const format = (key: string, data?: Record<string, unknown>) => (data ? `${key}(${Object.values(data).join("|")})` : key);
  const prepared = (defense: Defense, overrides: Partial<PreparedDefense> = {}): PreparedDefense => ({ itemId: "trait", sourceLabel: "Lycanthropy", defense, section: defenseSection(defense), stacking: null, ...overrides });
  const nonSilver = { ...blankDefense("ward", "Non-Silver"), match: { all: [], any: [], exclude: [{ type: "material" as const, value: "Silver" }] } };
  const headshot = { ...blankDefense("head", "Headshot"), classification: "immunity" as const, target: "specialRule" as const, rule: "headshot" as const, operation: { kind: "suppress" as const } };
  const effects = { ...blankDefense("sde", "Special Damage Effects"), classification: "immunity" as const, target: "specialDamageEffects" as const, operation: { kind: "prevent" as const } };

  it("groups pills by section in order, leaving empty sections out; numeric operations read in the pill", () => {
    const sections = basicsDefenses({ defenses: [prepared(headshot), prepared(nonSilver), prepared(effects)] }, format);
    expect(sections.map((s) => [s.key, s.pills.map((p) => p.label)])).toEqual([
      ["damage.resistance", ["Non-Silver ×0.5"]],
      ["damage.immunity", ["Special Damage Effects"]],
      ["specialRule.immunity", ["Headshot"]],
    ]);
    expect(basicsDefenses({ defenses: [] }, format)).toEqual([]);
  });

  it("explains source, target, operation and stage, criteria, and every source of a stacking group", () => {
    const [section] = basicsDefenses({ defenses: [prepared(nonSilver)] }, format);
    const tooltip = section!.pills[0]!.tooltipHtml;
    expect(tooltip).toContain("DOS100.defense.basics.source(Lycanthropy)");
    expect(tooltip).toContain("DOS100.defense.target.damage");
    expect(tooltip).toContain("×0.5 (DOS100.defense.stage.beforeDr)");
    expect(tooltip).toContain("DOS100.defense.match.exclude: Silver");
    const hide = { ...nonSilver, stacking: "Hide" };
    const grouped = prepared(hide, { stacking: { key: "hide", members: [{ itemId: "a", defenseId: "ward", sourceLabel: "A", defense: hide }, { itemId: "b", defenseId: "ward2", sourceLabel: "B <2>", defense: { ...hide, id: "ward2" } }] } });
    const [groupPill] = basicsDefenses({ defenses: [grouped] }, format)[0]!.pills;
    // Authored identically (only their ids differ): one version, every source.
    expect(groupPill!.label).toBe("Non-Silver ×0.5");
    expect(groupPill!.tooltipHtml).toContain("DOS100.defense.basics.sources(A, B &lt;2&gt;)");
    expect(groupPill!.tooltipHtml).not.toContain("DOS100.defense.basics.variants");
    expect(groupPill!.tooltipHtml).toContain("DOS100.defense.basics.stacking(Hide)");
  });

  it("shows each differing version of a stacking group, never as one cumulative rule", () => {
    const hide = { ...nonSilver, stacking: "Hide" };
    const stronger = { ...hide, id: "ward2", operation: { kind: "numeric" as const, type: "scale" as const, value: "0.25", stage: "afterDr" as const } };
    const members = [
      { itemId: "a", defenseId: "ward", sourceLabel: "A", defense: hide },
      { itemId: "b", defenseId: "ward2", sourceLabel: "B", defense: stronger },
      { itemId: "c", defenseId: "ward", sourceLabel: "C", defense: hide },
    ];
    const [pill] = basicsDefenses({ defenses: [prepared(hide, { stacking: { key: "hide", members } })] }, format)[0]!.pills;
    // The pill doesn't claim one strength when the versions differ.
    expect(pill!.label).toBe("Non-Silver");
    expect(pill!.tooltipHtml).toContain("DOS100.defense.basics.variants");
    expect(pill!.tooltipHtml).toMatch(/DOS100\.defense\.basics\.variant\(A, C\|[^)]*×0\.5 \(DOS100\.defense\.stage\.beforeDr/);
    expect(pill!.tooltipHtml).toMatch(/DOS100\.defense\.basics\.variant\(B\|[^)]*×0\.25 \(DOS100\.defense\.stage\.afterDr/);
    expect(pill!.tooltipHtml).not.toContain("DOS100.defense.basics.sources(");
  });

  it("keeps each descriptive member's own text: the text is the rule", () => {
    const relic = { ...blankDefense("r1", "Relic"), classification: "vulnerability" as const, target: "descriptive" as const, operation: null, stacking: "Relic", description: "Silver burns: +1D10 damage." };
    const other = { ...relic, id: "r2", description: "Cold iron wards: the creature can't cross it." };
    const members = [
      { itemId: "a", defenseId: "r1", sourceLabel: "Curse", defense: relic },
      { itemId: "b", defenseId: "r2", sourceLabel: "Bloodline", defense: other },
    ];
    const tooltip = basicsDefenses({ defenses: [prepared(relic, { stacking: { key: "relic", members } })] }, format)[0]!.pills[0]!.tooltipHtml;
    expect(tooltip).toContain("DOS100.defense.basics.variants");
    expect(tooltip).toContain("DOS100.defense.basics.variant(Curse|Relic; Silver burns: +1D10 damage.;");
    expect(tooltip).toContain("DOS100.defense.basics.variant(Bloodline|Relic; Cold iron wards: the creature can't cross it.;");
  });
});

describe("senseRows", () => {
  it("summarises capabilities, or calls a Sense with none descriptive", () => {
    const localize = (key: string) => key;
    const sense = { ...blankSense("s", "Nose"), vision: { mode: "darkvision" as const, range: null } };
    expect(senseRows([sense, blankSense("t", "Plain")], localize).map((r) => r.summary)).toEqual(["DOS100.sense.visionMode.darkvision", "DOS100.sense.descriptive"]);
  });
});
