import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import { type ActionData, scaledStrength } from "../items/action.js";
import type { AttackOverrides } from "../items/overrides.js";
import type { AmmunitionStorage } from "../items/storage.js";
import { ammo, loaded, snap } from "../inventory/test-fixtures.js";
import { setFingerprintFunction } from "../items/ammunition-snapshot.js";
import type { CollectableItem } from "./collect.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { brokenBy, overrideTakes, projectAttack } from "./attack-projection.js";
import { preparePc } from "./prepare-pc.js";
import { active, blankPcSource, physicalView, view } from "./test-items.js";

// The static Attack projection end to end: an Actor with a rifle (a
// ranged Attack fed by a detachable Magazine, and a Butt Strike), and the
// layers each of them does and doesn't take.

const lineup = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 40]));

const action = (id: string, type: ActionData["type"], extra: Partial<ActionData> = {}): ActionData =>
  ({
    id,
    name: id,
    type,
    range: { type: "weapon" },
    attack: { held: "default", characteristic: type === "rangedAttack" ? "wfr" : "wfm", bonus: "", critical: { success: 0, failure: 0 } },
    damage: { dice: { count: "2", die: "d10" }, base: "15", pierce: "5", types: ["piercing"], specialDamageBonus: "0" },
    specialRules: { headshot: { mode: "override" } },
    ...extra,
  }) as unknown as ActionData;

const fmj = ammo("fmj", "FMJ", 30, { abbreviation: "FMJ" });
const apStack = ammo("ap", "AP", 30, { abbreviation: "AP" });
const ap = { ...apStack, system: { ...apStack.system, attackOverrides: { pierce: { type: "add", value: "3" }, toHit: { type: "add", value: "-5" }, specialRules: { penetrating: { mode: "override" } } }, materials: ["Tungsten"] } } as typeof apStack;

function rifle(storage: AmmunitionStorage | null, extra: { ammunition?: unknown; range?: unknown; actions?: Record<string, ActionData> } = {}): CollectableItem[] {
  const items: CollectableItem[] = [
    active("race", "race", { name: "Human", system: { advances: emptyAdvances(), baseCharacteristics: lineup, baseSize: "normal", bodyLocations: {} } }),
    physicalView("rifle", "weapon", {
      name: "MA5",
      equipped: true,
      system: {
        nickname: "Bessie",
        materials: ["Steel"],
        attackProperties: ["Magical"],
        range: extra.range ?? { optimal: { min: "20", max: "80" }, reach: "1" },
        ammunition: extra.ammunition ?? { type: "detachable", families: ["ma5"], caliber: "7.62", magazineId: storage ? "mag" : null },
        reloadTime: { type: "time", base: "3" },
        actions: { pinned: false, items: extra.actions ?? { shoot: action("shoot", "rangedAttack", { name: "Fire", attack: { held: "default", characteristic: "wfr", bonus: "", critical: { success: 0, failure: 0 }, firingModes: [{ id: "auto", firing: { type: "automatic", rate: "6" }, charge: null }] } } as Partial<ActionData>), butt: action("butt", "meleeAttack", { damage: { dice: { count: "1", die: "d5" }, base: "@str.mod", pierce: "0", types: ["bludgeoning"], specialDamageBonus: "0" } }) } },
      },
    }),
  ];
  if (storage) {
    items.push(physicalView("mag", "magazine", {
      name: "Magazine A",
      system: { nickname: "", family: "ma5", caliber: "7.62", capacity: 36, storage, reloadTimeOverride: { type: "add", value: "1" }, attackOverrides: { pierce: { type: "add", value: "1" }, specialRules: { headshot: { mode: "disabled" } } } },
    }));
  }
  return items;
}

const run = (items: CollectableItem[]) => preparePc({ items, source: blankPcSource() });
const find = (items: CollectableItem[], id: string) => run(items).attacks.find((a) => a.actionId === id)!.projection;

describe("one use's own overrides", () => {
  const project = (id: string, overrides: AttackOverrides, items = rifle(loaded([[ap, 1], [fmj, 2]]))) => {
    const prepared = run(items);
    const attack = prepared.attacks.find((a) => a.actionId === id)!;
    const data = (items.find((i) => i.id === "rifle")!.system as unknown as { actions: { items: Record<string, ActionData> } }).actions.items[id]!;
    return { before: attack.projection, after: projectAttack(attack, data, prepared.collection, prepared.characteristics, derivationLabels(PLAIN_TEXT), { label: "This use", overrides }) };
  };

  it("apply over the round's, on every loaded definition, each step named", () => {
    const { before, after } = project("shoot", { pierce: { type: "add", value: "2" }, toHit: { type: "add", value: "10" }, specialRules: { penetrating: { mode: "disabled" }, headshot: { mode: "override" } } });
    expect(after.damage?.pierce).toMatchObject({ value: before.damage!.pierce.value! + 2 });
    expect(after.damage?.pierce.contributions.at(-1)).toEqual({ label: "This use", value: 2 });
    expect(after.test.value).toBe(before.test.value! + 10);
    expect(after.variants.map((v) => [v.name, v.damage?.pierce.value, v.specialRules.map((r) => r.id)])).toEqual([["AP", 11, ["headshot"]], ["FMJ", 8, ["headshot"]]]);
    expect(brokenBy(before, after)).toEqual([]);
  });

  it("reach an Attack that fires nothing, and one that doesn't resolve is reported", () => {
    const { before, after } = project("butt", { baseDamage: { type: "set", value: "9" } });
    expect([before.damage?.base.value, after.damage?.base.value]).toEqual([4, 9]);
    const broken = project("butt", { baseDamage: { type: "set", value: "nonsense(" } });
    expect(brokenBy(broken.before, broken.after)).toEqual([{ round: null }]);
  });

  it("name every loaded definition they break, though the next round is fine", () => {
    // Four dice, then the Action's two: three fewer leaves 1 and -1.
    const heavy = { ...apStack, system: { ...apStack.system, attackOverrides: { dice: { count: { type: "add", value: "2" } } } } } as typeof apStack;
    const { before, after } = project("shoot", { dice: { count: { type: "add", value: "-3" } } }, rifle(loaded([[heavy, 1], [fmj, 2]])));
    expect(after.damage?.dice.count.value).toBe(1);
    expect(after.variants.map((v) => [v.name, v.damage?.dice.count.value])).toEqual([["AP", 1], ["FMJ", null]]);
    expect(brokenBy(before, after)).toEqual([{ round: { key: after.variants[1]!.key, name: "FMJ" } }]);
  });

  it("can change a range only where there is an Optimal Range, and damage only where some is dealt", () => {
    expect(overrideTakes(project("shoot", {}).before)).toEqual({ damage: true, range: true });
    expect(overrideTakes(project("butt", {}).before)).toEqual({ damage: true, range: false });
    const harmless = action("shoot", "rangedAttack", { damage: null } as unknown as Partial<ActionData>);
    expect(overrideTakes(project("shoot", {}, rifle(loaded([[fmj, 1]]), { actions: { shoot: harmless } })).before)).toEqual({ damage: false, range: true });
    // Deals Damage off: the stored figures, and a round's extra dice, are none.
    const heavy = { ...apStack, system: { ...apStack.system, attackOverrides: { dice: { count: { type: "add", value: "2" } } } } } as typeof apStack;
    const off = project("shoot", { baseDamage: { type: "set", value: "9" } }, rifle(loaded([[heavy, 1], [fmj, 1]]), { actions: { shoot: action("shoot", "rangedAttack", { dealsDamage: false } as Partial<ActionData>) } }));
    expect([off.after.damage, ...off.after.variants.map((v) => v.damage)]).toEqual([null, null, null]);
    expect([overrideTakes(off.before), brokenBy(off.before, off.after)]).toEqual([{ damage: false, range: true }, []]);
  });
});

describe("the ranged Attack's layers: Action, then Magazine, then the next round", () => {
  const storage = loaded([[ap, 1], [fmj, 2], [ap, 3]]);

  it("projects the next round actually loaded, not the pattern", () => {
    const shot = find(rifle(storage), "shoot");
    expect(shot).toMatchObject({ feedsAmmunition: true, ready: true, supply: { status: "round", name: "AP", abbreviation: "AP" } });
    // Pierce 5 + Magazine 1 + AP 3.
    expect(shot.damage?.pierce).toMatchObject({ value: 9, contributions: [{ label: "Fire", value: 5 }, { label: "Magazine A", value: 1 }, { label: "AP", value: 3 }] });
    expect(shot.damage?.dice).toMatchObject({ count: { value: 2 }, die: "d10" });
    // WFR 40 then the round's toHit, explicit in the provenance.
    expect(shot.test.value).toBe(35);
    expect(shot.test.contributions.at(-1)).toEqual({ label: "AP", value: -5 });
    // The Magazine disables Headshot; the round enables Penetrating.
    expect(shot.specialRules.map((r) => r.id)).toEqual(["penetrating"]);
    expect(shot.identity).toMatchObject({ materials: ["Tungsten"], sources: { materials: "ammunition" } });
  });

  it("follows the head of the sequence as it changes", () => {
    const shot = find(rifle(loaded([[fmj, 2], [ap, 1]], [[ap, 1], [fmj, 2]], 0)), "shoot");
    expect(shot.supply).toMatchObject({ status: "round", name: "FMJ" });
    expect(shot.damage?.pierce.value).toBe(6);
    expect(shot.specialRules).toEqual([]);
  });

  it("summarizes each distinct loaded definition with its own figures, the next one first", () => {
    const shot = find(rifle(storage), "shoot");
    expect(shot.variants.map((v) => [v.name, v.count, v.next, v.damage?.pierce.value, v.test.value, v.specialRules.map((r) => r.id)])).toEqual([
      ["AP", 4, true, 9, 35, ["penetrating"]],
      ["FMJ", 2, false, 6, 40, []],
    ]);
    expect(shot.variants[0]!.identity.materials).toEqual(["Tungsten"]);
    expect(shot.variants[1]!.identity.materials).not.toContain("Tungsten");
  });

  it("projects each definition's own range", () => {
    const long = { ...fmj, id: "long", name: "Long", system: { ...fmj.system, abbreviation: "LR", attackOverrides: { range: { max: { type: "add", value: "20" } } } } } as typeof fmj;
    const shot = find(rifle(loaded([[fmj, 1], [long, 1]])), "shoot");
    expect(shot.variants.map((v) => [v.name, v.range])).toMatchObject([["FMJ", { type: "optimal", max: { value: 80 } }], ["Long", { type: "optimal", max: { value: 100 } }]]);
  });

  it("keeps definitions apart whose fingerprints collide, with stable distinct keys", () => {
    setFingerprintFunction(() => "same");
    try {
      const shot = find(rifle(storage), "shoot");
      expect(shot.variants.map((v) => [v.key, v.name, v.count, v.damage?.pierce.value])).toEqual([["same", "AP", 4, 9], ["same-2", "FMJ", 2, 6]]);
      // The next round is still the head snapshot.
      expect(shot.supply).toMatchObject({ status: "round", name: "AP" });
    } finally {
      setFingerprintFunction(null);
    }
  });

  it("delivers a round's Effects only with that round, alongside the Action's own", () => {
    const traced = { uuid: "Item.traced", name: "Traced", img: "" };
    const stunned = { uuid: "Item.stunned", name: "Stunned", img: "" };
    const delivery = (id: string, effect: typeof traced) => ({ id, effect, recipient: "target" as const, trigger: "hit" as const, responseId: null, duration: { choice: "default" as const, amount: "", expiration: null, anchor: null } });
    const tracer = { ...fmj, id: "tracer", name: "Tracer", system: { ...fmj.system, abbreviation: "T", attackOverrides: { effects: [delivery("traced", traced)] } } } as typeof fmj;
    const items = rifle(loaded([[fmj, 2], [tracer, 1], [fmj, 2]]), {
      actions: { shoot: action("shoot", "rangedAttack", { name: "Fire", deliveries: [delivery("stun", stunned)] } as Partial<ActionData>), butt: action("butt", "meleeAttack") },
    });
    const shot = find(items, "shoot");
    const summary = (deliveries: { effect: { name: string }; origin: string; source: string }[]) => deliveries.map((d) => [d.effect.name, d.origin, d.source]);
    // The next round is a standard one: the Action's Effect only.
    expect(summary(shot.deliveries)).toEqual([["Stunned", "action", "Fire"]]);
    expect(shot.variants.map((v) => [v.name, summary(v.deliveries)])).toEqual([
      ["FMJ", [["Stunned", "action", "Fire"]]],
      ["Tracer", [["Stunned", "action", "Fire"], ["Traced", "round", "Tracer"]]],
    ]);
    // Never on an attack that fires no rounds.
    expect(find(items, "butt").deliveries).toEqual([]);
  });

  it("keeps the Butt Strike free of the Magazine's and the round's overrides", () => {
    const butt = find(rifle(storage), "butt");
    expect(butt).toMatchObject({ feedsAmmunition: false, ready: true, supply: { status: "none" }, variants: [] });
    expect(butt.damage?.pierce.value).toBe(0);
    expect(butt.test.value).toBe(40);
    expect(butt.specialRules.map((r) => r.id)).toEqual(["headshot"]);
    // Melee inherits the Weapon's own identities, and its Reach on the Actor's.
    expect(butt.identity).toMatchObject({ materials: ["Steel"], properties: ["Magical"] });
    expect(butt.range).toMatchObject({ type: "reach", value: { value: 2 } });
    expect(butt.damage?.base.value).toBe(4);
  });

  it("works without the round's original loose Ammunition, from the snapshot alone", () => {
    const items = rifle(storage);
    expect(items.some((i) => i.type === "ammunition")).toBe(false);
    expect(find(items, "shoot").supply).toMatchObject({ status: "round", name: "AP" });
  });
});

describe("ammunition that isn't there", () => {
  it("is explicit, and the baseline isn't presented as ready", () => {
    const empty = find(rifle(loaded([])), "shoot");
    expect(empty).toMatchObject({ ready: false, supply: { status: "empty", magazineId: "mag" } });
    // The baseline stays inspectable with the Magazine alone.
    expect(empty.damage?.pierce.value).toBe(6);
    expect(find(rifle(null), "shoot")).toMatchObject({ ready: false, supply: { status: "noMagazine" } });
  });

  it("from a Tank is its stored definition, and a Battery is its charge alone", () => {
    const tank = find(rifle({ type: "tank", ammunition: snap(ap), value: 10 }), "shoot");
    expect(tank).toMatchObject({ ready: true, supply: { status: "tank", name: "AP", value: 10 }, variants: [] });
    expect(tank.damage?.pierce.value).toBe(9);
    const battery = find(rifle({ type: "battery", value: 12 }), "shoot");
    expect(battery).toMatchObject({ ready: true, supply: { status: "battery", charge: 12, capacity: 36 } });
    expect(battery.damage?.pierce.value).toBe(6);
    expect(find(rifle({ type: "battery", value: 0 }), "shoot").ready).toBe(false);
  });

  it("isn't needed by a Weapon that feeds none", () => {
    const beam = find(rifle(null, { ammunition: { type: "none" } }), "shoot");
    expect(beam).toMatchObject({ feedsAmmunition: false, ready: true, supply: { status: "none" } });
    expect(beam.identity).toMatchObject({ materials: [], properties: ["Magical"] });
  });
});

describe("range, firing modes and unavailable values", () => {
  it("inherits Optimal Range for ranged Attacks, with the layers' range overrides", () => {
    const shot = find(rifle(loaded([[fmj, 1]])), "shoot");
    expect(shot.range).toMatchObject({ type: "optimal", min: { value: 20 }, max: { value: 80 } });
    expect(shot.firingModes).toMatchObject([{ id: "auto", type: "automatic", parameter: { value: 6 }, charge: null }]);
    expect(find(rifle(loaded([[fmj, 1]]), { range: { optimal: null, reach: null } }), "shoot").range).toEqual({ type: "unavailable" });
  });

  it("keeps a damage formula that can't be evaluated unavailable rather than zero", () => {
    const bad = action("bad", "meleeAttack", { damage: { dice: { count: "1", die: "d10" }, base: "@nope", pierce: "0", types: ["slashing"], specialDamageBonus: "0" } });
    const projection = find(rifle(null, { actions: { bad } }), "bad");
    expect(projection.damage?.base).toMatchObject({ value: null, problems: [{ error: { kind: "unknownReference" } }] });
    expect(projection.damage?.pierce.value).toBe(0);
  });

  it("reads a blank optional damage term, or one an older Action never stored, as none; a blank dice count stays unresolved", () => {
    const legacy = action("legacy", "meleeAttack", { damage: { dice: { count: "", die: "d5" }, base: "", pierce: " ", types: ["bludgeoning"] } as unknown as ActionData["damage"] });
    const projection = find(rifle(null, { actions: { legacy } }), "legacy");
    expect(projection.damage).toMatchObject({ base: { value: 0, problems: [] }, pierce: { value: 0 }, specialDamage: { value: 0, contributions: [] } });
    expect(projection.damage?.dice.count).toMatchObject({ value: null, problems: [{ error: { kind: "empty" } }] });
  });

  it("leaves a dice count below zero unresolved, with its problem, never a roll of negative dice", () => {
    const negative = action("negative", "meleeAttack", { damage: { dice: { count: "-1", die: "d10" }, base: "0", pierce: "0", types: ["slashing"], specialDamageBonus: "0" } });
    const projection = find(rifle(null, { actions: { negative } }), "negative");
    expect(projection.damage?.dice.count).toMatchObject({ value: null, problems: [{ formula: "-1", error: { kind: "negative" } }] });
    // Zero dice is a real count.
    const none = action("none", "meleeAttack", { damage: { dice: { count: "0", die: "d10" }, base: "3", pierce: "0", types: ["slashing"], specialDamageBonus: "0" } });
    expect(find(rifle(null, { actions: { none } }), "none").damage?.dice.count.value).toBe(0);
  });

  it("leaves an override that overflows unresolved rather than infinite", () => {
    // Each operand finite (about 1e300); their product isn't.
    const big = "9".repeat(300);
    const huge = { ...fmj, id: "huge", system: { ...fmj.system, attackOverrides: { pierce: { type: "scale", value: big } } } } as typeof fmj;
    const shot = find(rifle(loaded([[huge, 1]]), { actions: { shoot: action("shoot", "rangedAttack", { damage: { dice: { count: "2", die: "d10" }, base: "0", pierce: big, types: ["piercing"], specialDamageBonus: "0" } }) } }), "shoot");
    expect(shot.damage?.pierce).toMatchObject({ value: null, problems: [{ error: { kind: "notFinite" } }] });
  });

  it("serves an Attack that isn't on a Weapon", () => {
    const claws = view("claws", "trait", { system: { active: true, actions: { pinned: false, items: { claw: action("claw", "naturalAttack", { range: { type: "melee", reach: "0" } }) } } } });
    const items = [...rifle(null), claws];
    const claw = find(items, "claw");
    expect(claw).toMatchObject({ feedsAmmunition: false, ready: true, range: { type: "reach", value: { value: 1 } } });
    expect(claw.identity.sources).toEqual({ materials: "none", properties: "none" });
  });
});

describe("the Weapon's reload", () => {
  it("uses the installed Magazine's override", () => {
    const weapons = run(rifle(loaded([[fmj, 1]]))).weapons;
    // 3 + Magazine 1 − floor(4/2) − floor(4/2) = 0, raised to 1.
    expect(weapons).toMatchObject([{ itemId: "rifle", magazineId: "mag", reload: { type: "time", value: 1 } }]);
    expect(run(rifle(null)).weapons).toMatchObject([{ magazineId: null, reload: { value: 1 } }]);
  });
});

describe("Strength on Base Damage and Pierce, each chosen on its own", () => {
  // STR 40 plus Changes: the modifier 9 and Mythic Strength 7 of the
  // M1 Combat Knife's worked example.
  const strong = active("brawn", "trait", {
    name: "Brawn",
    system: {
      changes: {
        computed: [
          { id: "mod", enabled: true, target: "strModifier", mode: "set", formula: "9", source: { id: "", name: "" } },
          { id: "mythic", enabled: true, target: "mythicStr", mode: "add", formula: "7", source: { id: "", name: "" } },
        ],
        conditional: [],
      },
    },
  });
  const knife = (type: ActionData["type"], damage: object) =>
    find([...rifle(null, { ammunition: { type: "none" }, actions: { cut: action("cut", type, { damage: { dice: { count: "2", die: "d10" }, base: "4", pierce: "5", types: ["piercing"], specialDamageBonus: "", ...damage } } as Partial<ActionData>) } }), strong], "cut").damage!;
  const figures = (type: ActionData["type"], strength: object | undefined) => {
    const { base, pierce } = knife(type, strength ? { strength } : {});
    return [base.value, pierce.value];
  };

  it("adds nothing unless asked", () => {
    expect(figures("meleeAttack", undefined)).toEqual([4, 5]);
    expect(figures("meleeAttack", { base: "none", pierce: "none" })).toEqual([4, 5]);
  });

  it("adds the modifier with Mythic Strength in full, or half of both rounded down, per figure", () => {
    expect(figures("meleeAttack", { base: "full", pierce: "full" })).toEqual([20, 21]);
    expect(figures("meleeAttack", { base: "full", pierce: "half" })).toEqual([20, 13]);
    expect(figures("naturalAttack", { base: "half" })).toEqual([12, 5]);
    expect(figures("thrownAttack", { pierce: "full" })).toEqual([4, 21]);
  });

  it("explains each term, and leaves a formula that names Strength alone", () => {
    expect(knife("meleeAttack", { strength: { base: "full" } }).base.contributions).toEqual([
      { label: "cut", value: 4 },
      { label: "DOS100.derivation.contribution.terms.strengthModifier", value: 9 },
      { label: "DOS100.derivation.contribution.terms.mythicStrength", value: 7 },
    ]);
    expect(knife("meleeAttack", { base: "4 + @str.mod + @mythic.str" }).base.value).toBe(20);
  });

  it("is ignored by a ranged Attack, whatever is stored", () => {
    expect(figures("rangedAttack", { base: "full", pierce: "full" })).toEqual([4, 5]);
  });

  it("rounds an odd total down", () => {
    expect(scaledStrength("half", 9, 0)).toBe(4);
    expect(scaledStrength("half", 9, 6)).toBe(7);
    expect(scaledStrength("full", 9, 6)).toBe(15);
    expect(scaledStrength("none", 9, 6)).toBe(0);
  });
});
