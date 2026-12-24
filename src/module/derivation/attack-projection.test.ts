import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import type { ActionData } from "../items/action.js";
import type { AmmunitionStorage } from "../items/storage.js";
import { ammo, loaded, snap } from "../inventory/test-fixtures.js";
import { setFingerprintFunction } from "../items/ammunition-snapshot.js";
import type { CollectableItem } from "./collect.js";
import { preparePc } from "./prepare-pc.js";
import { projectAttack } from "./attack-projection.js";
import { inboundAttackContributions } from "./attacks.js";
import { active, blankPcSource, change, physicalView, view } from "./test-items.js";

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

// The M1 combat knife as reported by hand: 2D10 + 4, Pierce 5, for a
// character with a Strength Modifier of 9 and Mythic Strength 7.
describe("Strength scaling", () => {
  type Strength = NonNullable<ActionData["damage"]>["strength"];
  const cut = (strength: Strength, options: { mythic?: number; base?: string; pierce?: string; type?: ActionData["type"]; str?: number } = {}) => {
    const { mythic = 7, base = "4", pierce = "5", type = "meleeAttack", str = 90 } = options;
    const items = rifle(null, { actions: { cut: action("cut", type, { name: "Cut", damage: { dice: { count: "2", die: "d10" }, base, pierce, types: ["piercing"], specialDamageBonus: "0", ...(strength ? { strength } : {}) } }) } });
    const race = items[0]!;
    Object.assign(race.system as object, { baseCharacteristics: { ...lineup, str }, baseMythicCharacteristics: mythic ? { str: mythic, tou: null, agi: null } : null });
    return run(items).attacks.find((a) => a.actionId === "cut")!.projection.damage!;
  };
  const figures = (damage: ReturnType<typeof cut>) => [damage.base.value, damage.pierce.value];

  it("adds nothing unless chosen, and each figure by its own choice", () => {
    expect(figures(cut(undefined))).toEqual([4, 5]);
    expect(figures(cut({ base: "none", pierce: "none" }))).toEqual([4, 5]);
    expect(figures(cut({ base: "full", pierce: "full" }))).toEqual([20, 21]);
    expect(figures(cut({ base: "full", pierce: "half" }))).toEqual([20, 13]);
    expect(figures(cut({ pierce: "full" }))).toEqual([4, 21]);
    expect(cut({ base: "full" }).dice.count.value).toBe(2);
    expect(cut({ base: "full" }).base.contributions).toEqual([{ label: "Cut", value: 4 }, { label: expect.any(String) as string, value: 16 }]);
  });

  it("halves the Modifier and Mythic Strength together, rounded down once", () => {
    // 9 + 7 = 16 halves to 8, where halving each first gives 4 + 3.
    expect(figures(cut({ base: "half", pierce: "half" }))).toEqual([12, 13]);
    expect(figures(cut({ base: "half", pierce: "half" }, { mythic: 6 }))).toEqual([11, 12]);
    expect(figures(cut({ base: "half" }, { mythic: 0 }))).toEqual([8, 5]);
  });

  it("leaves a formula that names Strength as it was, and a ranged Attack unscaled", () => {
    expect(figures(cut(undefined, { base: "4 + @str.mod + @mythic.str", pierce: "5 + @str.mod + @mythic.str" }))).toEqual([20, 21]);
    expect(figures(cut({ base: "full", pierce: "full" }, { type: "rangedAttack" }))).toEqual([4, 5]);
    expect(figures(cut({ base: "full", pierce: "full" }, { type: "thrownAttack" }))).toEqual([20, 21]);
  });
});

describe("one use's own overrides", () => {
  it("are a last layer over the Action's, Magazine's and round's, the prepared Attack unchanged", () => {
    const items = rifle(loaded([[ap, 1]]));
    const pc = run(items);
    const attack = pc.attacks.find((a) => a.actionId === "shoot")!;
    const shoot = (items.find((i) => i.id === "rifle")!.system as { actions: { items: Record<string, ActionData> } }).actions.items["shoot"]!;
    const labels = { term: (k: string) => k } as never;
    const used = projectAttack(attack, shoot, pc.collection, pc.characteristics, labels, { source: "This use", overrides: { pierce: { type: "add", value: "2" }, damageTypes: ["bludgeoning"], specialRules: { penetrating: { mode: "disabled" }, nonlethal: { mode: "override" } } } });
    expect(used.damage).toMatchObject({ pierce: { value: 11, contributions: [{ value: 5 }, { value: 1 }, { value: 3 }, { label: "This use", value: 2 }] }, types: ["bludgeoning"] });
    expect(used.specialRules.map((r) => r.id)).toEqual(["nonlethal"]);
    // The round fired carries them too.
    expect(used.variants[0]!.damage?.pierce.value).toBe(11);
    expect(attack.projection.damage?.pierce.value).toBe(9);
  });
});

describe("an attacked Actor's own Changes", () => {
  const traced = (extra: Partial<Parameters<typeof active>[2]> = {}) => active("traced", "effect", { name: "Traced", changes: [change("inboundRangedAttacks", "5")], ...extra });
  const inbound = (items: CollectableItem[], type: ActionData["type"], weapon = true) => {
    const pc = run([...rifle(null), ...items]);
    return inboundAttackContributions({ type, weapon }, pc.collection, pc.characteristics, { term: (k: string) => k, changes: { change: (c: { source: { name: string } }) => c.source.name } } as never).map((c) => c.value);
  };

  it("reach the Attacks they name, once each, and never the Actor's own", () => {
    expect(inbound([traced()], "rangedAttack")).toEqual([5]);
    expect(inbound([traced()], "meleeAttack")).toEqual([]);
    expect(inbound([traced()], "thrownAttack")).toEqual([]);
    expect(inbound([traced({ system: { active: false } })], "rangedAttack")).toEqual([]);
    const every = active("marked", "effect", { changes: [change("allInboundAttacks", "2"), change("inboundWeaponAttacks", "1")] });
    expect(inbound([every], "meleeAttack").reduce((a, b) => a + b, 0)).toBe(3);
    expect(inbound([every], "naturalAttack", false).reduce((a, b) => a + b, 0)).toBe(2);
    const own = run([...rifle(loaded([[fmj, 1]])), traced()]).attacks.find((a) => a.actionId === "shoot")!;
    expect(own.projection.test.value).toBe(40);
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
