import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ammo, loaded } from "../../inventory/test-fixtures.js";
import { normalizeFamily } from "../../items/magazine-family.js";
import { magazineContext } from "./magazine-context.js";
import { overrideEditorContext } from "./override-editor-context.js";
import { physicalSidebarContext } from "./physical-sidebar-context.js";
import { weaponContext } from "./weapon-context.js";

const en = JSON.parse(readFileSync("src/lang/en.json", "utf8")) as unknown;
const hasKey = (key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en) !== undefined;
const identity = (key: string) => key;

const weapon = {
  nickname: "",
  classification: { category: "firearm", type: "rifle" } as const,
  wielding: "twoHanded" as const,
  breakpoints: { value: 100, max: 200 },
  vehicleWeaponPoints: null,
  rails: null,
  range: { optimal: { min: "5", max: "200" }, reach: null },
  ammunition: { type: "detachable" as const, families: ["MA5", "drum"], caliber: "7.62x51mm", magazineId: null },
  stacking: { type: "individual" as const },
  reloadTime: null,
};

describe("physicalSidebarContext", () => {
  it("shows a stack's quantity, whether there are assembled figures, and a Weapon's Breakpoints condition", () => {
    const weight = { actual: { base: 3 }, felt: { base: 3 } };
    const rifle = physicalSidebarContext({ ...weapon, weight: { ...weight, assembled: 3.5 } }, "weapon");
    expect(rifle).toEqual({
      quantity: null,
      exhausted: false,
      hasAssembled: true,
      feltDerived: false,
      breakpoints: { value: 100, max: 200, conditionKey: "DOS100.breakpoints.condition.damaged" },
      carryingUnits: { value: 0, stack: null },
    });
    expect(physicalSidebarContext({ weight: { ...weight, assembled: 3 } }).hasAssembled).toBe(true);
    expect(physicalSidebarContext({ quantity: 40, weight, carryingUnits: 0.05 }, "ammunition")).toEqual({
      quantity: { name: "system.quantity", value: 40 },
      exhausted: false,
      hasAssembled: false,
      feltDerived: false,
      breakpoints: null,
      carryingUnits: { value: 0.05, stack: 2 },
    });
    for (const key of [rifle.breakpoints!.conditionKey, "DOS100.physical.assembledHint"]) expect(hasKey(key), key).toBe(true);
  });

  it("gives a Gear stack its quantity input, an individual object none, and marks an exhausted stack", () => {
    const weight = { actual: { base: 1 }, felt: { base: 1 } };
    const breakpoints = { value: 200, max: 200 };
    const individual = physicalSidebarContext({ stacking: { type: "individual" }, weight, breakpoints }, "gear");
    expect(individual.quantity).toBeNull();
    expect(individual.exhausted).toBe(false);
    expect(individual.breakpoints?.conditionKey).toBe("DOS100.breakpoints.condition.intact");
    expect(physicalSidebarContext({ stacking: { type: "stack", quantity: 4 }, weight, breakpoints }, "gear").quantity).toEqual({ name: "system.stacking.quantity", value: 4 });
    expect(physicalSidebarContext({ stacking: { type: "stack", quantity: 0 }, weight, breakpoints }, "gear").exhausted).toBe(true);
    expect(hasKey("DOS100.gear.exhaustedHint")).toBe(true);
  });

  it("shows felt weight as derived, not authored, for the types that derive it", () => {
    expect(physicalSidebarContext({ weight: { actual: { base: 40 }, felt: { base: 40 } } }, "armor").feltDerived).toBe(true);
    for (const key of ["DOS100.armor.feltWeight.equipped", "DOS100.weight.actual", "DOS100.physical.feltWeightBreakdown"]) expect(hasKey(key), key).toBe(true);
  });
});

describe("weaponContext", () => {
  it("offers only the category's types, and resolvable labels", () => {
    const context = weaponContext(weapon, { owned: true, magazine: null });
    expect(context.typeOptions.find((o) => o.selected)?.value).toBe("rifle");
    expect(context.typeOptions.map((o) => o.value)).not.toContain("sword");
    const keys = [
      ...context.categoryOptions, ...context.typeOptions, ...context.wieldingOptions, ...context.ammunition.typeOptions,
    ].map((o) => o.labelKey);
    keys.push(...context.rails.locations.map((l) => l.labelKey));
    for (const key of keys) expect(hasKey(key), key).toBe(true);
  });

  it("derives the optional sections and the Workbench entry point", () => {
    const context = weaponContext(weapon, { owned: false, magazine: null });
    expect(context.rails).toMatchObject({ enabled: false, canSuggest: true });
    expect(context.range).toMatchObject({ hasOptimal: true, min: "5", hasReach: false });
    expect(context.ammunition.detachable).toEqual({ caliber: "7.62x51mm", families: "MA5, drum" });
    expect(context.ammunition.canOpenWorkbench).toBe(false);
    expect(weaponContext(weapon, { owned: true, magazine: null }).ammunition.canOpenWorkbench).toBe(true);
  });

  it("locks the storage while a Magazine is installed or the Weapon is a stack, and says which", () => {
    const actual = { id: "m", name: "Box", count: 2, capacity: 8, caliber: "9mm", storageType: "magazine" as never };
    const locked = (system: Parameters<typeof weaponContext>[0], magazine: typeof actual | null = null) => weaponContext(system, { owned: true, magazine }).ammunition.typeLockedKey;
    const knives = { ...weapon, ammunition: { type: "none" as const }, stacking: { type: "stack" as const, quantity: 6 } };
    expect(locked(weapon)).toBeNull();
    expect(locked(weapon, actual)).toBe("DOS100.weapon.ammunition.typeLocked");
    expect(locked(knives)).toBe("DOS100.weapon.errors.ammunitionStack");
    for (const key of [locked(weapon, actual)!, locked(knives)!]) expect(hasKey(key), key).toBe(true);
  });

  it("offers the internal definition only while unowned; owned, it presents the actual Magazine", () => {
    const internal = {
      ...weapon,
      ammunition: { type: "internal" as const, magazine: { name: "Tube", caliber: "12ga", capacity: 6, storageType: "tube" as const }, magazineId: "m" },
    };
    expect(weaponContext(internal, { owned: false, magazine: null }).ammunition).toMatchObject({ internal: { name: "Tube", capacity: 6 }, internalMissing: false });
    const actual = { id: "m", name: "Long Tube", count: 2, capacity: 8, caliber: "12 ga", storageType: "tube" as const };
    const owned = weaponContext(internal, { owned: true, magazine: actual }).ammunition;
    expect(owned.internal).toBeNull();
    expect(owned).toMatchObject({ internalMissing: false, canOpenWorkbench: true, magazineStorageKey: "DOS100.magazine.storage.types.tube" });
    expect(hasKey(owned.magazineStorageKey!)).toBe(true);
    expect(weaponContext(internal, { owned: true, magazine: null }).ammunition).toMatchObject({ internal: null, internalMissing: true });
  });
});

describe("magazineContext", () => {
  const fmj = ammo("f", "FMJ", 10, { abbreviation: "F" });
  const base = { nickname: "", family: "MA5", caliber: "9mm", capacity: 6, reloadTimeOverride: null, attackOverrides: {} };

  it("locks the storage type while populated and offers operations only when owned", () => {
    const owned = magazineContext({ ...base, storage: loaded([[fmj, 2]], [[fmj, 1]]) }, { owned: true, weapon: null }, identity);
    expect(owned).toMatchObject({ storageLocked: true, count: 2, discrete: { canTopUp: true, canUnload: true }, ownershipHintKey: null });
    expect(owned.discrete?.sequence).toEqual([{ ammunitionId: "s-f", label: "F", quantity: 2, name: "FMJ" }]);
    const world = magazineContext({ ...base, storage: loaded([]) }, { owned: false, weapon: null }, identity);
    expect(world).toMatchObject({ storageLocked: false, discrete: { canTopUp: false, canUnload: false }, ownershipHintKey: "DOS100.magazine.hints.needsOwner" });
  });

  it("locks an installed detachable Magazine's rounds, never internal storage, a Battery or a Tank", () => {
    const rounds = { ...base, storage: loaded([[fmj, 2]], [[fmj, 1]]) };
    const installed = magazineContext(rounds, { owned: true, weapon: { id: "w", name: "Rifle", internal: false } }, identity);
    expect(installed).toMatchObject({ contentsLocked: true, discrete: { canTopUp: false, canRefill: false, canUnload: false } });
    const internal = magazineContext(rounds, { owned: true, weapon: { id: "w", name: "Shotgun", internal: true } }, identity);
    expect(internal).toMatchObject({ contentsLocked: false, discrete: { canTopUp: true, canRefill: true, canUnload: true } });
    const battery = magazineContext({ ...base, storage: { type: "battery", value: 3 } }, { owned: true, weapon: { id: "w", name: "Rifle", internal: false } }, identity);
    expect(battery).toMatchObject({ contentsLocked: false, battery: { canRecharge: true, canDrain: true } });
  });

  it("shows battery and tank contents", () => {
    expect(magazineContext({ ...base, storage: { type: "battery", value: 3 } }, { owned: true, weapon: null }, identity).battery).toEqual({ value: 3, canRecharge: true, canDrain: true });
    expect(magazineContext({ ...base, storage: { type: "battery", value: 0 } }, { owned: true, weapon: null }, identity).battery).toEqual({ value: 0, canRecharge: true, canDrain: false });
    expect(magazineContext({ ...base, storage: { type: "tank", ammunition: null, value: 0 } }, { owned: true, weapon: null }, identity).tank).toEqual({ name: null, value: 0, canDrain: false });
  });
});

describe("overrideEditorContext", () => {
  it("offers only the scope's targets, with inherit selected by default", () => {
    const damage = overrideEditorContext({}, "damage", identity);
    expect(damage.numeric.map((r) => r.id)).not.toContain("toHit");
    expect(damage.numeric.every((r) => r.operations[0]!.selected && !r.valueEnabled)).toBe(true);
    const attack = overrideEditorContext({ toHit: { type: "add", value: "10" }, dice: { die: "d5" } }, "attack", identity);
    const toHit = attack.numeric.find((r) => r.id === "toHit")!;
    expect(toHit).toMatchObject({ value: "10", valueEnabled: true });
    expect(toHit.operations.find((o) => o.selected)?.value).toBe("add");
    expect(attack.dieOptions.find((o) => o.selected)?.value).toBe("d5");
  });
});

describe("normalizeFamily", () => {
  it("ignores case and surrounding whitespace only", () => {
    expect(normalizeFamily("  Halo.MA5 ")).toBe("halo.ma5");
    expect(normalizeFamily("ma5 b")).toBe("ma5 b");
  });
});
