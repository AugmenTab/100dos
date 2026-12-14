import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ammo, loaded } from "../../inventory/test-fixtures.js";
import { type CombatText, SEQUENCE_PREVIEW_RUNS, specialRulePill, storageComposition } from "./combat-context.js";
import { ap, combatActor as actor, combatFixture, fmj, magazine, weapon } from "./combat-test-fixtures.js";

// The Combat tab's context from one prepared Actor (combat-test-fixtures):
// Weapons by readiness, their Attacks, Magazines and storage controls,
// Natural and Other Attacks, Damage Resistance lined up by source, Energy
// Shields and Trainings. Texts come from en.json, so a missing key fails.

const en = JSON.parse(readFileSync("src/lang/en.json", "utf8")) as unknown;
const text: CombatText = {
  format: (key, data) => {
    const value = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en);
    if (typeof value !== "string") throw new Error(`Missing lang key: ${key}`);
    return value.replace(/\{(\w+)\}/g, (_, name: string) => String(data?.[name] ?? `{${name}}`));
  },
  number: (value) => String(value),
};

const context = (expanded: string[] = [], items = actor()) => combatFixture(text, expanded, items).context;

describe("Weapons", () => {
  it("lists equipped Weapons by nickname, carried others compactly with why they can't be equipped, and no uncarried ones", () => {
    const combat = context();
    expect(combat.weapons.map((w) => [w.id, w.name, w.expanded])).toEqual([["rifle", "Bessie", false]]);
    expect(combat.unequipped.rows.map((w) => [w.id, w.reason])).toEqual([
      ["carbine", null],
      ["pistol", "Stored in Pack: take it out in the Inventory to equip it."],
    ]);
    expect(combat.unequipped.expanded).toBe(false);
    expect(context(["unequipped", "weapon:rifle"]).weapons[0]!.expanded).toBe(true);
  });

  it("summarizes the Weapon: classification and Faction, Breakpoints and condition, reload, rounds loaded", () => {
    const rifle = context().weapons[0]!;
    expect(rifle).toMatchObject({
      classification: "Firearm · Rifle · UNSC",
      breakpoints: { value: 150, max: 200, conditionKey: "DOS100.breakpoints.condition.cracked" },
      ammunition: "4 / 36",
      workbench: true,
    });
    // 4 − floor(4/2) − floor(4/2) = 0, raised to the minimum of 1.
    expect(rifle.reload).toMatchObject({ text: "1 Half Actions", unavailable: false });
    expect(rifle.reload!.rows.map((row) => row.value).reduce((a, b) => Number(a) + Number(b), 0)).toBe(1);
  });

  it("keeps every Attack on the Weapon under it, the ranged one fed by the next round", () => {
    const [shoot, butt] = context().weapons[0]!.attacks;
    expect(shoot).toMatchObject({ actionId: "rifle-shoot", ready: true, damage: { text: "2D10+15" }, pierce: { text: "5" }, range: { text: "20–80 m" }, supply: { text: "AP [AP]", ready: true } });
    expect(shoot!.specialRules.map((rule) => rule.text)).toEqual(["Headshot"]);
    expect(shoot!.composition.map((row) => [row.abbreviation, row.count, row.next])).toEqual([["AP", 1, true], ["FMJ", 3, false]]);
    expect(butt).toMatchObject({ actionId: "rifle-butt", damage: { text: "1D5+3" }, supply: null, range: { text: "1 m" }, composition: [], specialRules: [] });
  });
});

describe("Special Rule pills", () => {
  it("show the effective value, each contributing step, and an unresolved rule as such", () => {
    const flame = specialRulePill({ id: "flame", nameKey: "DOS100.action.specialRules.flame", hasValue: true, value: 3, unresolved: false, problems: [], steps: [{ source: "Attack", operation: "set", operand: 2 }, { source: "Incendiary", operation: "add", operand: 1 }] }, text);
    expect(flame).toMatchObject({ text: "Flame 3", rows: [{ label: "Attack", value: "2" }, { label: "Incendiary", value: "+1" }, { label: "Total", value: "3" }] });
    const blast = specialRulePill({ id: "blast", nameKey: "DOS100.action.specialRules.blast", hasValue: true, value: null, unresolved: true, steps: [{ source: "Attack", operation: "set", operand: 4 }, { source: "AP", operation: "scale", operand: null }], problems: [{ source: "AP", formula: "@agi.mod", error: { kind: "unavailableReference", reference: "@agi.mod" } }] }, text);
    expect(blast.text).toBe("Blast ?");
    expect(blast.rows.at(-1)).toEqual({ label: "AP", value: "Can't be evaluated: @agi.mod" });
    // Enabled without a value: no number, never 0.
    expect(specialRulePill({ id: "stun", nameKey: "DOS100.action.specialRules.stun", hasValue: true, value: null, unresolved: false, problems: [], steps: [{ source: "Attack", operation: "enable", operand: null }] }, text).text).toBe("Stun");
  });
});

describe("Magazines", () => {
  const storage = () => context().weapons[0]!.storage!;

  it("lists the installed Magazine first, then compatible ones, one installed elsewhere disabled; never an incompatible one", () => {
    expect(storage().magazines.map((m) => [m.id, m.labelKey, m.control.enabled, m.location])).toEqual([
      ["magA", "DOS100.combat.ammunition.eject", true, ""],
      ["magB", "DOS100.combat.ammunition.swapIn", true, ""],
      ["magE", "DOS100.combat.ammunition.swapIn", true, "Stored in Pack"],
      ["magC", "DOS100.combat.ammunition.swapIn", false, "In carbine"],
    ]);
    expect(storage().magazines.find((m) => m.id === "magC")!.control.reasonKey).toBeTruthy();
    expect(storage().magazines.find((m) => m.id === "magB")!.composition).toBe("Empty");
  });

  it("offers Load, not Swap In, to a Weapon with nothing installed", () => {
    const items = actor().map((item) => (item.id === "rifle" ? weapon("rifle", { equipped: true, magazineId: null }) : item));
    const panel = context([], items).weapons[0]!.storage!;
    expect(panel.magazines.map((m) => [m.id, m.labelKey])).toEqual(["magA", "magB", "magE", "magC"].map((id) => [id, "DOS100.combat.ammunition.load"]));
    expect(panel.sequence).toEqual([]);
    expect(panel.controls).toEqual([]);
  });

  it("previews the loaded sequence as bounded runs, the next round first", () => {
    expect(storage().sequence).toEqual([
      { text: "AP ×1", name: "AP", next: true },
      { text: "FMJ ×3", name: "FMJ", next: false },
    ]);
    const runs: [typeof fmj, number][] = Array.from({ length: SEQUENCE_PREVIEW_RUNS + 2 }, (_, i) => [i % 2 ? fmj : ap, 1]);
    const items = actor().map((item) => (item.id === "magA" ? magazine("magA", loaded(runs)) : item));
    const panel = context([], items).weapons[0]!.storage!;
    expect(panel.sequence).toHaveLength(SEQUENCE_PREVIEW_RUNS);
    expect(panel.sequenceOverflow).toBe(2);
  });

  it("offers the installed storage's own operations, and lists compatible loose ammunition", () => {
    expect(storage().controls.map((c) => [c.action, c.control.enabled])).toEqual([["topUpMagazine", true], ["unloadMagazine", true]]);
    expect(storage().loose).toBe("FMJ ×40");
    const items = actor().map((item) => (item.id === "magA" ? magazine("magA", { type: "battery", value: 12 }) : item));
    expect(context([], items).weapons[0]!.storage!.controls.map((c) => c.action)).toEqual(["rechargeMagazine", "drainMagazine"]);
  });

  it("summarizes storage by definition, not by name", () => {
    const twin = ammo("twin", "FMJ", 1, { abbreviation: "FMJ", caliber: "7.62", weight: 0.5 });
    expect(storageComposition(loaded([[fmj, 2], [twin, 1], [fmj, 1]]), text)).toBe("FMJ ×3, FMJ ×1");
    expect(storageComposition({ type: "battery", value: 12 }, text)).toBe("Charge 12");
  });
});

describe("Natural and Other Attacks", () => {
  it("come from usable non-Weapon Items, by Attack type, naming their source", () => {
    const combat = context();
    expect(combat.naturalAttacks.map((a) => [a.source, a.actionId, a.range.text])).toEqual([["Claws", "claw", "1 m"]]);
    expect(combat.otherAttacks.map((a) => [a.source, a.actionId, a.range.text])).toEqual([["Psionics", "blast", "20 m"]]);
  });
});

describe("Damage Resistance", () => {
  it("has a row per location, columns B, P, S, and lines up each source's Contributions across them", () => {
    const dr = context(["dr:torso"]).damageResistance;
    expect(dr.columns.map((c) => c.type)).toEqual(["bludgeoning", "piercing", "slashing"]);
    expect(dr.rows.map((row) => [row.key, row.label, row.expanded])).toEqual([["head", "Head", false], ["torso", "Torso", true], ["leftArm", "Left Arm", false]]);
    const torso = dr.rows.find((row) => row.key === "torso")!;
    // TOU 4 + Natural Armor (2, halved to 1 where the Vest rates the type)
    // + Vest + Hardened 1 + Hardened 2.
    expect(torso.tracks.map((t) => t.text)).toEqual(["9", "18", "16"]);
    expect(torso.contributions.map((row) => [row.label, row.itemId, row.values])).toEqual([
      ["DOS100.derivation.contribution.terms.toughnessModifier", null, ["+4", "+4", "+4"]],
      ["DOS100.derivation.contribution.terms.naturalArmor", null, ["+2", "", ""]],
      ["Hardened", "hard1", ["+1", "+1", "+1"]],
      ["Hardened", "hard2", ["+2", "+2", "+2"]],
      ["Vest", "vest", ["", "+10", "+8"]],
      ["DOS100.derivation.contribution.terms.naturalArmorHalved", null, ["", "+1", "+1"]],
    ]);
  });
});

describe("Energy Shields and Trainings", () => {
  it("lists every eligible source with its role", () => {
    const shields = context().energyShields!;
    expect(shields.rows.map((row) => [row.itemId, row.role, row.editable, row.canSelect, row.integrity, row.remainingDelay])).toEqual([
      ["vest", "primary", true, false, 40, 1],
      // A stackable shield can be promoted to primary.
      ["bubble", "overshield", true, true, 10, 0],
    ]);
    expect(shields.primaryId).toBe("vest");
  });

  it("is omitted when nothing protects the Actor", () => {
    const items = actor().filter((item) => item.id !== "vest" && item.id !== "bubble");
    expect(context([], items).energyShields).toBeNull();
  });

  it("lists acquired Trainings in registry order and by name", () => {
    const combat = context();
    expect(combat.weaponTrainings.map((t) => t.id)).toEqual(["basic", "melee"]);
    expect(combat.allWeaponTrainingsAcquired).toBe(false);
    expect(combat.factionTrainings).toEqual([{ key: "UNSC", name: "UNSC", xpCost: 50 }]);
  });
});
