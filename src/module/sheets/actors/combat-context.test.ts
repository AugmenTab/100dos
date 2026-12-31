import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ammo, loaded } from "../../inventory/test-fixtures.js";
import { setFingerprintFunction } from "../../items/ammunition-snapshot.js";
import { active } from "../../derivation/test-items.js";
import { type CombatText, SEQUENCE_PREVIEW_RUNS, specialRulePill, storageComposition, weaponGroup } from "./combat-context.js";
import { ap, combatActor as actor, attackAction, combatFixture, fmj, knives, magazine, weapon } from "./combat-test-fixtures.js";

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

const context = (expanded: string[] = [], items = actor()) => {
  const combat = combatFixture(text, expanded, items).context;
  return { ...combat, weapons: combat.weaponGroups.flatMap((group) => group.weapons) };
};

describe("Weapons", () => {
  it("groups each Weapon once by what it does: firing is ranged, striking melee even when it can be thrown, only thrown ranged", () => {
    const of = (...types: string[]) => types.map((type) => ({ type }));
    expect(weaponGroup(of("rangedAttack", "meleeAttack"), "firearm")).toBe("ranged");
    expect(weaponGroup(of("meleeAttack", "thrownAttack"), "dagger")).toBe("melee");
    expect(weaponGroup(of("thrownAttack", "meleeAttack"), "dagger")).toBe("melee");
    expect(weaponGroup(of("thrownAttack"), "grenade")).toBe("ranged");
    expect([weaponGroup([], "sword"), weaponGroup([], "firearm"), weaponGroup([], undefined)]).toEqual(["melee", "ranged", "ranged"]);
    // A group with no Weapon isn't shown.
    expect(context().weaponGroups.map((g) => [g.id, g.labelKey, g.weapons.map((w) => w.id)])).toEqual([["ranged", "DOS100.combat.weapons.groups.ranged", ["rifle"]]]);
  });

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
    // AP and FMJ change nothing: both listed, with no figure columns.
    expect(shoot!.comparison).toEqual({ columns: [], rows: [expect.objectContaining({ abbreviation: "AP", count: 1, next: true, cells: [] }), expect.objectContaining({ abbreviation: "FMJ", count: 3, next: false, cells: [] })] });
    expect(butt).toMatchObject({ actionId: "rifle-butt", damage: { text: "1D5+3" }, supply: null, range: { text: "1 m" }, comparison: null, specialRules: [] });
  });

  it("compares the loaded definitions on exactly the figures that differ, To Hit and Optimal Range included", () => {
    const tracer = ammo("tracer", "Tracer", 0, { abbreviation: "T", caliber: "7.62" });
    (tracer.system as { attackOverrides: unknown }).attackOverrides = { toHit: { type: "add", value: "10" }, range: { max: { type: "add", value: "20" } } };
    const items = actor().map((item) => (item.id === "magA" ? magazine("magA", loaded([[tracer, 1], [fmj, 2]])) : item));
    const shoot = context([], items).weapons[0]!.attacks[0]!;
    const { columns, rows } = shoot.comparison!;
    expect(columns.map((c) => c.key)).toEqual(["test", "range"]);
    expect(rows.map((row) => [row.abbreviation, row.count, row.cells[1]!.text])).toEqual([["T", 1, "20–100 m"], ["FMJ", 2, "20–80 m"]]);
    expect(Number(rows[0]!.cells[0]!.text) - Number(rows[1]!.cells[0]!.text)).toBe(10);
    // The next round is the head of the sequence, its figures the Attack's.
    expect(shoot.range.text).toBe("20–100 m");
  });

  it("compares Damage Type, Special Damage, Materials and Attack Properties, each in its own category", () => {
    const incendiary = ammo("inc", "Incendiary", 0, { abbreviation: "I", caliber: "7.62" });
    Object.assign(incendiary.system, { attackOverrides: { damageTypes: ["slashing"], specialDamage: { type: "add", value: "3" } }, materials: ["Silver"] });
    const blessed = ammo("blessed", "Blessed", 0, { abbreviation: "B", caliber: "7.62" });
    Object.assign(blessed.system, { attackProperties: ["Silver"] });
    const items = actor().map((item) => (item.id === "magA" ? magazine("magA", loaded([[incendiary, 1], [blessed, 2]])) : item));
    const { columns, rows } = context([], items).weapons[0]!.attacks[0]!.comparison!;
    expect(columns.map((c) => c.key)).toEqual(["damageTypes", "specialDamage", "materials", "properties"]);
    expect(rows.map((row) => row.cells.map((cell) => cell.text))).toEqual([
      ["Slashing", "+3", "Silver", "—"],
      ["Piercing", "0", "—", "Silver"],
    ]);
  });

  it("keeps a valid zero Special Damage apart from one that can't be resolved", () => {
    const broken = ammo("broken", "Broken", 0, { abbreviation: "X", caliber: "7.62" });
    Object.assign(broken.system, { attackOverrides: { specialDamage: { type: "add", value: "@nothing.here" } } });
    const items = actor().map((item) => (item.id === "magA" ? magazine("magA", loaded([[broken, 1], [fmj, 2]])) : item));
    const { columns, rows } = context([], items).weapons[0]!.attacks[0]!.comparison!;
    expect(columns.map((c) => c.key)).toEqual(["specialDamage"]);
    expect(rows.map((row) => [row.abbreviation, row.cells[0]!.text, row.cells[0]!.unavailable])).toEqual([["X", "—", true], ["FMJ", "0", false]]);
  });

  it("reads Special Rules in the comparison as everywhere: Name (value)", () => {
    const incendiary = ammo("inc", "Incendiary", 0, { abbreviation: "I", caliber: "7.62" });
    Object.assign(incendiary.system, { attackOverrides: { specialRules: { flame: { mode: "override", formula: "3" }, kill: { mode: "override", formula: "0" } } } });
    const items = actor().map((item) => (item.id === "magA" ? magazine("magA", loaded([[incendiary, 1], [fmj, 2]])) : item));
    const { columns, rows } = context([], items).weapons[0]!.attacks[0]!.comparison!;
    const rules = columns.findIndex((c) => c.key === "specialRules");
    expect(rows.map((row) => row.cells[rules]!.text)).toEqual(["Flame (3), Headshot, Kill (0)", "Headshot"]);
  });

  it("shows no comparison for a single loaded definition", () => {
    const items = actor().map((item) => (item.id === "magA" ? magazine("magA", loaded([[fmj, 4]])) : item));
    const shoot = context([], items).weapons[0]!.attacks[0]!;
    expect(shoot.comparison).toBeNull();
    expect(shoot.supply).toMatchObject({ text: "FMJ [FMJ]" });
  });

  it("states every firing mode's parameters, its charge included", () => {
    const modes = [
      { id: "a", firing: { type: "flintlock" }, charge: null },
      { id: "b", firing: { type: "burst", rate: "3" }, charge: "2" },
    ];
    const items = actor().map((item) => (item.id === "psi" ? active("psi", "trait", { name: "Psionics", system: { actions: { pinned: false, items: { blast: attackAction("rangedAttack", { range: { type: "meters", value: "20" }, attack: { held: "default", characteristic: "wfr", bonus: "", critical: { success: 0, failure: 0 }, firingModes: modes } }) } } } }) : item));
    const firing = context([], items).otherAttacks[0]!.details.find((d) => d.labelKey === "DOS100.action.firing.label")!;
    expect(firing.text).toBe("Flintlock, Burst (3, Charge 2)");
  });
});

describe("Weapon stacks", () => {
  const fixture = (quantity: number, equipped: boolean, unfinished: Record<string, string> = {}) =>
    combatFixture(text, ["weapon:knives", "unequipped"], [...actor(), knives(quantity, equipped)], {}, unfinished).context;
  const weapons = (combat: ReturnType<typeof fixture>) => combat.weaponGroups.flatMap((g) => g.weapons);

  it("is one Weapon with one row per Attack, whatever its quantity, showing what remains", () => {
    const stack = weapons(fixture(6, true)).find((w) => w.id === "knives")!;
    expect(stack.ammunition).toBe("6 remaining");
    expect(stack.attacks.map((a) => a.actionId)).toEqual(["knives-throw", "knives-stab"]);
    // Throwing takes one; stabbing doesn't.
    const remaining = stack.attacks.map((a) => a.details.find((d) => d.labelKey === "DOS100.combat.attack.remaining")?.text ?? null);
    expect(remaining).toEqual(["6", null]);
    // An individual Weapon says nothing about quantity.
    const rifle = weapons(fixture(6, true)).find((w) => w.id === "rifle")!;
    expect(rifle.attacks.flatMap((a) => a.details).filter((d) => d.labelKey === "DOS100.combat.attack.remaining")).toEqual([]);
  });

  it("lists an exhausted stack with why it can't be equipped, and a use of it that waits to be finished", () => {
    const row = (combat: ReturnType<typeof fixture>) => combat.unequipped.rows.find((w) => w.id === "knives")!;
    const spent = row(fixture(0, false));
    expect(spent.reason).toBe(text.format("DOS100.gear.exhaustedHint"));
    expect(spent.finish).toBeNull();
    const waiting = row(fixture(0, false, { knives: "knives-throw" }));
    expect(waiting.finish).toBe("knives-throw");
    expect(waiting.reason).toContain("Knives");
    // An individual Weapon thrown and gone is listed for its unfinished use only.
    const uncarried = (unfinished: Record<string, string>) => combatFixture(text, [], actor(), {}, unfinished).context.unequipped.rows.map((w) => w.id);
    expect(uncarried({})).not.toContain("sword");
    expect(uncarried({ sword: "sword-shoot" })).toContain("sword");
  });
});

describe("Special Rule pills", () => {
  it("show the effective value, each contributing step, and an unresolved rule as such", () => {
    const flame = specialRulePill({ id: "flame", nameKey: "DOS100.action.specialRules.flame", hasValue: true, value: 3, unresolved: false, problems: [], steps: [{ source: "Attack", operation: "set", operand: 2 }, { source: "Incendiary", operation: "add", operand: 1 }] }, text);
    expect(flame).toMatchObject({ text: "Flame (3)", rows: [{ label: "Attack", value: "2" }, { label: "Incendiary", value: "+1" }, { label: "Total", value: "3" }] });
    // Zero is a value like any other.
    expect(specialRulePill({ id: "kill", nameKey: "DOS100.action.specialRules.kill", hasValue: true, value: 0, unresolved: false, problems: [], steps: [{ source: "Attack", operation: "set", operand: 0 }] }, text).text).toBe("Kill (0)");
    // A rule without a value is its name.
    expect(specialRulePill({ id: "headshot", nameKey: "DOS100.action.specialRules.headshot", hasValue: false, value: null, unresolved: false, problems: [], steps: [{ source: "Attack", operation: "enable", operand: null }] }, text).text).toBe("Headshot");
    const blast = specialRulePill({ id: "blast", nameKey: "DOS100.action.specialRules.blast", hasValue: true, value: null, unresolved: true, steps: [{ source: "Attack", operation: "set", operand: 4 }, { source: "AP", operation: "scale", operand: null }], problems: [{ source: "AP", formula: "@agi.mod", error: { kind: "unavailableReference", reference: "@agi.mod" } }] }, text);
    expect(blast).toMatchObject({ text: "Blast (?)", unresolved: true });
    expect(blast.rows.at(-1)).toEqual({ label: "AP", value: "Can't be evaluated: @agi.mod" });
    // Enabled without a value: no number, never 0.
    expect(specialRulePill({ id: "stun", nameKey: "DOS100.action.specialRules.stun", hasValue: true, value: null, unresolved: false, problems: [], steps: [{ source: "Attack", operation: "enable", operand: null }] }, text).text).toBe("Stun");
  });
});

describe("Magazines", () => {
  const storage = () => context().weapons[0]!.storage!;

  it("lists the installed Magazine first, then compatible ones, one installed elsewhere disabled; never an incompatible one", () => {
    expect(storage().magazines.map((m) => [m.id, m.installation.action, m.installation.labelKey, m.installation.control.enabled, m.location])).toEqual([
      ["magA", "ejectMagazine", "DOS100.workbench.eject", true, ""],
      ["magB", "swapMagazine", "DOS100.workbench.swap", true, ""],
      ["magE", "swapMagazine", "DOS100.workbench.swap", true, "Stored in Pack"],
      ["magC", "swapMagazine", "DOS100.workbench.swap", false, "In carbine"],
    ]);
    expect(storage().magazines.find((m) => m.id === "magC")!.installation.control.reasonKey).toBe("DOS100.inventory.errors.installedElsewhere");
    expect(storage().magazines.find((m) => m.id === "magB")!.composition).toBe("Empty");
  });

  it("gives every row its own contents controls: a spare's usable, an installed one's rounds refused with the holder named", () => {
    const contents = (id: string) =>
      storage().magazines.find((m) => m.id === id)!.contents.map((c) => [c.action, c.control.enabled, c.control.reasonKey, c.control.reasonDetail]);
    const installed = (holder: string) => ["DOS100.inventory.errors.contentsInstalled", holder];
    // Installed here, and installed in another Weapon: eject it first.
    expect(contents("magA")).toEqual([["topUpMagazine", false, ...installed("rifle")], ["unloadMagazine", false, ...installed("rifle")]]);
    expect(contents("magC")).toEqual([["topUpMagazine", false, ...installed("carbine")], ["unloadMagazine", false, ...installed("carbine")]]);
    // Spares: each judged on its own storage alone.
    expect(contents("magE")).toEqual([["topUpMagazine", false, "DOS100.inventory.errors.noPattern", ""], ["unloadMagazine", true, null, ""]]);
    expect(contents("magB")).toEqual([["topUpMagazine", false, "DOS100.inventory.errors.noPattern", ""], ["unloadMagazine", false, "DOS100.inventory.errors.empty", ""]]);
    // Detachable storage's contents are on the rows, not under the table.
    expect(storage().controls).toEqual([]);
  });

  it("manages a Battery or a Tank in place, installed or not", () => {
    const items = actor().map((item) => (item.id === "magA" ? magazine("magA", { type: "battery", value: 12 }) : item.id === "magB" ? magazine("magB", { type: "tank", ammunition: null, value: 0 }) : item));
    const rows = context([], items).weapons[0]!.storage!.magazines;
    expect(rows.find((m) => m.id === "magA")!.contents.map((c) => [c.action, c.control.enabled])).toEqual([["rechargeMagazine", true], ["drainMagazine", true]]);
    expect(rows.find((m) => m.id === "magB")!.contents.map((c) => [c.action, c.control.reasonKey])).toEqual([["drainMagazine", "DOS100.inventory.errors.empty"]]);
  });

  it("decides candidates by family and Caliber whatever their installation: an incompatible Magazine held elsewhere isn't one", () => {
    // magD (another family) installed in a second Weapon; magC (compatible)
    // still listed, disabled, with its holder named.
    const items = [...actor(), weapon("dmr", { magazineId: "magD" })];
    expect(context([], items).weapons[0]!.storage!.magazines.map((m) => [m.id, m.installation.control.enabled])).toEqual([
      ["magA", true],
      ["magB", true],
      ["magE", true],
      ["magC", false],
    ]);
  });

  it("offers Install, not Swap, to a Weapon with nothing installed, and still each spare's contents", () => {
    const items = actor().map((item) => (item.id === "rifle" ? weapon("rifle", { equipped: true, magazineId: null }) : item));
    const panel = context([], items).weapons[0]!.storage!;
    expect(panel.magazines.map((m) => [m.id, m.installation.action, m.installation.labelKey])).toEqual(
      ["magA", "magB", "magE", "magC"].map((id) => [id, "installMagazine", "DOS100.workbench.install"]),
    );
    expect(panel.sequence).toEqual([]);
    // magA is a spare now: its rounds can be managed with nothing installed.
    expect(panel.magazines.find((m) => m.id === "magA")!.contents.map((c) => [c.action, c.control.enabled])).toEqual([["topUpMagazine", true], ["unloadMagazine", true]]);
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

  it("lists compatible loose ammunition", () => {
    expect(storage().loose).toBe("FMJ ×40");
  });

  it("summarizes storage by definition, not by name", () => {
    const twin = ammo("twin", "FMJ", 1, { abbreviation: "FMJ", caliber: "7.62", weight: 0.5 });
    expect(storageComposition(loaded([[fmj, 2], [twin, 1], [fmj, 1]]), text)).toBe("FMJ ×3, FMJ ×1");
    expect(storageComposition({ type: "battery", value: 12 }, text)).toBe("Charge 12");
  });

  it("keeps definitions apart when their fingerprints collide, in the summary and the comparison", () => {
    setFingerprintFunction(() => "same");
    try {
      expect(storageComposition(loaded([[ap, 1], [fmj, 3]]), text)).toBe("AP ×1, FMJ ×3");
      const shoot = context().weapons[0]!.attacks[0]!;
      expect(shoot.comparison!.rows.map((row) => [row.key, row.abbreviation, row.count])).toEqual([["same", "AP", 1], ["same-2", "FMJ", 3]]);
      expect(shoot.supply!.text).toBe("AP [AP]");
    } finally {
      setFingerprintFunction(null);
    }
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
